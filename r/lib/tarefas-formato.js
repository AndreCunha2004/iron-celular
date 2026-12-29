// Formato das tarefas (wiki/Tarefas.md e, a partir da 0.7, os quadros do Kanban). Funções PURAS: sem DOM, sem
// cofre e sem relógio (data e hora entram por parâmetro). Testes em node: `node scripts/test-tarefas.mjs`.
//
// Linha do cartão (compatível com o formato antigo e com o Obsidian Tasks; spec 0.7.0):
//   - [ ] Título curto #categoria 🛫 2026-12-15 📅 2026-12-24 ⏫ ⭐ 2026-12-11 📌
//   	Descrição em 1 frase (1ª observação, M21)
//   	🔗 [[Nota#Seção]] · [[Outra nota]]
//   	- [x] Subtarefa feita ✅ 2026-12-10
//   	- [ ] Subtarefa aberta 📌
//   		Comentário da subtarefa (2 TABs, sem checkbox)
//   	- [-] Subtarefa cancelada ❌ 2026-12-10
//   	💬 2026-12-11 09:30 · André · Daily · texto do registro
//   	Outras observações
//   - [-] Cartão cancelado ❌ 2026-12-11
//
// Regra de ouro: mudar um item = alterar só as linhas dele; o resto do arquivo fica byte a byte igual.
// Linha antiga editada: só o que mudou é trocado (os outros sinais ficam onde estavam).

import { mesclarCampos, mesclarLista } from './mesclar.js'; // M103

export const COLUMNS = [
  { id: 'para-fazer', title: 'Para fazer' },
  { id: 'fazendo', title: 'Fazendo' },
  { id: 'on-hold', title: 'On hold' }, // 0.7: "estou aguardando alguém ou algo"
  { id: 'em-espera', title: 'Em espera' },
  { id: 'acompanhamento', title: 'Acompanhamento' },
  { id: 'feito', title: 'Feito' },
];

export const CATEGORIES = [
  { id: 'pessoal', label: 'Pessoal' },
  { id: 'faculdade', label: 'Faculdade' },
  { id: 'provas', label: 'Provas' },
  { id: 'tcc', label: 'TCC' },
  { id: 'estagio', label: 'Estágio' },
  { id: 'saude', label: 'Saúde' },
  { id: 'financas', label: 'Finanças' },
  { id: 'casa', label: 'Casa' },
  { id: 'lazer', label: 'Lazer' },
];
const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
export const categoryLabel = (id) => (CATEGORIES.find((c) => c.id === id) || { label: id || 'Sem categoria' }).label;

// Tipos de registro 💬 (lista fixa, editável aqui).
export const LOG_TYPES = ['Daily', 'Alinhamento', 'Acompanhamento', 'Decisão'];

export const TASKS_TEMPLATE = '---\ntipo: tarefas\n---\n\n## Para fazer\n\n## Fazendo\n\n## On hold\n\n## Em espera\n\n## Acompanhamento\n\n## Feito\n';

export const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const oneLine = (s) => norm(String(s == null ? '' : s).replace(/[\r\n]+/g, ' '));

// Linhas ---------------------------------------------------------------------------------------
export function splitLines(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const trailing = text.endsWith('\n');
  const lines = text.split(/\r?\n/);
  if (trailing) lines.pop();
  return { lines, eol, trailing };
}
// Sem "\n" no fim no original = continua sem (round-trip byte a byte).
export const joinLines = ({ lines, eol, trailing }) => lines.join(eol) + (trailing ? eol : '');

// Sinais da linha ----------------------------------------------------------------------------------
const TASK_RE = /^- \[([ xX-])\] ?(.*)$/;
const LINE_HEAD_RE = /^(\s*- \[)([ xX-])(\] ?)(.*)$/;
const HEADING_RE = /^##\s+(.+?)\s*#*\s*$/;
const IND_RE = /^(?:\t| {4})/;
const LINKS_RE = /^🔗️?(?:\s+(.*))?$/u;
const LOG_RE = /^💬️?\s*(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})\s*·\s*([^·]*?)\s*·\s*([^·]*?)\s*·\s*(.*)$/u;
const TAG_RE = /(^|\s)#([\p{L}\p{N}_\-/]+)(?=\s|$)/gu;
const BOX_STATUS = { ' ': 'open', x: 'done', X: 'done', '-': 'cancelled' };
const STATUS_BOX = { open: ' ', done: 'x', cancelled: '-' };

const dateTok = (emoji) => new RegExp(`\\s${emoji}\\uFE0F?\\s*(\\d{4}-\\d{2}-\\d{2})(?=\\s|$)`, 'u');
// Ordem canônica ao gravar (depois das #categorias): 🛫 📅 ⏫/🔽 ⭐ 📌 ✅/❌
const TOKENS = [
  { key: 'startDate', re: dateTok('🛫'), fmt: (v) => (v ? ` 🛫 ${v}` : '') },
  { key: 'due', re: dateTok('📅'), fmt: (v) => (v ? ` 📅 ${v}` : '') },
  { key: 'prio', re: /\s[⏫🔺🔼🔽⏬]️?(?=\s|$)/u, fmt: (v) => (v === 'alta' ? ' ⏫' : v === 'baixa' ? ' 🔽' : '') },
  { key: 'star', re: dateTok('⭐'), fmt: (v) => (v ? ` ⭐ ${v}` : '') },
  { key: 'pin', re: /\s📌️?(?=\s|$)/u, fmt: (v) => (v ? ' 📌' : '') },
  { key: 'doneDate', re: dateTok('✅'), fmt: (v) => (v ? ` ✅ ${v}` : '') },
  { key: 'cancelDate', re: dateTok('❌'), fmt: (v) => (v ? ` ❌ ${v}` : '') },
];
const TOKEN = Object.fromEntries(TOKENS.map((t) => [t.key, t]));

// Texto da linha (sem "- [ ]") -> campos. Os sinais nunca vazam para o título.
export function parseTaskText(text) {
  let s = ` ${text} `;
  const take = (re) => {
    const m = re.exec(s);
    if (!m) return null;
    s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
    return m[1];
  };
  const startDate = take(TOKEN.startDate.re);
  const due = take(TOKEN.due.re);
  const star = take(TOKEN.star.re);
  const doneDate = take(TOKEN.doneDate.re);
  const cancelDate = take(TOKEN.cancelDate.re);
  let prio = 'media';
  if (/[⏫🔺]/u.test(s)) prio = 'alta';
  else if (/[🔽⏬]/u.test(s)) prio = 'baixa';
  s = s.replace(/\s?[⏫🔺🔼🔽⏬]️?/gu, ' ');
  const pin = /📌/u.test(s);
  s = s.replace(/\s?📌️?/gu, ' ');
  const tags = [];
  s = s.replace(TAG_RE, (_m, sp, tag) => { tags.push(tag); return sp; });
  const title = norm(s);
  const category = tags.find((t) => CATEGORY_IDS.has(t.toLowerCase())) || null;
  return { title, due, star, doneDate, startDate, cancelDate, pin, prio, tags, category: category ? category.toLowerCase() : null };
}

// Troca, tira ou põe um sinal na linha. Sinal novo entra na posição canônica em relação aos que já existem.
function setToken(s, key, value) {
  const tok = TOKEN[key];
  const want = tok.fmt(value);
  const m = tok.re.exec(s);
  if (m) return m[0] === want ? s : s.slice(0, m.index) + want + s.slice(m.index + m[0].length);
  if (!want) return s;
  const k = TOKENS.indexOf(tok);
  for (let j = k + 1; j < TOKENS.length; j++) {
    const n = TOKENS[j].re.exec(s);
    if (n) return s.slice(0, n.index) + want + s.slice(n.index);
  }
  for (let j = k - 1; j >= 0; j--) {
    const p = TOKENS[j].re.exec(s);
    if (p) { const e = p.index + p[0].length; return s.slice(0, e) + want + s.slice(e); }
  }
  return s.replace(/\s+$/, '') + want;
}

// Onde termina o título: no 1º sinal ou #tag.
function firstTokenIndex(s) {
  let idx = s.replace(/\s+$/, '').length;
  for (const t of TOKENS) { const m = t.re.exec(s); if (m && m.index < idx) idx = m.index; }
  const tm = /\s#[\p{L}\p{N}_\-/]+(?=\s|$)/u.exec(s);
  if (tm && tm.index < idx) idx = tm.index;
  return idx;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Linha nova, ordem canônica: título #categorias 🛫 📅 ⏫/🔽 ⭐ 📌 ✅/❌
function formatLine(indent, status, f) {
  let s = `${indent}- [${STATUS_BOX[status] || ' '}] ${norm(f.title)}`;
  const others = (f.tags || []).filter((x) => !CATEGORY_IDS.has(String(x).toLowerCase()) && (!f.category || String(x).toLowerCase() !== f.category));
  for (const tag of [...(f.category ? [f.category] : []), ...others]) s += ` #${tag}`;
  for (const t of TOKENS) {
    if (t.key === 'doneDate' && status === 'cancelled') continue; // [ ] com ✅ (caso antigo) mantém o ✅
    if (t.key === 'cancelDate' && status !== 'cancelled') continue;
    s += t.fmt(f[t.key]);
  }
  return s;
}

const statusOf = (t) => t.status || (t.cancelled ? 'cancelled' : t.done ? 'done' : 'open');
export const taskLine = (t) => formatLine('', statusOf(t), t);

const FIELD_KEYS = ['title', 'category', 'tags', ...TOKENS.map((t) => t.key)];
const same = (a, b) => (a || null) === (b || null);

// Edita uma linha de cartão ou subtarefa mexendo só no que mudou. `patch` pode ter title, category, tags e os
// sinais (startDate, due, prio, star, pin, doneDate, cancelDate). Valor null/false tira o sinal.
export function editTaskLine(line, patch) {
  const m = LINE_HEAD_RE.exec(line);
  if (!m) return line;
  const head = m[1] + m[2] + m[3];
  const cur = parseTaskText(m[4]);
  let s = ` ${m[4]}`;
  if ('title' in patch && norm(patch.title) !== cur.title) {
    const idx = firstTokenIndex(s);
    if (norm(s.slice(0, idx)) !== cur.title) {
      // título misturado com sinais (raro): reescreve a linha inteira na ordem canônica
      const indent = /^\s*/.exec(line)[0];
      const f = { ...cur };
      for (const k of FIELD_KEYS) if (k in patch) f[k] = patch[k];
      return formatLine(indent, BOX_STATUS[m[2]], f);
    }
    s = ` ${norm(patch.title)}${s.slice(idx)}`;
  }
  if ('category' in patch || 'tags' in patch) {
    const cat = 'category' in patch ? (patch.category || null) : cur.category;
    const others = ('tags' in patch ? (patch.tags || []) : cur.tags)
      .filter((x) => !CATEGORY_IDS.has(String(x).toLowerCase()));
    const want = [...(cat ? [cat] : []), ...others];
    const has = new Set(cur.tags.map((x) => x.toLowerCase()));
    const wanted = new Set(want.map((x) => String(x).toLowerCase()));
    for (const tag of cur.tags) {
      if (!wanted.has(tag.toLowerCase())) s = s.replace(new RegExp(`\\s#${escapeRe(tag)}(?=\\s|$)`, 'u'), '');
    }
    const add = want.filter((x) => !has.has(String(x).toLowerCase()));
    if (add.length) {
      const chunk = add.map((x) => ` #${x}`).join('');
      const tm = /\s#[\p{L}\p{N}_\-/]+(?=\s|$)/u.exec(s);
      const at = tm ? tm.index : firstTokenIndex(s);
      s = s.slice(0, at) + chunk + s.slice(at);
    }
  }
  for (const t of TOKENS) {
    if (!(t.key in patch)) continue;
    const v = t.key === 'prio' ? (patch.prio || 'media') : patch[t.key];
    if (t.key === 'prio' ? v === cur.prio : same(v, cur[t.key])) continue;
    s = setToken(s, t.key, v);
  }
  return head + s.slice(1);
}

// Muda o estado da linha (cartão ou subtarefa): [ ] aberta · [x] + ✅ feita · [-] + ❌ cancelada.
export function setStatusOnLine(line, status, dateIso) {
  const m = LINE_HEAD_RE.exec(line);
  if (!m) return line;
  const cur = parseTaskText(m[4]);
  let s = m[1] + STATUS_BOX[status] + m[3] + m[4];
  s = setToken(s, 'doneDate', status === 'done' ? (cur.doneDate || dateIso) : null);
  s = setToken(s, 'cancelDate', status === 'cancelled' ? (cur.cancelDate || dateIso) : null);
  return s;
}
// Compatível com a 0.6: concluir/reabrir.
export const setDoneOnLine = (line, done, dateIso) => setStatusOnLine(line, done ? 'done' : 'open', dateIso);

// Leitura ---------------------------------------------------------------------------------------
function depthOf(line) {
  let d = 0;
  let s = line;
  while (IND_RE.test(s)) { s = s.replace(IND_RE, ''); d++; }
  return { depth: d, rest: s };
}

export function columnOfHeading(title) {
  const f = fold(title);
  const col = COLUMNS.find((c) => fold(c.title) === f);
  return col ? col.id : null;
}

const linkTargets = (s) => [...String(s || '').matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].trim()).filter(Boolean);

function parseSubtask(rest, i, lines) {
  const sm = TASK_RE.exec(rest);
  const p = parseTaskText(sm[2]);
  let status = BOX_STATUS[sm[1]];
  if (status === 'open' && p.doneDate) status = 'done'; // [ ] com ✅ (caso antigo) conta como feita; não regrava
  return {
    status, done: status === 'done', cancelled: status === 'cancelled',
    text: sm[2], title: p.title, due: p.due, doneDate: p.doneDate, cancelDate: p.cancelDate, pin: p.pin,
    comments: [], line: i, end: i, raw: [lines[i]],
  };
}

// Arquivo -> { sections, tasks }. Cada tarefa guarda a linha original (ref.raw) para ser achada de novo.
// items = linhas-filhas na ordem do arquivo: desc | note | links | log | sub | orphan (índices absolutos).
export function parseTasks(text) {
  const { lines } = splitLines(text || '');
  const sections = [];
  const tasks = [];
  let column = null;
  const seen = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hm = HEADING_RE.exec(line);
    if (hm) {
      column = columnOfHeading(hm[1]);
      sections.push({ title: hm[1], column, line: i });
      continue;
    }
    const tm = TASK_RE.exec(line);
    if (!tm || !column) continue;
    let end = i;
    const subtasks = [];
    const notes = [];
    const logs = [];
    const items = [];
    let links = [];
    let linksLine = null;
    let sub = null;
    while (end + 1 < lines.length) {
      const next = lines[end + 1];
      if (!next.trim() || !IND_RE.test(next)) break;
      end++;
      const { depth, rest } = depthOf(next);
      if (depth === 1) {
        sub = null;
        if (TASK_RE.test(rest)) {
          sub = parseSubtask(rest, end, lines);
          subtasks.push(sub);
          items.push({ kind: 'sub', from: end, to: end, sub });
          continue;
        }
        const lm = LINKS_RE.exec(rest);
        if (lm && linksLine === null) {
          linksLine = end;
          links = linkTargets(lm[1]);
          items.push({ kind: 'links', from: end, to: end });
          continue;
        }
        const g = LOG_RE.exec(rest);
        if (g) {
          logs.push({ date: g[1], time: g[2].padStart(5, '0'), author: g[3], type: g[4], text: g[5], line: end });
          items.push({ kind: 'log', from: end, to: end });
          continue;
        }
        items.push({ kind: notes.length ? 'note' : 'desc', from: end, to: end });
        notes.push(rest);
        continue;
      }
      // 2 níveis ou mais: logo abaixo de uma subtarefa = comentário dela (vai junto ao reordenar)
      if (sub) {
        sub.end = end;
        sub.raw.push(next);
        if (!TASK_RE.test(rest)) sub.comments.push(rest.trim());
        items[items.length - 1].to = end;
        continue;
      }
      items.push({ kind: notes.length ? 'note' : 'desc', from: end, to: end });
      notes.push(next.replace(IND_RE, '')); // como na 0.6: a linha menos um recuo
    }
    const ordinal = seen.get(line) || 0;
    seen.set(line, ordinal + 1);
    const parsed = parseTaskText(tm[2]);
    const status = BOX_STATUS[tm[1]];
    tasks.push({
      ...parsed,
      status,
      done: status !== 'open', // "fechada" (feita ou cancelada): fora das abertas, da pílula e do Hoje
      cancelled: status === 'cancelled',
      column,
      subtasks,
      notes,
      links,
      linksLine,
      logs,
      items,
      start: i,
      end,
      ref: { raw: line, ordinal },
      key: `${line}#${ordinal}`,
    });
    i = end;
  }
  return { sections, tasks };
}

export const openSubtasks = (t) => (t && t.subtasks ? t.subtasks.filter((s) => s.status === 'open') : []);

// Escrita: blocos ---------------------------------------------------------------------------------
export const linksLineText = (links) => `\t🔗 ${links.map((l) => `[[${l}]]`).join(' · ')}`;
const cleanLink = (l) => String(l || '').replace(/^\[\[/, '').replace(/\]\]$/, '').trim();

// Título novo sem [[links]]: os do fim saem; os do meio da frase viram o texto deles ([[Nota|apelido]] -> apelido).
// links = todos os alvos que estavam no título antigo ou no novo (sem o |apelido), para irem à linha 🔗.
const LINK_IN_TITLE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
export function titleLinksOut(oldTitle, newTitle) {
  const targets = (s) => [...String(s || '').matchAll(LINK_IN_TITLE)].map((m) => m[1].trim());
  const links = [...new Set([...targets(oldTitle), ...targets(newTitle)])].filter(Boolean);
  const inline = (s) => s.replace(LINK_IN_TITLE, (_, a, b) => (b || a.split('#')[0]).trim());
  let title = String(newTitle || '');
  const TAIL = /\s*\[\[[^\]]+\]\]\s*$/;
  while (TAIL.test(title)) title = title.replace(TAIL, '');
  title = inline(title).replace(/\s+/g, ' ').trim();
  if (!title) title = inline(String(newTitle || '')).replace(/\s+/g, ' ').trim();
  return { title, links };
}
const cleanField = (s) => oneLine(s).replace(/·/g, '-');

export function logLineText({ date, time, author, type, text }) {
  return `\t💬 ${date} ${time} · ${cleanField(author) || 'Eu'} · ${cleanField(type) || LOG_TYPES[0]} · ${oneLine(text)}`;
}

// Subtarefa do editor -> linhas. Com `orig` (subtarefa lida do arquivo) mexe só no que mudou e leva os comentários.
// s = { orig?, title, status, pin?, newComments? } (newComments: comentários novos, entram depois dos que já existem).
function subBlock(s, todayIso) {
  const status = s.status || (s.cancelled ? 'cancelled' : s.done ? 'done' : 'open');
  const extra = (s.newComments || []).map(oneLine).filter(Boolean).map((c) => `\t\t${c}`);
  const o = s.orig;
  if (o) {
    const title = norm(s.title != null ? s.title : o.title);
    let first = o.raw[0];
    if (title !== o.title) first = editTaskLine(first, { title });
    if ('pin' in s && !!s.pin !== !!o.pin) first = editTaskLine(first, { pin: !!s.pin });
    if ('due' in s && !same(s.due, o.due)) first = editTaskLine(first, { due: s.due || null });
    if (status !== o.status) first = setStatusOnLine(first, status, todayIso);
    return [first, ...o.raw.slice(1), ...extra];
  }
  const title = norm(s.title != null ? s.title : s.text);
  let line = `\t- [${STATUS_BOX[status]}] ${title}${s.due ? ` 📅 ${s.due}` : ''}${s.pin ? ' 📌' : ''}`;
  if (status !== 'open' && todayIso && !/[✅❌]/u.test(title)) line = setStatusOnLine(line, status, todayIso);
  return [line, ...(s.comments || []).filter((c) => norm(c)).map((c) => `\t\t${oneLine(c)}`), ...extra];
}
// A mesma subtarefa do arquivo? O save relê o arquivo (objetos novos): compara posição + linhas, não o objeto.
const sameSub = (a, b) => !!a && !!b && (a === b || (a.line === b.line && a.raw.join('\n') === b.raw.join('\n')));
const subChanged = (s, o) => {
  const status = s.status || (s.cancelled ? 'cancelled' : s.done ? 'done' : 'open');
  return !sameSub(s.orig, o) || norm(s.title != null ? s.title : s.text) !== o.title || status !== o.status
    || ('pin' in s && !!s.pin !== !!o.pin) || ('due' in s && !same(s.due, o.due)) || (s.newComments || []).some((c) => oneLine(c));
};

// Bloco de tarefa nova (ordem do spec): linha, descrição, 🔗, subtarefas, observações.
export function taskBlock(t, todayIso) {
  const notes = (t.notes || []).map((x) => String(x).trim()).filter(Boolean);
  const links = (t.links || []).map(cleanLink).filter(Boolean);
  return [
    taskLine(t),
    ...notes.slice(0, 1).map((x) => `\t${x}`),
    ...(links.length ? [linksLineText(links)] : []),
    ...(t.subtasks || []).filter((x) => norm(x.title != null ? x.title : x.text)).flatMap((x) => subBlock(x, todayIso)),
    ...notes.slice(1).map((x) => `\t${x}`),
  ];
}

// Trava (spec, regra 7) ----------------------------------------------------------------------------
export class TravaError extends Error {
  constructor(n) {
    super(`Há ${n} ${n === 1 ? 'subtarefa aberta' : 'subtarefas abertas'}. Conclua ou cancele antes de concluir o cartão.`);
    this.code = 'OPEN_SUBTASKS';
    this.open = n;
  }
}

// Fecha um bloco (linhas do cartão): status do cartão + cascata nas subtarefas abertas.
// mode: 'all' = conclui as abertas · 'cancel' = cancela as abertas · nada = trava se houver aberta.
function closeBlock(block, status, todayIso, mode) {
  const out = [...block];
  const open = [];
  for (let i = 1; i < out.length; i++) {
    const { depth, rest } = depthOf(out[i]);
    if (depth !== 1) continue;
    const sm = TASK_RE.exec(rest);
    if (!sm || sm[1] !== ' ' || parseTaskText(sm[2]).doneDate) continue;
    open.push(i);
  }
  const cascade = status === 'cancelled' ? 'cancel' : mode;
  if (open.length && !cascade) throw new TravaError(open.length);
  for (const i of open) out[i] = setStatusOnLine(out[i], cascade === 'cancel' ? 'cancelled' : 'done', todayIso);
  out[0] = setStatusOnLine(out[0], status, todayIso);
  return out;
}

// Posições no arquivo ------------------------------------------------------------------------------
function findTask(lines, ref) {
  const { tasks } = parseTasks(lines.join('\n'));
  const hit = tasks.find((t) => t.ref.raw === ref.raw && t.ref.ordinal === ref.ordinal)
    || tasks.find((t) => t.ref.raw === ref.raw);
  if (!hit) throw new Error('Essa tarefa mudou no arquivo. A lista foi atualizada; tente de novo.');
  return hit;
}

function findSub(lines, ref, subIndex) {
  const s = findTask(lines, ref).subtasks[subIndex];
  if (!s) throw new Error('Essa subtarefa mudou no arquivo. A lista foi atualizada; tente de novo.');
  return s;
}

function sectionBounds(lines, columnId) {
  let h = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = HEADING_RE.exec(lines[i]);
    if (!m) continue;
    if (h >= 0) return { h, end: i };
    if (columnOfHeading(m[1]) === columnId) h = i;
  }
  return h >= 0 ? { h, end: lines.length } : null;
}

// Coluna que falta: On hold nasce logo depois de "## Fazendo"; as outras, no fim (como na 0.6).
function ensureSection(lines, columnId) {
  const b = sectionBounds(lines, columnId);
  if (b) return b;
  const title = COLUMNS.find((c) => c.id === columnId).title;
  const fz = columnId === 'on-hold' ? sectionBounds(lines, 'fazendo') : null;
  if (fz && fz.end < lines.length) {
    const chunk = [`## ${title}`, ''];
    if (fz.end > 0 && lines[fz.end - 1] !== '') chunk.unshift('');
    lines.splice(fz.end, 0, ...chunk);
    return sectionBounds(lines, columnId);
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (lines.length) lines.push('');
  lines.push(`## ${title}`);
  return sectionBounds(lines, columnId);
}

// Insere um bloco na coluna, na posição `index` (0 = topo; Infinity = fim), cuidando das linhas em branco.
function insertBlock(lines, columnId, index, block) {
  const b = ensureSection(lines, columnId);
  const { tasks } = parseTasks(lines.join('\n'));
  const inCol = tasks.filter((t) => t.start > b.h && t.start < b.end);
  let at;
  if (inCol.length && index < inCol.length) at = inCol[Math.max(0, index)].start;
  else if (inCol.length) at = inCol[inCol.length - 1].end + 1;
  else {
    if (lines[b.h + 1] !== '') lines.splice(b.h + 1, 0, '');
    at = b.h + 2;
  }
  lines.splice(at, 0, ...block);
  const after = at + block.length;
  if (after < lines.length && lines[after] !== '' && HEADING_RE.test(lines[after])) lines.splice(after, 0, '');
}

function removeBlock(lines, task) {
  lines.splice(task.start, task.end - task.start + 1);
  // não deixa duas linhas em branco seguidas (nem branco sobrando no fim) onde a tarefa estava
  const i = task.start;
  if (i > 0 && lines[i - 1] === '' && (i >= lines.length || lines[i] === '')) lines.splice(i - 1, 1);
}

function withLines(text, fn) {
  const doc = splitLines(text || TASKS_TEMPLATE);
  fn(doc.lines);
  return joinLines(doc);
}

const lastItem = (t, kind) => { for (let k = t.items.length - 1; k >= 0; k--) if (t.items[k].kind === kind) return t.items[k]; return null; };
const firstItem = (t, kind) => t.items.find((x) => x.kind === kind) || null;
// Linha logo depois do 1º tipo que existir (na ordem dada); senão logo depois do título.
function afterFirst(t, kinds) {
  for (const k of kinds) { const it = lastItem(t, k); if (it) return it.to + 1; }
  return t.start + 1;
}

const pickLineFields = (data) => Object.fromEntries(FIELD_KEYS.filter((k) => k in data).map((k) => [k, data[k]]));

// Bloco editado pelo editor: linha 1 mexendo só no que mudou; filhos só se subtarefas/observações mudaram.
function editedBlock(lines, t, data, todayIso) {
  const first = editTaskLine(lines[t.start], pickLineFields(data));
  const children = lines.slice(t.start + 1, t.end + 1);
  const subsIn = data.subtasks;
  const notesIn = data.notes ? data.notes.map((x) => String(x).trim()).filter(Boolean) : null;
  const subsChanged = !!subsIn && (subsIn.length !== t.subtasks.length || subsIn.some((s, i) => subChanged(s, t.subtasks[i])));
  const notesChanged = !!notesIn && (notesIn.length !== t.notes.length || notesIn.some((n, i) => n !== String(t.notes[i]).trim()));
  if (!subsChanged && !notesChanged) return [first, ...children];
  const subLines = (subsIn || t.subtasks.map((s) => ({ orig: s }))).flatMap((s) => subBlock(s, todayIso));
  const slice = (it) => lines.slice(it.from, it.to + 1);
  if (!notesChanged && subsIn) {
    // Cada subtarefa que já existia fica no lugar dela (mesmo com 💬 ou observação no meio); as novas entram logo
    // depois da anterior na lista; apagadas saem. Se a ordem mudou, cai no caso de baixo (bloco refeito junto).
    const idx = subsIn.map((s) => (s.orig ? t.subtasks.findIndex((o) => sameSub(s.orig, o)) : -1));
    const kept = idx.filter((x) => x >= 0);
    if (t.subtasks.length && kept.every((v, k) => k === 0 || v > kept[k - 1])) {
      const after = new Map(); // índice original → linhas novas logo depois dele (-1 = antes da 1ª)
      let prev = -1;
      subsIn.forEach((s, k) => {
        if (idx[k] >= 0) { prev = idx[k]; return; }
        if (!after.has(prev)) after.set(prev, []);
        after.get(prev).push(...subBlock(s, todayIso));
      });
      const byOrig = new Map();
      subsIn.forEach((s, k) => { if (idx[k] >= 0) byOrig.set(idx[k], s); });
      const out = [];
      let j = 0;
      for (const it of t.items) {
        if (it.kind !== 'sub') { out.push(...slice(it)); continue; }
        if (j === 0 && after.has(-1)) out.push(...after.get(-1));
        if (byOrig.has(j)) out.push(...subBlock(byOrig.get(j), todayIso));
        if (after.has(j)) out.push(...after.get(j));
        j++;
      }
      return [first, ...out];
    }
  }
  if (!notesChanged) {
    // troca as subtarefas no lugar da 1ª; o resto fica onde estava
    const out = [];
    let placed = false;
    for (const it of t.items) {
      if (it.kind === 'sub') { if (!placed) { out.push(...subLines); placed = true; } continue; }
      out.push(...slice(it));
    }
    if (!placed) {
      const anchor = lastItem(t, 'links') || firstItem(t, 'desc');
      const at = anchor ? t.items.filter((it) => it.kind !== 'sub' && it.to <= anchor.to).reduce((n, it) => n + it.to - it.from + 1, 0) : 0;
      out.splice(at, 0, ...subLines);
    }
    return [first, ...out];
  }
  // observações mudaram: ordem do spec (descrição, 🔗, subtarefas, 💬, outras observações)
  const links = t.items.filter((it) => it.kind === 'links').flatMap(slice);
  const logs = t.items.filter((it) => it.kind === 'log').flatMap(slice);
  return [
    first,
    ...notesIn.slice(0, 1).map((x) => `\t${x}`),
    ...links,
    ...subLines,
    ...logs,
    ...notesIn.slice(1).map((x) => `\t${x}`),
  ];
}

// M103 (D6): subtarefas e observações do editor "Editar tarefa" quando o cartão pode ter mudado no arquivo com ele aberto (ver
// mesclar.js). abriu = o cartão com que o editor abriu (as linhas do editor têm orig = abriu.subtasks[i]); t = o do arquivo agora.
// A linha do cartão não entra: se ela mudou por fora, findTask não acha o cartão e nada é gravado.
export function mesclarCartao(abriu, data, t) {
  const notas = (x) => ({ notes: (x.notes || []).map((n) => String(n).trim()).filter(Boolean) });
  const base = notas(abriu);
  const r = mesclarCampos({ abriu: base, inicial: base, form: data, atual: notas(t) }, ['notes']);
  if (data.subtasks) {
    r.dados.subtasks = mesclarLista({
      abriu: abriu.subtasks, form: data.subtasks, atual: t.subtasks,
      chaves: [(s) => s.raw.join('\n'), (s) => s.title],
      origem: (s) => (s.orig ? abriu.subtasks.indexOf(s.orig) : -1),
      mexeu: (s, o) => norm(s.title) !== o.title || s.status !== o.status || !!s.pin !== !!o.pin || !!(s.newComments || []).length,
      juntar: (s, o, c) => ({
        orig: c, title: norm(s.title) !== o.title ? s.title : c.title, status: s.status !== o.status ? s.status : c.status,
        pin: !!s.pin !== !!o.pin ? !!s.pin : c.pin, newComments: s.newComments || [],
      }),
      soForm: (s, o) => (o ? { title: s.title, status: s.status, pin: s.pin, due: o.due, comments: o.comments, newComments: s.newComments } : s),
      soAtual: (c, s) => ({
        orig: c, title: c.title, status: s && s.status !== 'open' ? s.status : c.status, pin: !!((s && s.pin) || c.pin), newComments: (s && s.newComments) || [],
      }),
      texto: (s) => norm(s.title),
    });
  }
  return r;
}

// Operações (texto -> texto novo). `ref` = task.ref de parseTasks. Datas e hora entram por parâmetro.
export const tasksOps = {
  add(text, data, column = 'para-fazer', index = Infinity, todayIso = null) {
    const done = column === 'feito';
    return withLines(text, (lines) => insertBlock(lines, column, index, taskBlock({ ...data, status: done ? 'done' : 'open', doneDate: done ? (data.doneDate || todayIso) : null }, todayIso)));
  },
  // Só a linha do cartão (⭐, prazo…). Com subtasks/notes no data, mexe também nos filhos.
  // Título editado: os [[links]] que saíram do título (ou foram digitados nele) vão para a linha 🔗, nunca se perdem.
  update(text, ref, data, todayIso = null) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      let moved = [];
      if (data && typeof data.title === 'string' && data.title !== t.title) {
        const out = titleLinksOut(t.title, data.title);
        moved = out.links;
        data = { ...data, title: out.title };
      }
      lines.splice(t.start, t.end - t.start + 1, ...editedBlock(lines, t, data, todayIso));
      if (!moved.length) return;
      const nt = parseTasks(lines.join('\n')).tasks.find((x) => x.start === t.start);
      if (!nt) return;
      const add = moved.filter((l) => !nt.links.includes(l));
      if (!add.length) return;
      if (nt.linksLine !== null) lines[nt.linksLine] = linksLineText([...nt.links, ...add]);
      else lines.splice(afterFirst(nt, ['desc']), 0, linksLineText(add));
    });
  },
  remove(text, ref) {
    return withLines(text, (lines) => removeBlock(lines, findTask(lines, ref)));
  },
  // Mover entre colunas: entrar em Feito conclui (✅ hoje; trava se houver subtarefa aberta e não vier opts.closeMode);
  // sair de Feito reabre. Mover dentro de Feito não mexe no cartão (dados antigos ficam como estão).
  move(text, ref, toColumn, index, todayIso, opts = {}) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      let block = lines.slice(t.start, t.end + 1);
      if (toColumn === 'feito' && !t.done) block = closeBlock(block, 'done', todayIso, opts.closeMode);
      else if (toColumn !== 'feito' && t.done) block[0] = setStatusOnLine(block[0], 'open', todayIso);
      removeBlock(lines, t);
      insertBlock(lines, toColumn, index, block);
    });
  },
  // Círculo: aberta -> concluída no topo de Feito (com trava); fechada -> reaberta no topo de Para fazer.
  toggle(text, ref, todayIso, opts = {}) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      let block = lines.slice(t.start, t.end + 1);
      if (t.done) block[0] = setStatusOnLine(block[0], 'open', todayIso);
      else block = closeBlock(block, 'done', todayIso, opts.closeMode);
      removeBlock(lines, t);
      insertBlock(lines, t.done ? 'para-fazer' : 'feito', 0, block);
    });
  },
  // Concluir com cascata: mode 'all' | 'cancel' | undefined (trava).
  complete(text, ref, todayIso, mode) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const block = closeBlock(lines.slice(t.start, t.end + 1), 'done', todayIso, mode);
      removeBlock(lines, t);
      insertBlock(lines, 'feito', 0, block);
    });
  },
  // "Não vou fazer": [-] ❌ hoje, abertas viram [-] ❌ hoje (as feitas continuam feitas), motivo opcional, topo de Feito.
  cancel(text, ref, todayIso, reason) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const block = closeBlock(lines.slice(t.start, t.end + 1), 'cancelled', todayIso, 'cancel');
      if (oneLine(reason)) block.push(`\tMotivo: ${oneLine(reason)}`);
      removeBlock(lines, t);
      insertBlock(lines, 'feito', 0, block);
    });
  },
  // Salvar do editor: reescreve só o que mudou e, se a coluna mudou, move (Feito conclui com trava; sair reabre).
  // opts.abriu (M103) = o cartão com que o editor abriu: o que mudou no arquivo desde então é mantido.
  save(text, ref, data, column, todayIso, opts = {}) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      if (opts.abriu) {
        data = mesclarCartao(opts.abriu, data, t).dados;
        if (column === opts.abriu.column) column = t.column; // o André não trocou a coluna: vale a do arquivo
      }
      const target = column || t.column;
      let block = editedBlock(lines, t, data, todayIso);
      if (target === 'feito' && !t.done) block = closeBlock(block, 'done', todayIso, opts.closeMode);
      else if (target !== 'feito' && t.done) block[0] = setStatusOnLine(block[0], 'open', todayIso);
      if (target === t.column) {
        lines.splice(t.start, t.end - t.start + 1, ...block);
        return;
      }
      removeBlock(lines, t);
      insertBlock(lines, target, target === 'feito' ? 0 : Infinity, block);
    });
  },
  // Reordenar colunas: move a seção "## Coluna" inteira (título + tarefas) para antes de `beforeId`
  // (null = depois da última coluna do quadro, antes de Feito). Texto fora das seções fica onde está.
  moveColumn(text, columnId, beforeId) {
    return withLines(text, (lines) => {
      if (columnId === beforeId || columnId === 'feito') return;
      ensureSection(lines, columnId);
      const b = sectionBounds(lines, columnId);
      const block = lines.slice(b.h, b.end);
      while (block.length && block[block.length - 1] === '') block.pop();
      lines.splice(b.h, b.end - b.h);
      while (b.h > 0 && lines[b.h - 1] === '' && (b.h >= lines.length || lines[b.h] === '')) lines.splice(b.h - 1, 1);
      let at;
      if (beforeId) {
        ensureSection(lines, beforeId);
        at = sectionBounds(lines, beforeId).h;
      } else {
        const feito = sectionBounds(lines, 'feito');
        at = feito ? feito.h : lines.length;
      }
      const chunk = [...block, ''];
      if (at > 0 && lines[at - 1] !== '') chunk.unshift('');
      lines.splice(at, 0, ...chunk);
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
    });
  },

  // Subtarefas ------------------------------------------------------------------------------------
  setSubtaskStatus(text, ref, subIndex, status, todayIso, reason) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const s = t.subtasks[subIndex];
      if (!s) throw new Error('Essa subtarefa mudou no arquivo. A lista foi atualizada; tente de novo.');
      if (s.status !== status) lines[s.line] = setStatusOnLine(lines[s.line], status, todayIso);
      if (oneLine(reason)) lines.splice(s.end + 1, 0, `\t\tMotivo: ${oneLine(reason)}`);
    });
  },
  toggleSubtask(text, ref, subIndex, todayIso) {
    const t = parseTasks(text).tasks.find((x) => x.ref.raw === ref.raw);
    const s = t && t.subtasks[subIndex];
    return tasksOps.setSubtaskStatus(text, ref, subIndex, s && s.status === 'open' ? 'done' : 'open', todayIso);
  },
  cancelSubtask(text, ref, subIndex, todayIso, reason) {
    return tasksOps.setSubtaskStatus(text, ref, subIndex, 'cancelled', todayIso, reason);
  },
  // Comentário de subtarefa: linha com 2 TABs logo abaixo dela (depois dos comentários que já existem).
  commentSubtask(text, ref, subIndex, comment) {
    const lineList = String(comment || '').split(/\r?\n/).map(oneLine).filter(Boolean);
    if (!lineList.length) return text;
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const s = t.subtasks[subIndex];
      if (!s) throw new Error('Essa subtarefa mudou no arquivo. A lista foi atualizada; tente de novo.');
      lines.splice(s.end + 1, 0, ...lineList.map((c) => `\t\t${c}`));
    });
  },
  // Reordenar: move a linha da subtarefa com os comentários dela para a posição `to` entre as subtarefas.
  moveSubtask(text, ref, from, to) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const s = t.subtasks[from];
      if (!s) throw new Error('Essa subtarefa mudou no arquivo. A lista foi atualizada; tente de novo.');
      if (from === to) return;
      const block = lines.splice(s.line, s.end - s.line + 1);
      const rest = t.subtasks.filter((x) => x !== s).map((x) => (x.line > s.line ? { ...x, line: x.line - block.length, end: x.end - block.length } : x));
      const at = to < rest.length ? rest[Math.max(0, to)].line : (rest.length ? rest[rest.length - 1].end + 1 : s.line);
      lines.splice(at, 0, ...block);
    });
  },

  // Vínculos (linha 🔗) --------------------------------------------------------------------------
  addLink(text, ref, link) {
    const l = cleanLink(link);
    if (!l) return text;
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      if (t.linksLine !== null) {
        if (t.links.includes(l)) return;
        lines[t.linksLine] = linksLineText([...t.links, l]);
        return;
      }
      lines.splice(afterFirst(t, ['desc']), 0, linksLineText([l]));
    });
  },
  removeLink(text, ref, link) {
    const l = cleanLink(link);
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      if (t.linksLine === null || !t.links.includes(l)) return;
      const left = t.links.filter((x) => x !== l);
      if (left.length) lines[t.linksLine] = linksLineText(left);
      else lines.splice(t.linksLine, 1);
    });
  },

  // Registro 💬 (linha do tempo): depois do último registro; senão depois das subtarefas, do 🔗 ou da descrição.
  addLog(text, ref, entry) {
    if (!oneLine(entry && entry.text)) return text;
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      lines.splice(afterFirst(t, ['log', 'sub', 'links', 'desc']), 0, logLineText(entry));
    });
  },

  // 0.7 R2 (detalhe do cartão) -------------------------------------------------------------------
  // Subtarefa nova: depois da última subtarefa (com os comentários dela); sem nenhuma, depois do 🔗/descrição.
  addSubtask(text, ref, title) {
    const name = oneLine(title);
    if (!name) return text;
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const last = t.subtasks[t.subtasks.length - 1];
      lines.splice(last ? last.end + 1 : afterFirst(t, ['links', 'desc']), 0, `\t- [ ] ${name}`);
    });
  },
  // Troca só o título da subtarefa (sinais e comentários ficam).
  renameSubtask(text, ref, subIndex, title) {
    const name = oneLine(title);
    if (!name) return text;
    return withLines(text, (lines) => {
      const s = findSub(lines, ref, subIndex);
      if (s.title !== name) lines[s.line] = editTaskLine(lines[s.line], { title: name });
    });
  },
  // Prazo da subtarefa (📅 na linha dela, como no cartão). null tira.
  setSubtaskDue(text, ref, subIndex, due) {
    return withLines(text, (lines) => {
      const s = findSub(lines, ref, subIndex);
      lines[s.line] = editTaskLine(lines[s.line], { due: due || null });
    });
  },
  // Tira a subtarefa junto com os comentários dela.
  removeSubtask(text, ref, subIndex) {
    return withLines(text, (lines) => {
      const s = findSub(lines, ref, subIndex);
      lines.splice(s.line, s.end - s.line + 1);
    });
  },
  // Comentários da subtarefa (editar/apagar): troca as linhas de comentário; sub-subtarefas (2 TABs com checkbox) ficam.
  setSubtaskComments(text, ref, subIndex, comments) {
    const want = (comments || []).flatMap((c) => String(c || '').split(/\r?\n/)).map(oneLine).filter(Boolean);
    return withLines(text, (lines) => {
      const s = findSub(lines, ref, subIndex);
      const kids = lines.slice(s.line + 1, s.end + 1);
      const keep = kids.filter((l) => TASK_RE.test(depthOf(l).rest));
      const cur = kids.filter((l) => !TASK_RE.test(depthOf(l).rest)).map((l) => depthOf(l).rest.trim());
      if (cur.length === want.length && cur.every((c, i) => c === want[i])) return;
      lines.splice(s.line + 1, kids.length, ...want.map((c) => `\t\t${c}`), ...keep);
    });
  },
  // Descrição (1ª observação): troca a linha no lugar; sem descrição, entra logo depois do título; vazia = sai.
  setDescription(text, ref, desc) {
    const want = oneLine(desc);
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const it = firstItem(t, 'desc');
      if (it) {
        if (oneLine(t.notes[0]) === want) return;
        if (want) lines.splice(it.from, it.to - it.from + 1, `\t${want}`);
        else lines.splice(it.from, it.to - it.from + 1);
        return;
      }
      if (want) lines.splice(t.start + 1, 0, `\t${want}`);
    });
  },
  // Outras observações (bloco "Notas"): troca as linhas de observação (menos a descrição) no lugar da 1ª;
  // sem nenhuma, entram no fim do cartão. Sem descrição, a 1ª linha das notas passa a ser lida como descrição (M21).
  setNotes(text, ref, notes) {
    const want = (notes || []).flatMap((n) => String(n || '').split(/\r?\n/)).map((n) => n.replace(/\s+$/, '').replace(/^\s+/, '')).filter(Boolean);
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const its = t.items.filter((x) => x.kind === 'note');
      const cur = its.flatMap((x) => lines.slice(x.from, x.to + 1)).map((l) => l.replace(/^\s+/, '').replace(/\s+$/, ''));
      if (cur.length === want.length && cur.every((c, i) => c === want[i])) return;
      const at = its.length ? its[0].from : t.end + 1;
      for (const x of [...its].reverse()) lines.splice(x.from, x.to - x.from + 1);
      lines.splice(at, 0, ...want.map((n) => `\t${n}`));
    });
  },

  // 0.7 R3 (quadros) ----------------------------------------------------------------------------
  // Mover para outro quadro = inserir o bloco inteiro (linhas cruas, sem mexer em nada) no arquivo de destino e
  // depois tirar do de origem. Coluna que falta no destino é criada como em ensureSection.
  insertLines(text, column = 'para-fazer', index = 0, block = []) {
    if (!block.length) return text;
    return withLines(text, (lines) => insertBlock(lines, column, index, [...block]));
  },

  // 📌 (pílula): vários podem estar marcados (M67; a pílula mostra os 2 de prazo mais próximo). subIndex null = o cartão.
  setPin(text, ref, subIndex, on) {
    return withLines(text, (lines) => {
      const t = findTask(lines, ref);
      const target = subIndex == null ? t.start : (t.subtasks[subIndex] || {}).line;
      if (target == null) throw new Error('Essa subtarefa mudou no arquivo. A lista foi atualizada; tente de novo.');
      lines[target] = editTaskLine(lines[target], { pin: !!on });
    });
  },
};

function clearPinLines(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (LINE_HEAD_RE.test(lines[i]) && TOKEN.pin.re.test(lines[i])) lines[i] = editTaskLine(lines[i], { pin: false });
  }
}
// Tira todos os 📌 do arquivo (para "só um 📌 em todos os quadros").
export const clearPins = (text) => withLines(text, clearPinLines);

// 0.7 R3: linhas cruas do cartão (título + filhos), para mover para outro quadro sem reescrever nada.
export function taskBlockLines(text, ref) {
  const { lines } = splitLines(text || '');
  const t = findTask(lines, ref);
  return { lines: lines.slice(t.start, t.end + 1), column: t.column };
}

// Nome do arquivo do quadro: sem acento (regra do cofre), sem caracteres proibidos no Windows/Obsidian.
export function boardFileName(nome) {
  const base = String(nome || '').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[·•]/g, '-').replace(/\s*:\s*/g, ' - ')
    .replace(/[\\/*?"<>|#^[\]{}]/g, '').replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ').replace(/(\s*-\s*){2,}/g, ' - ').trim().replace(/^[-. ]+|[-. ]+$/g, '').slice(0, 80);
  return `${base || 'Quadro'}.md`;
}

// Modelo do quadro novo (spec 0.7.0, "Quadros"). meta = { nome, categoria, projeto, numeracao }.
const yamlStr = (s) => (/^[\w\sÀ-ÿ·().,'-]+$/u.test(s) && !/^\s|\s$/.test(s) ? s : JSON.stringify(s));
export function boardTemplate({ nome, categoria, projeto, numeracao }, todayIso) {
  const n = oneLine(nome) || 'Quadro';
  const cat = categoria === 'timenow' ? 'timenow' : 'pessoal';
  const num = ['numero', 'letra'].includes(numeracao) ? numeracao : 'nenhuma';
  const proj = cleanLink(projeto || '').split('#')[0].split('|')[0].replace(/["\r\n\[\]]/g, '').trim();
  return [
    '---',
    'tipo: quadro',
    `nome: ${yamlStr(n)}`,
    proj ? `projeto: "[[${proj}]]"` : 'projeto:',
    `categoria: ${cat}`,
    `numeracao: ${num}`,
    'tags: [quadro, kanban]',
    `criado: ${todayIso}`,
    '---',
    '',
    `# ${n}`,
    '',
    'Objetivo e combinados do projeto.',
    '',
    ...COLUMNS.map((c) => `## ${c.title}`),
    '',
  ].join('\n');
}

// Filtro global (M18 + R3): cartão com #timenow/#estagio/#trabalho = corporativo; com outra tag = pessoal;
// sem nenhuma tag vale a categoria do quadro (timenow = corporativo). Geral não tem categoria = pessoal (como na 0.6).
const CORP_TAGS = new Set(['timenow', 'estagio', 'trabalho', 'pmo']); // M77: #pmo também é corporativo
export function taskScope(t) {
  const tags = (t && t.tags) || [];
  if (tags.some((x) => CORP_TAGS.has(fold(x)))) return 'corporativo';
  if (tags.length) return 'pessoal';
  const cat = fold((t && t.boardCategory) || '');
  return cat === 'timenow' || cat === 'corporativo' ? 'corporativo' : 'pessoal';
}

// O arquivo é um quadro do Kanban? (frontmatter com tipo: quadro)
export function isBoardText(text) {
  const { lines } = splitLines(text || '');
  if (lines[0] !== '---') return false;
  for (let i = 1; i < lines.length && lines[i] !== '---' && lines[i] !== '...'; i++) {
    const m = /^tipo:\s*(.*)$/.exec(lines[i]);
    if (m) return fold(unquote(m[1])) === 'quadro';
  }
  return false;
}

// M21: título curto + descrição ---------------------------------------------------------------------
// Tarefas antigas, com [[links]] no título, continuam valendo: o nome sai sem os links e os links viram etiquetas.
const WIKILINK_RE = /\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
const linkLabel = (target, alias) => (alias || target || '').trim();

// Texto -> partes [{ text }, { text, link }] para desenhar os [[links]] sem colchetes.
export function linkParts(text) {
  const out = [];
  const s = String(text || '');
  let last = 0;
  for (const m of s.matchAll(WIKILINK_RE)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: linkLabel(m[1], m[2]), link: (m[1] || '').trim() });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}
export const plainText = (text) => linkParts(text).map((p) => p.text).join('').replace(/\s+/g, ' ').trim();

// Separa o título em nome + [[links]] do fim (formato antigo: "Fazer X [[Nota]] [[Outra]]").
// Link no meio da frase ("Falar com [[Maju]] sobre X") fica no nome como texto, para a frase não quebrar.
const TRAILING_LINKS_RE = /(?:\s*\[\[[^\]]*\]\])+\s*$/;
function splitTitle(t) {
  const title = String((t && t.title) || '');
  const m = TRAILING_LINKS_RE.exec(title);
  const head = m ? title.slice(0, m.index) : title;
  const tail = m ? m[0] : '';
  return { head, tail };
}
// Nome da tarefa sem os [[links]] (pílula, Hoje, cartão). Se o título for só um link, usa o texto do link.
export function taskName(t) {
  const { head, tail } = splitTitle(t);
  return plainText(head) || plainText(tail);
}
// [[links]] do fim do título (formato antigo), que viram etiquetas no cartão: [{ text, link }].
export function taskTitleLinks(t) {
  const { head, tail } = splitTitle(t);
  if (!plainText(head)) return []; // título só com link: o nome já é o texto do link
  return linkParts(tail).filter((p) => p.link !== undefined && p.text);
}
// Descrição = 1ª observação da tarefa ('' se não houver).
export function taskDescription(t) {
  return (t && t.notes && t.notes.length ? String(t.notes[0]).trim() : '');
}

// 0.7 R2: quadro, numeração, seções de nota e referências ---------------------------------------------
const unquote = (v) => { const s = String(v || '').trim(); return /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s; };
// Frontmatter do quadro (Tarefas.md ou wiki/Kanban/<Nome>.md): { nome, projeto, categoria, numeracao }.
// Geral sem a chave "numeracao" = nenhuma (spec).
export function boardMeta(text) {
  const { lines } = splitLines(text || '');
  const meta = { nome: null, projeto: null, categoria: null, numeracao: 'nenhuma' };
  if (lines[0] !== '---') return meta;
  for (let i = 1; i < lines.length && lines[i] !== '---' && lines[i] !== '...'; i++) {
    const m = /^(nome|projeto|categoria|numeracao):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const v = unquote(m[2]);
    if (m[1] === 'numeracao') meta.numeracao = ['numero', 'letra'].includes(fold(v)) ? fold(v) : 'nenhuma';
    else if (m[1] === 'projeto') meta.projeto = (/\[\[([^\]]+)\]\]/.exec(v) || [null, v || null])[1];
    else meta[m[1]] = v || null;
  }
  return meta;
}

// M43: editar o quadro. Troca só as linhas nome/projeto/categoria/numeracao do frontmatter (a que faltar entra antes
// do fecho) e o "# Título" se ele era o nome antigo. Cartões, colunas e o resto do arquivo ficam intactos.
export function setBoardMeta(text, { nome, categoria, projeto, numeracao }) {
  const { lines, eol } = splitLines(text || '');
  if (lines[0] !== '---') throw new Error('Esse arquivo não tem o cabeçalho de quadro.');
  const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
  if (close < 0) throw new Error('Cabeçalho do quadro sem fim (---).');
  const old = boardMeta(text);
  const n = oneLine(nome) || old.nome || 'Quadro';
  const proj = cleanLink(projeto || '').split('#')[0].split('|')[0].replace(/["\r\n\[\]]/g, '').trim();
  const want = {
    nome: `nome: ${yamlStr(n)}`,
    projeto: proj ? `projeto: "[[${proj}]]"` : 'projeto:',
    categoria: `categoria: ${categoria === 'timenow' ? 'timenow' : 'pessoal'}`,
    numeracao: `numeracao: ${['numero', 'letra'].includes(numeracao) ? numeracao : 'nenhuma'}`,
  };
  let end = close;
  for (const key of Object.keys(want)) {
    const at = lines.slice(1, end).findIndex((l) => new RegExp(`^${key}:`).test(l));
    if (at >= 0) lines[at + 1] = want[key];
    else { lines.splice(end, 0, want[key]); end++; }
  }
  if (old.nome && n !== old.nome) {
    const h1 = lines.findIndex((l, i) => i > end && l === `# ${old.nome}`);
    if (h1 >= 0) lines[h1] = `# ${n}`;
  }
  return lines.join(eol) + (text.endsWith('\n') ? eol : '');
}

// Rótulo da subtarefa pela numeração do quadro: numero → "1.", letra → "a)", nenhuma → ''. Não grava nada.
export function numberLabel(i, mode) {
  if (mode === 'numero') return `${i + 1}.`;
  if (mode === 'letra') {
    let n = i;
    let s = '';
    do { s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
    return `${s})`;
  }
  return '';
}

// Títulos ## e ### de uma nota (fora do frontmatter e de blocos de código), para o seletor de vínculos.
export function noteHeadings(text) {
  const { lines } = splitLines(text || '');
  const out = [];
  let i = 0;
  if (lines[0] === '---') { const c = lines.findIndex((l, k) => k > 0 && (l === '---' || l === '...')); if (c > 0) i = c + 1; }
  let fence = null;
  for (; i < lines.length; i++) {
    const f = /^\s*(```|~~~)/.exec(lines[i]);
    if (f) { fence = fence === f[1] ? null : fence || f[1]; continue; }
    if (fence) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (m) out.push({ level: m[1].length, text: m[2] });
  }
  return out;
}
// Texto do título como vai no link [[Nota#Seção]] (sem os caracteres que o Obsidian não aceita no link).
export const headingRef = (h) => String(h || '').replace(/[[\]|#^]/g, ' ').replace(/\s+/g, ' ').trim();
// "Nota#Seção" -> { note, section }
export function splitLink(link) {
  const s = cleanLink(link);
  const k = s.indexOf('#');
  const base = (k < 0 ? s : s.slice(0, k)).split('|')[0].trim();
  return { note: base, section: k < 0 ? null : s.slice(k + 1).split('|')[0].trim() || null };
}

// Referências do cartão (canto do detalhe): todos os [[links]] do título, descrição, observações e 🔗,
// mais o projeto do quadro. Sem repetição; [{ link, note, section, from }].
export function cardReferences(t, project = null) {
  const out = [];
  const seen = new Set();
  const add = (raw, from) => {
    const link = cleanLink(raw).split('|')[0].trim();
    if (!link || seen.has(link.toLowerCase())) return;
    seen.add(link.toLowerCase());
    out.push({ link, ...splitLink(link), from });
  };
  if (project) add(project, 'quadro');
  for (const l of (t && t.links) || []) add(l, 'vínculo');
  for (const m of String((t && t.title) || '').matchAll(/\[\[([^\]]+)\]\]/g)) add(m[1], 'título');
  for (const n of (t && t.notes) || []) for (const m of String(n).matchAll(/\[\[([^\]]+)\]\]/g)) add(m[1], 'observação');
  return out;
}

// M69 · "Integrar a outro cartão" (spec 0.7.0: o cartão vira subtarefa do escolhido; as observações viram comentários) -----
// Nada se perde: subtarefas do cartão integrado entram depois das do destino (linhas cruas), vínculos entram na linha 🔗
// sem repetir, registros 💬 vão para a linha do tempo do destino e a linha original fica num comentário.

// Foto do cartão (linhas cruas), para achar o MESMO cartão depois, mesmo com outros de título igual no arquivo.
// twins = quantos cartões tinham a mesma linha de título (com gêmeos, só o bloco igual identifica).
export function cardSnapshot(text, ref) {
  const { lines } = splitLines(text || '');
  return snapshotOf(lines, findTask(lines, ref));
}
const snapshotOf = (lines, t) => ({
  raw: t.ref.raw, ordinal: t.ref.ordinal, block: lines.slice(t.start, t.end + 1),
  twins: parseTasks(lines.join('\n')).tasks.filter((x) => x.ref.raw === t.ref.raw).length,
});

const CHANGED = 'Esse cartão mudou no arquivo. A lista foi atualizada; tente de novo.';
// Acha o cartão da foto no arquivo atual, sem chute: linha igual; entre iguais, o bloco igual; na dúvida, erro.
// exact = o bloco inteiro tem de estar como na foto.
function locateCard(lines, snap, exact = false) {
  const cands = parseTasks(lines.join('\n')).tasks.filter((t) => t.ref.raw === snap.raw);
  const want = snap.block.join('\n');
  const equal = cands.filter((t) => lines.slice(t.start, t.end + 1).join('\n') === want);
  const hit = equal.find((t) => t.ref.ordinal === snap.ordinal) || (equal.length === 1 ? equal[0] : null)
    || (!exact && !equal.length && snap.twins === 1 && cands.length === 1 ? cands[0] : null);
  if (!hit) throw new Error(CHANGED);
  return hit;
}

// A foto atualizada do mesmo cartão (o arquivo pode ter mudado por fora depois da prévia).
export function refreshSnapshot(text, snap) {
  const { lines } = splitLines(text || '');
  return snapshotOf(lines, locateCard(lines, snap));
}

const linkId = (l) => fold(cleanLink(l).split('|')[0]);
const deeper = (line) => !!line && !!line.trim() && depthOf(line).depth >= 2;

// O que vai do cartão de origem para o destino (linhas já no recuo de lá).
function carried(lines, t, todayIso, board) {
  const moved = titleLinksOut(t.title, t.title);
  const comments = [];
  const logs = [];
  let inLog = false;
  for (const it of t.items) {
    const chunk = lines.slice(it.from, it.to + 1);
    if (it.kind === 'sub') { inLog = false; continue; }
    if (it.kind === 'log') { logs.push(...chunk); inLog = true; continue; }
    if (it.kind === 'links') {
      inLog = false;
      // texto solto na linha 🔗 (fora dos [[...]]) não pode sumir
      const rest = depthOf(chunk[0]).rest.replace(/^🔗️?/u, '').replace(/\[\[[^\]]+\]\]/g, '').replace(/[\s·,;]/g, '');
      if (rest) comments.push(...chunk.map((l) => `\t${l}`));
      continue;
    }
    if (inLog && deeper(chunk[0])) { logs.push(...chunk); continue; }
    inLog = false;
    comments.push(...chunk.map((l) => `\t${l}`));
  }
  const status = t.status;
  const when = status === 'done' && t.doneDate ? ` ✅ ${t.doneDate}` : status === 'cancelled' && t.cancelDate ? ` ❌ ${t.cancelDate}` : '';
  const head = `\t- [${STATUS_BOX[status]}] ${moved.title || taskName(t)}${t.due ? ` 📅 ${t.due}` : ''}${t.pin ? ' 📌' : ''}${when}`;
  const column = (COLUMNS.find((c) => c.id === t.column) || { title: t.column }).title;
  const origin = [
    `\t\tIntegrado em ${String(todayIso).split('-').reverse().join('/')}: era um cartão de ${oneLine(board) || 'Geral'}, coluna ${column}.`,
    `\t\tLinha original: ${lines[t.start].replace(/^- \[[ xX-]\] ?/, '').trim()}`,
  ];
  const links = [];
  const seen = new Set();
  for (const l of [...t.links, ...moved.links]) if (!seen.has(linkId(l))) { seen.add(linkId(l)); links.push(cleanLink(l)); }
  return { main: [head, ...origin, ...comments], subs: t.subtasks.flatMap((s) => s.raw), logs, links, nSubs: t.subtasks.length, nComments: comments.length };
}

// Números da prévia (nada é gravado).
export function integrationSummary(srcText, srcSnap, dstText, dstSnap, { todayIso, board } = {}) {
  const src = splitLines(srcText).lines;
  const dst = splitLines(dstText).lines;
  const s = locateCard(src, srcSnap);
  const t = locateCard(dst, dstSnap);
  const c = carried(src, s, todayIso, board);
  const have = new Set([...t.links, ...titleLinksOut(t.title, t.title).links].map(linkId));
  return {
    title: c.main[0].replace(/^\t- \[.\] /, ''), subtasks: c.nSubs, comments: c.nComments, logs: s.logs.length,
    links: c.links.filter((l) => !have.has(linkId(l))).length, repeated: c.links.filter((l) => have.has(linkId(l))).length,
  };
}

// Escreve no texto do destino o cartão de origem como subtarefa. Não tira nada da origem (quem chama tira depois).
export function absorbCard(dstText, dstSnap, srcText, srcSnap, { todayIso, board } = {}) {
  const src = splitLines(srcText).lines;
  const s = locateCard(src, srcSnap);
  const c = carried(src, s, todayIso, board);
  return withLines(dstText, (lines) => {
    const first = locateCard(lines, dstSnap);
    if (first.done) throw new Error('O cartão de destino já está em Feito. Reabra antes de integrar.');
    if (srcText === dstText && first.start === s.start) throw new Error('Escolha outro cartão: este é o próprio.');
    const start = first.start;
    const again = () => parseTasks(lines.join('\n')).tasks.find((x) => x.start === start) || target();
    const after = (at) => { let i = at; while (i < lines.length && deeper(lines[i])) i++; return i; };
    // vínculos: só os que o destino ainda não tem; entram no fim da linha 🔗 que já existe (o que está lá fica igual)
    const have = new Set([...first.links, ...titleLinksOut(first.title, first.title).links].map(linkId));
    const add = c.links.filter((l) => !have.has(linkId(l)));
    if (add.length) {
      const text = add.map((l) => `[[${l}]]`).join(' · ');
      if (first.linksLine !== null) lines[first.linksLine] = `${lines[first.linksLine].replace(/\s+$/, '')}${first.links.length ? ' · ' : ' '}${text}`;
      else lines.splice(after(afterFirst(first, ['desc'])), 0, `\t🔗 ${text}`);
    }
    let t = again();
    const last = t.subtasks[t.subtasks.length - 1];
    lines.splice(last ? last.end + 1 : after(afterFirst(t, ['links', 'desc'])), 0, ...c.main, ...c.subs);
    if (c.logs.length) {
      t = again();
      lines.splice(after(afterFirst(t, ['log', 'sub', 'links', 'desc'])), 0, ...c.logs);
    }
  });
}

// Tira o cartão integrado da origem: só se ele estiver exatamente como foi copiado.
export const removeCard = (text, snap) => withLines(text, (lines) => removeBlock(lines, locateCard(lines, snap, true)));
