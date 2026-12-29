// Agenda e tarefas no cofre (pasta wiki/). Funções puras de formato + um store compartilhado.
//
// Tarefas: wiki/Tarefas.md, colunas = títulos "##", uma tarefa por linha:
//   - [ ] Título 📅 2026-11-20 ⏫ ⭐ 2026-11-15 #categoria
//   subtarefas e observações nas linhas logo abaixo, com um tab a mais.
// Agenda: uma nota por evento em wiki/Agenda/ com frontmatter (tipo: evento, titulo, data, ...).
//
// Toda mudança altera só as linhas do item; o resto do arquivo fica como estava.
import { toISO, fromISO, addDays, parseTime, WEEKDAYS_SHORT, MONTHS_SHORT, today } from './dates.js';
import { occurrences } from './recorrencia.js';
import {
  COLUMNS, CATEGORIES, categoryLabel, LOG_TYPES, TASKS_TEMPLATE, fold, splitLines, joinLines,
  parseTaskText, taskLine, editTaskLine, setStatusOnLine, setDoneOnLine, taskBlock, parseTasks, tasksOps,
  openSubtasks, TravaError, linkParts, plainText, taskName, taskTitleLinks, taskDescription,
  boardMeta, numberLabel, noteHeadings, headingRef, splitLink, cardReferences,
  taskBlockLines, boardFileName, boardTemplate, isBoardText, taskScope, setBoardMeta,
  cardSnapshot, refreshSnapshot, integrationSummary, absorbCard, removeCard,
} from './tarefas-formato.js';
import { desfazerTexto } from './desfazer.js';
import { mesclarCampos } from './mesclar.js'; // M103
import { taskVisible, eventVisible, taskPdca, eventPdca, boardIncludeTags, taskPmoMark } from './conta.js'; // M76 + M77
import { moveAlertKey } from './alertas.js'; // M91
import { moveEventText, isExternal } from './grade.js'; // M44 (grade.js usa parseFrontmatter daqui: só em tempo de chamada)

export {
  COLUMNS, CATEGORIES, categoryLabel, LOG_TYPES, TASKS_TEMPLATE,
  parseTaskText, taskLine, editTaskLine, setStatusOnLine, setDoneOnLine, taskBlock, parseTasks, tasksOps,
  openSubtasks, TravaError, linkParts, plainText, taskName, taskTitleLinks, taskDescription,
  boardMeta, numberLabel, noteHeadings, headingRef, splitLink, cardReferences,
  boardFileName, boardTemplate, isBoardText, taskScope,
};

export const DIR = 'wiki';
export const AGENDA_DIR = 'wiki/Agenda';
export const TASKS_FILE = 'wiki/Tarefas.md'; // quadro Geral
export const KANBAN_DIR = 'wiki/Kanban'; // 0.7 R3: demais quadros (frontmatter tipo: quadro)


// EVENTOS ===================================================================================
const FM_KEYS = ['tipo', 'titulo', 'data', 'inicio', 'fim', 'dia_todo', 'repete', 'ate', 'pular_feriados', 'categoria', 'local', 'calendario'];
const TRUE = new Set(['true', 'sim', 'yes', 'verdadeiro']);
const FALSE = new Set(['false', 'nao', 'não', 'no', 'falso']);

function parseScalar(raw) {
  let v = raw.trim();
  if (v === '' || v === '~' || v === 'null') return null;
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2)) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  v = v.replace(/\s+#.*$/, '');
  const low = v.toLowerCase();
  if (TRUE.has(low)) return true;
  if (FALSE.has(low)) return false;
  return v;
}

export function parseFrontmatter(text) {
  const { lines } = splitLines(text || '');
  if (lines[0] !== '---') return null;
  const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
  if (close < 0) return null;
  const data = {};
  const keyLine = {};
  for (let i = 1; i < close; i++) {
    const m = /^([A-Za-z_][\w-]*):(.*)$/.exec(lines[i]);
    if (!m) continue;
    data[m[1]] = parseScalar(m[2]);
    keyLine[m[1]] = i;
  }
  return { data, keyLine, close, body: lines.slice(close + 1).join('\n').trim() };
}

const pad2 = (n) => String(n).padStart(2, '0');
function normTime(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return `${pad2(Math.floor(v / 60))}:${pad2(v % 60)}`; // YAML 1.1 sexagesimal (15:00 -> 900)
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v).trim());
  return m ? `${pad2(Number(m[1]))}:${m[2]}` : null;
}

export function parseEvent(path, text) {
  const fm = parseFrontmatter(text);
  if (!fm || String(fm.data.tipo || '').toLowerCase() !== 'evento') return null;
  const d = fm.data;
  const data = d.data ? String(d.data).slice(0, 10) : null;
  if (!data || !fromISO(data)) return null;
  const inicio = normTime(d.inicio);
  const repete = typeof d.repete === 'string' ? fold(d.repete).replace(/\s+/g, '_') : 'nao';
  return {
    path,
    titulo: d.titulo ? String(d.titulo) : path.split('/').pop().replace(/\.md$/i, ''),
    data,
    inicio,
    fim: normTime(d.fim),
    dia_todo: d.dia_todo === true || !inicio,
    repete: repete === 'nao' || !repete ? 'nao' : repete,
    ate: d.ate ? String(d.ate).slice(0, 10) : null,
    pular_feriados: d.pular_feriados === true,
    categoria: d.categoria ? fold(String(d.categoria)) : null,
    local: d.local ? String(d.local) : null,
    // M7: pessoal ou corporativo; M18: "ambos". Sem a chave, deduz pela categoria (estágio/timenow/trabalho = corporativo),
    // a mesma regra que o editor usa para sugerir; assim as notas antigas não precisam ser migradas.
    calendario: ({ corporativo: 'corporativo', ambos: 'ambos', ambas: 'ambos', pessoal: 'pessoal' })[fold(String(d.calendario || ''))]
      || (['estagio', 'timenow', 'trabalho'].includes(fold(String(d.categoria || ''))) ? 'corporativo' : 'pessoal'),
    calendarioSet: d.calendario != null && d.calendario !== '',
    // M25: "não vou" por ocorrência (nao_vou: [AAAA-MM-DD, …]); o compromisso continua visível, riscado.
    naoVou: new Set(dateListOf(text, 'nao_vou').dates),
    // M34: "fui" por ocorrência (fui: [AAAA-MM-DD, …]). Exclusivo com nao_vou (se as duas listas tiverem a data, vale o "não fui").
    fui: new Set(dateListOf(text, 'fui').dates),
    // M50 (0.16): "a confirmar" por ocorrência (a_confirmar: [AAAA-MM-DD, …]): ainda não sei se vou. Sai ao marcar Fui/Não fui.
    aConfirmar: new Set(dateListOf(text, 'a_confirmar').dates),
    // M44: compromisso de outra agenda (origem: outlook…) ou marcado somente_leitura: true fica só leitura na grade.
    origem: d.origem ? fold(String(d.origem)).trim() : (d.outlook_id ? 'outlook' : null),
    somenteLeitura: d.somente_leitura === true,
    obs: fm.body,
  };
}

// Lista de datas de uma chave do frontmatter. Aceita o formato em linha (`chave: [AAAA-MM-DD, …]`) e o formato em
// bloco que o painel de propriedades do Obsidian grava (`chave:` + linhas `  - AAAA-MM-DD`).
// Devolve { dates, line (índice da chave ou -1), count (linhas ocupadas: a chave + as linhas "- " do bloco) }.
export function dateListOf(text, key) {
  const fm = parseFrontmatter(text || '');
  if (!fm || fm.keyLine[key] === undefined) return { dates: [], line: -1, count: 0 };
  const { lines } = splitLines(text);
  const i = fm.keyLine[key];
  let count = 1;
  while (i + count < fm.close && /^\s+-\s/.test(lines[i + count])) count++;
  const dates = lines.slice(i, i + count).join(' ').match(/\d{4}-\d{2}-\d{2}/g) || [];
  return { dates, line: i, count };
}

// Liga/desliga uma data numa lista de datas do frontmatter, mexendo só nas linhas dessa chave (a chave e, se veio do
// Obsidian em bloco, as linhas "- " logo abaixo; a lista volta gravada em linha: `chave: [AAAA-MM-DD, …]`).
// Lista vazia = a chave sai. Sem a chave, ela entra antes do "---" final.
function setDateListText(text, key, date, on) {
  const fm = parseFrontmatter(text);
  if (!fm) return text;
  const cur = dateListOf(text, key);
  const set = new Set(cur.dates);
  if (on === set.has(date)) return text; // nada a mudar: arquivo intacto
  if (on) set.add(date); else set.delete(date);
  const doc = splitLines(text);
  const { lines } = doc;
  const line = `${key}: [${[...set].sort().join(', ')}]`;
  if (cur.line >= 0) lines.splice(cur.line, cur.count, ...(set.size ? [line] : []));
  else lines.splice(fm.close, 0, line);
  return joinLines(doc);
}

// M34: presença numa ocorrência. state = 'fui' | 'nao' (não fui / não vou) | 'confirmar' (M50: a confirmar) | null.
// Os estados são exclusivos: marcar um tira a data dos outros. Só as linhas fui/nao_vou/a_confirmar mudam.
export const PRESENCE_LISTS = ['fui', 'nao_vou', 'a_confirmar'];
export function setPresencaText(text, date, state) {
  let out = setDateListText(text, 'fui', date, state === 'fui');
  out = setDateListText(out, 'nao_vou', date, state === 'nao');
  out = setDateListText(out, 'a_confirmar', date, state === 'confirmar');
  return out;
}

// M50: editor de um compromisso ÚNICO (não repete): "A confirmar" ligado = a_confirmar: [data] (só a data atual, mesmo
// que a data tenha mudado no editor) e tira essa data de fui/nao_vou; desligado = a chave sai. Nada muda se já está igual.
export function setTentativeSingleText(text, date, on) {
  const cur = dateListOf(text, 'a_confirmar');
  const same = on ? cur.dates.length === 1 && cur.dates[0] === date : cur.line < 0;
  if (same) return text;
  let out = text;
  if (cur.line >= 0) {
    const doc = splitLines(out);
    doc.lines.splice(cur.line, cur.count);
    out = joinLines(doc);
  }
  return on ? setPresencaText(out, date, 'confirmar') : out;
}

// M25: liga/desliga o "não vou" de uma data. M34: ligar tira o "fui" da mesma data (exclusivos).
export function setNaoVouText(text, date, on) {
  return on ? setPresencaText(text, date, 'nao') : setDateListText(text, 'nao_vou', date, false);
}

// M34: "Fui" só a partir do horário de início (dia todo: a partir do dia). Compromisso futuro não oferece "Fui".
export function canMarkWent(o, todayIso, nowMin) {
  if (o.date < todayIso) return true;
  if (o.date > todayIso) return false;
  return o.allDay || o.start == null || o.start <= nowMin;
}

const q = (s) => JSON.stringify(String(s));
function fmValue(key, ev) {
  const v = ev[key];
  switch (key) {
    case 'tipo': return 'evento';
    case 'titulo': return q(v || 'Sem título');
    case 'inicio': case 'fim': return !ev.dia_todo && v ? q(v) : '';
    case 'dia_todo': case 'pular_feriados': return v ? 'true' : 'false';
    case 'repete': return v || 'nao';
    case 'local': return v ? q(v) : '';
    case 'calendario': return v === 'corporativo' || v === 'ambos' ? v : 'pessoal';
    default: return v ? String(v) : '';
  }
}
const fmLine = (key, ev) => { const v = fmValue(key, ev); return v === '' ? `${key}:` : `${key}: ${v}`; };

// M6: função pura. occs = [{ date, start, end, allDay, ev }] -> [{ date, a, b }] (fim = início NÃO conflita).
export function findConflicts(occs) {
  const byDay = new Map();
  for (const x of occs) {
    if (x.allDay || x.start == null || x.skip) continue; // M25: "não vou" não conflita
    if (!byDay.has(x.date)) byDay.set(x.date, []);
    byDay.get(x.date).push(x);
  }
  const out = [];
  for (const [date, list] of [...byDay].sort(([p], [q]) => (p < q ? -1 : 1))) {
    list.sort((p, q) => p.start - q.start || p.end - q.end);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[j].start < list[i].end; j++) out.push({ date, a: list[i], b: list[j] });
    }
  }
  return out;
}

export const safeTag = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[^a-z0-9_/-]+/g, '-');

export function eventNote(ev) {
  // M10: nota nova já nasce com cara de nota do cofre (tags + criado). Na edição, updateEventText não mexe nelas.
  const tags = ['agenda', ...(ev.categoria ? [safeTag(ev.categoria)] : [])];
  const lines = ['---', ...FM_KEYS.map((k) => fmLine(k, ev)), `tags: [${tags.join(', ')}]`, `criado: ${toISO(today())}`, '---', ''];
  // M50: compromisso novo já marcado "a confirmar" (só a data dele; numa série, as outras datas ficam sem marcação).
  if (ev.aConfirmar === true && ev.data) lines.splice(lines.length - 2, 0, `a_confirmar: [${String(ev.data).slice(0, 10)}]`);
  if (ev.obs && ev.obs.trim()) lines.push(ev.obs.trim(), '');
  return lines.join('\n');
}

// Atualiza só as chaves que mudaram (e o corpo, se a observação mudou).
export function updateEventText(text, ev) {
  const fm = parseFrontmatter(text);
  if (!fm) return eventNote(ev);
  const doc = splitLines(text);
  const { lines } = doc;
  const current = parseEvent('', text) || {};
  let insertAt = fm.close;
  for (const key of FM_KEYS) {
    if (key === 'tipo') continue;
    const want = fmLine(key, ev);
    if (fm.keyLine[key] !== undefined) {
      if (fmLine(key, current) !== want) lines[fm.keyLine[key]] = want; // só a chave que mudou de valor
    } else {
      lines.splice(insertAt, 0, want); // chave que faltava entra antes do "---" final
      insertAt++;
    }
  }
  const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
  const oldBody = lines.slice(close + 1).join('\n').trim();
  const newBody = (ev.obs || '').trim();
  if (oldBody !== newBody) {
    lines.splice(close + 1, lines.length - close - 1, '', ...(newBody ? newBody.split('\n') : []));
    doc.trailing = true;
  }
  return joinLines(doc);
}

// M103 (D6): o que gravar quando a nota do evento pode ter mudado com o editor aberto (ver mesclar.js). abriu e atual = parseEvent;
// inicial e form = o que o editor coleta (aConfirmar é sim/não da data do evento). Devolve { dados, conflitos }.
export function mesclarEvento(abriu, inicial, form, atual) {
  const comoForm = (e) => ({ ...e, aConfirmar: !!(e.aConfirmar && e.aConfirmar.has(e.data)) });
  return mesclarCampos({ abriu: comoForm(abriu), inicial, form, atual: comoForm(atual) },
    ['titulo', 'data', ['inicio', 'fim', 'dia_todo'], ['repete', 'ate', 'pular_feriados'], 'categoria', 'local', 'calendario', 'aConfirmar', 'obs']);
}

// Nome do arquivo: "AAAA-MM-DD Título.md" (único) ou "Título (dia).md" (repete).
// M53 (0.16): sem acento (regra do cofre: nome de arquivo sem acento, título com acento) e sem "()" vazio, que sobrava
// quando o título tinha só um caractere proibido entre parênteses (ex.: "Consulta (?)" virava "Consulta ().md").
export function safeName(s) {
  return String(s || 'Sem título')
    .normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[\\/*?"<>|#^[\]]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 120) || 'Sem título';
}

// M53: nome no padrão de ANTES da 0.16 (com acento). Serve para reconhecer arquivos antigos como "do padrão" ao mover:
// assim eles continuam sendo renomeados (e já passam para o nome sem acento).
export function legacyEventFileName(ev) {
  const t = String(ev.titulo || 'Sem título').replace(/\s*:\s*/g, ' - ').replace(/[\\/*?"<>|#^[\]]/g, '').replace(/\s+/g, ' ')
    .trim().replace(/[. ]+$/, '').slice(0, 120) || 'Sem título';
  if (!ev.repete || ev.repete === 'nao') return `${ev.data} ${t}.md`;
  return null; // série: o nome antigo dependia de "dias úteis"/"sáb"; não renomeia
}
const isPatternName = (name, ev) => name === eventFileName(ev) || name === legacyEventFileName(ev);

export function eventFileName(ev) {
  const t = safeName(ev.titulo);
  if (!ev.repete || ev.repete === 'nao') return `${ev.data} ${t}.md`;
  const d = fromISO(ev.data);
  const tag = {
    diario: 'todo dia',
    dias_uteis: 'dias úteis',
    semanal: WEEKDAYS_SHORT[d.getDay()],
    mensal: `dia ${d.getDate()}`,
    anual: `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`,
  }[ev.repete] || ev.repete;
  return `${t} (${safeName(tag)}).md`; // M53: "dias úteis", "sáb" também sem acento
}

// Rotina = o que se repete toda semana (semanal, dias úteis, todo dia). Fica na visão Rotina da Agenda (e na Semana com ↻ Rotina), fora do Mês.
// Mensal e anual continuam no calendário: são datas especiais, não rotina.
export const ROUTINE = new Set(['semanal', 'dias_uteis', 'diario']);
export const isRoutine = (ev) => ROUTINE.has(ev.repete);

// Dias da semana (0 = domingo) em que a rotina acontece.
export function routineWeekdays(ev) {
  if (ev.repete === 'diario') return [0, 1, 2, 3, 4, 5, 6];
  if (ev.repete === 'dias_uteis') return [1, 2, 3, 4, 5];
  if (ev.repete === 'semanal') { const d = fromISO(ev.data); return d ? [d.getDay()] : []; }
  return [];
}

// Ocorrências de todos os eventos num intervalo, ordenadas (dia todo primeiro, depois por hora).
export function occurrencesBetween(events, fromIso, toIso) {
  const out = [];
  for (const ev of events) {
    for (const date of occurrences(ev, fromIso, toIso)) {
      const start = ev.dia_todo ? null : parseTime(ev.inicio);
      let end = ev.dia_todo ? null : parseTime(ev.fim);
      if (start !== null && (end === null || end <= start)) end = Math.min(start + 60, 24 * 60);
      const skip = !!(ev.naoVou && ev.naoVou.has(date));
      // M34: went = "fui" (exclusivo com skip; se o arquivo tiver as duas marcas, vale o skip)
      const went = !skip && !!(ev.fui && ev.fui.has(date));
      // M50: tentative = "a confirmar" (só vale sem Fui/Não fui na mesma data)
      const tentative = !skip && !went && !!(ev.aConfirmar && ev.aConfirmar.has(date));
      out.push({ ev, date, start, end, allDay: ev.dia_todo || start === null, key: `${ev.path}@${date}`, skip, went, tentative });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)
    || (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1)
    || (a.start ?? 0) - (b.start ?? 0)
    || a.ev.titulo.localeCompare(b.ev.titulo, 'pt-BR'));
}

// STORE =====================================================================================
// M18: filtro global Tudo | Pessoal | Corporativo (Agenda, Rotina, Tarefas, Hoje e pílula).
// Compromisso: calendario pessoal | corporativo | ambos ("ambos" passa nos dois). Tarefa: taskScope (tarefas-formato.js):
// corporativa com #timenow, #estagio ou #trabalho; sem tag, vale a categoria do quadro (R3).
// M76 (0.19.0): o escopo vem da CONTA ATIVA (lib/conta.js): pessoal | corporativo | pmo (só o PMO, sem o "Fora do PMO").
// 'tudo' ficou só para usos internos (testes, resumo antigo); a interface não oferece mais.
export const SCOPES = [['tudo', 'Tudo'], ['pessoal', 'Pessoal'], ['corporativo', 'Corporativo'], ['pmo', 'PMO']];
export const eventInScope = (ev, scope, pdca = null) => !ev || eventVisible(scope, ev.calendario, () => eventPdca(ev, pdca));
export const taskInScope = (t, scope, pdca = null) => taskVisible(scope, taskScope(t), () => taskPdca(t, pdca), () => taskPmoMark(t)); // M77
export { ACCOUNT_SCOPE, scopeOfAccount, taskPdca, taskPmoMark, PMO_TAG } from './conta.js';

let store = null;

export function organizer(api) {
  if (!store) store = createStore(api);
  return store;
}

function createStore(api) {
  let events = [];
  // 0.7 R3: quadros. boards[0] = Geral (wiki/Tarefas.md); depois wiki/Kanban/*.md com tipo: quadro, por nome.
  // Cada quadro: { file, nome, categoria, projeto, numeracao, geral, exists, doc: { sections, tasks } }.
  let boards = [];
  let allTasks = [];
  let loading = null;
  let reloadTimer = null;
  const eventCache = new Map(); // path -> { mtime, ev }
  const boardCache = new Map(); // path -> { mtime, board|null } (wiki/Kanban)
  const listeners = new Set();

  let scope = 'pessoal'; // M76: o shell troca pela conta ativa logo ao abrir
  let pdca = new Map(); // M76/M73: nome da nota → movimento do PDCA (índice do Mapa); usado só no escopo pmo
  const notify = () => { for (const cb of listeners) { try { cb(); } catch (err) { console.error('[organizador]', err); } } };

  async function loadEvents() {
    let entries = [];
    try { entries = await api.vault.list(AGENDA_DIR); } catch { entries = []; }
    const files = entries.filter((e) => e.type === 'file' && e.path.toLowerCase().endsWith('.md'));
    const next = [];
    await Promise.all(files.map(async (f) => {
      const hit = eventCache.get(f.path);
      if (hit && hit.mtime === f.mtime) { if (hit.ev) next.push(hit.ev); return; }
      try {
        const { text } = await api.vault.read(f.path);
        const ev = parseEvent(f.path, text);
        eventCache.set(f.path, { mtime: f.mtime, ev });
        if (ev) next.push(ev);
      } catch { /* nota sumiu entre a lista e a leitura */ }
    }));
    for (const p of [...eventCache.keys()]) if (!files.some((f) => f.path === p)) eventCache.delete(p);
    events = next.sort((a, b) => a.path.localeCompare(b.path, 'pt-BR'));
  }

  const makeBoard = (file, text, geral) => {
    const meta = boardMeta(text || '');
    return {
      file, geral, exists: text !== null,
      nome: meta.nome || (geral ? 'Geral' : file.split('/').pop().replace(/\.md$/i, '')),
      categoria: meta.categoria ? fold(meta.categoria) : null,
      projeto: meta.projeto, numeracao: meta.numeracao,
      incluiTags: boardIncludeTags(text), // M76: o chip do quadro puxa as tarefas de outros quadros com estas tags
      doc: text !== null ? parseTasks(text) : { sections: [], tasks: [] },
      text, // M41: base do rascunho do detalhe do cartão
    };
  };

  async function loadTasks() {
    let geral;
    try { geral = makeBoard(TASKS_FILE, (await api.vault.read(TASKS_FILE)).text, true); } catch { geral = makeBoard(TASKS_FILE, null, true); }
    let entries = [];
    try { entries = await api.vault.list(KANBAN_DIR); } catch { entries = []; }
    const files = entries.filter((e) => e.type === 'file' && /\.md$/i.test(e.path));
    const others = [];
    await Promise.all(files.map(async (f) => {
      const hit = boardCache.get(f.path);
      if (hit && hit.mtime === f.mtime) { if (hit.board) others.push(hit.board); return; }
      try {
        const { text } = await api.vault.read(f.path);
        const board = isBoardText(text) ? makeBoard(f.path, text, false) : null; // nota sem tipo: quadro fica de fora
        boardCache.set(f.path, { mtime: f.mtime, board });
        if (board) others.push(board);
      } catch { /* nota sumiu entre a lista e a leitura */ }
    }));
    for (const p of [...boardCache.keys()]) if (!files.some((f) => f.path === p)) boardCache.delete(p);
    others.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.file.localeCompare(b.file));
    boards = [geral, ...others];
    // Cada cartão sabe de que quadro veio (gravar no arquivo de origem; filtro global; chip no All).
    allTasks = boards.flatMap((b) => b.doc.tasks.map((t) => {
      t.board = b.file;
      t.boardName = b.nome;
      t.boardCategory = b.categoria;
      t.numeracao = b.numeracao;
      t.uid = `${b.file}|${t.key}`;
      return t;
    }));
  }
  const boardOf = (file) => boards.find((b) => b.file === file) || boards[0] || makeBoard(TASKS_FILE, null, true);

  async function load() {
    await Promise.all([loadEvents(), loadTasks()]);
    notify();
  }

  function reload() {
    loading = load();
    return loading;
  }

  api.vault.onChange((paths) => {
    if (!paths.some((p) => p === DIR || p.startsWith(`${DIR}/`))) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(reload, 150);
  });

  const todayIso = () => toISO(today());

  // M91: nota renomeada leva junto o alerta escolhido (config agendaAlertas, chave = caminho). Falha aqui não desfaz a gravação.
  async function moveAlerts(from, to) {
    if (from === to || !api.config) return;
    try {
      const cur = (await api.config.get('agendaAlertas')) || {};
      const next = moveAlertKey(cur, from, to);
      if (next !== cur) await api.config.set('agendaAlertas', next);
    } catch (err) { console.error('[organizador] alerta:', err); }
  }

  // Grava no arquivo do quadro (Geral nasce do modelo se não existir; quadro do Kanban que sumiu = erro).
  const patchFile = (file, fn) => api.vault.patch(file || TASKS_FILE, (text) => fn(text),
    (file || TASKS_FILE) === TASKS_FILE ? { createIfMissing: TASKS_TEMPLATE } : {});
  // 0.29.1: devolve a foto da gravação ({ file, before, after }) para o Desfazer.
  async function patchTasks(file, fn) {
    let foto = null;
    await patchFile(file, (before) => {
      const after = fn(before);
      foto = { file: file || TASKS_FILE, before, after };
      return after;
    });
    await reload();
    return foto;
  }
  const fileOf = (task) => (task && task.board) || TASKS_FILE;


  // Nome livre para o arquivo do quadro novo (sem acento; "Nome 2.md" se já existir).
  async function writeNewBoard(meta) {
    const base = boardFileName(meta.nome).replace(/\.md$/, '');
    const text = boardTemplate(meta, todayIso());
    for (let n = 1; n < 50; n++) {
      const rel = `${KANBAN_DIR}/${n === 1 ? base : `${base} ${n}`}.md`;
      try {
        await api.vault.write(rel, text, { create: true });
        return rel;
      } catch (err) {
        if (!/EXISTE/.test(err.message)) throw err;
      }
    }
    throw new Error('Não consegui escolher um nome para o arquivo do quadro.');
  }

  async function writeNewEvent(ev) {
    const base = eventFileName(ev).replace(/\.md$/, '');
    for (let n = 1; n < 50; n++) {
      const rel = `${AGENDA_DIR}/${n === 1 ? base : `${base} ${n}`}.md`;
      try {
        await api.vault.write(rel, eventNote(ev), { create: true });
        return rel;
      } catch (err) {
        if (!/EXISTE/.test(err.message)) throw err;
      }
    }
    throw new Error('Não consegui escolher um nome para a nota do evento.');
  }

  let openRequest = null; // 0.7: "Revisar" no aviso pede para a aba Kanban abrir o detalhe deste cartão
  let periodRequest = null; // M34: atalho "Daily" pede para a aba Kanban abrir num período (ex.: 'ontem')
  let agendaViewRequest = null; // M42
  let itemRequest = null; // M69: compromisso ou ideia aberto a partir de um vínculo do cartão

  return {
    ready() { return loading || reload(); },
    reload,
    requestOpen(task) { openRequest = task ? { title: task.title, column: task.column, board: fileOf(task) } : null; },
    takeOpenRequest() { const r = openRequest; openRequest = null; return r; },
    // M69: a aba Agenda/Ideias pega só o pedido da pasta dela.
    requestItem(path) { itemRequest = path || null; },
    takeItemRequest(dir) { if (!itemRequest || !itemRequest.startsWith(`${dir}/`)) return null; const r = itemRequest; itemRequest = null; return r; },
    requestPeriod(period) { periodRequest = period || null; },
    takePeriodRequest() { const r = periodRequest; periodRequest = null; return r; },
    // M42: "abre a rotina" pede a visão Rotina da aba Agenda.
    requestAgendaView(view) { agendaViewRequest = view || null; },
    takeAgendaView() { const r = agendaViewRequest; agendaViewRequest = null; return r; },
    subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    get events() { return events; },
    // Cartões de TODOS os quadros (Hoje, resumo do período/bolinha do Kanban, pílula, contadores). A aba Kanban filtra pelo quadro escolhido.
    get tasks() { return allTasks; },
    get tasksFileExists() { return !!(boards[0] && boards[0].exists); },
    // 0.7 R3: quadros (Geral primeiro) e o quadro de um arquivo. `board` = Geral (compatível com a R2).
    get boards() { return boards; },
    boardOf,
    get board() { return boardOf(TASKS_FILE); },
    // Ordem das colunas do quadro = ordem dos "##" no arquivo (sem Feito); as que faltam vão no fim.
    // file = arquivo do quadro (padrão: Geral; no All vale a ordem do Geral).
    columnOrder(boardIds, file = TASKS_FILE) {
      const seen = [];
      for (const s of boardOf(file).doc.sections) if (s.column && boardIds.includes(s.column) && !seen.includes(s.column)) seen.push(s.column);
      // coluna que ainda não existe no arquivo (ex.: On hold) aparece logo depois da anterior na ordem padrão
      for (const id of boardIds) {
        if (seen.includes(id)) continue;
        const k = boardIds.indexOf(id);
        const prev = boardIds.slice(0, k).reverse().find((x) => seen.includes(x));
        seen.splice(prev ? seen.indexOf(prev) + 1 : 0, 0, id);
      }
      return seen;
    },
    moveColumn: (columnId, beforeId, file = TASKS_FILE) => patchTasks(file, (t) => tasksOps.moveColumn(t, columnId, beforeId)),
    occurrences(fromIso, toIso) { return occurrencesBetween(events, fromIso, toIso); },
    // Só compromissos avulsos (sem a rotina semanal): é o que o calendário mostra.
    appointments(fromIso, toIso) { return occurrencesBetween(events.filter((e) => !isRoutine(e)), fromIso, toIso); },
    // M6: pares de compromissos com horário que se sobrepõem no mesmo dia (rotina e dia todo ficam de fora).
    conflicts(fromIso, toIso, keep = () => true) { return findConflicts(occurrencesBetween(events.filter((e) => !isRoutine(e) && keep(e)), fromIso, toIso)); },
    // M18: conflitos sobre TODOS os compromissos; entra o par em que ao menos um lado está no filtro
    // (assim um choque pessoal × corporativo aparece nos dois filtros).
    scopedConflicts(fromIso, toIso) {
      return findConflicts(occurrencesBetween(events.filter((e) => !isRoutine(e)), fromIso, toIso))
        .filter((c) => eventInScope(c.a.ev, scope, pdca) || eventInScope(c.b.ev, scope, pdca));
    },
    get routine() { return events.filter(isRoutine); },
    get scope() { return scope; },
    // Trocar a conta esvazia os caches: a próxima leitura passa de novo pelo main, que decide o que a conta vê
    // (senão um evento `ambos` + `saude` lido na Pessoal ficaria na timenow pelo cache).
    setScope(v) { if (!SCOPES.some(([id]) => id === v) || v === scope) return; scope = v; eventCache.clear(); boardCache.clear(); notify(); },
    inScope: (item) => ('calendario' in item ? eventInScope(item, scope, pdca) : taskInScope(item, scope, pdca)),
    get pdca() { return pdca; },
    setPdca(map) { if (!(map instanceof Map)) return; const same = map.size === pdca.size && [...map].every(([k, v]) => pdca.get(k) === v); if (same) return; pdca = map; notify(); },

    // Tarefas
    // Concluir (círculo, arrastar para Feito, editor) aceita opts.closeMode = "all" | "cancel"; sem ele, a trava
    // (TravaError, code OPEN_SUBTASKS) impede concluir com subtarefa aberta. Use confirmClose() da aba Tarefas.
    // R3: toda operação grava no arquivo de origem do cartão (task.board). addTask recebe o arquivo do quadro.
    addTask: (data, column, index, file = TASKS_FILE) => patchTasks(file, (t) => tasksOps.add(t, data, column, index, todayIso())),
    // 0.29.1: várias de uma vez (colar lista), numa gravação só: um Desfazer tira todas.
    addTasks: (lista, column, file = TASKS_FILE) => patchTasks(file, (t) => lista.reduce((x, data) => tasksOps.add(x, data, column, Infinity, todayIso()), t)),
    updateTask: (task, data) => patchTasks(fileOf(task), (t) => tasksOps.update(t, task.ref, data, todayIso())),
    saveTask: (task, data, column, opts) => patchTasks(fileOf(task), (t) => tasksOps.save(t, task.ref, data, column, todayIso(), opts)),
    async undo(fotos) {
      try {
        for (const f of fotos) await patchFile(f.file, (cur) => desfazerTexto(cur, f.before, f.after));
      } finally { await reload(); }
    },
    // 0.29.1: muda só o 📅 de várias tarefas, uma gravação por arquivo. Devolve { fotos, erro } (o que gravou dá para desfazer).
    async adiar(tasks, due) {
      const porArquivo = new Map();
      for (const t of tasks) porArquivo.set(fileOf(t), [...(porArquivo.get(fileOf(t)) || []), t]);
      const fotos = [];
      for (const [file, lista] of porArquivo) {
        // de trás para frente: linhas iguais são achadas pela ordem, e a ordem das anteriores não muda
        const refs = lista.map((t) => t.ref).sort((a, b) => b.ordinal - a.ordinal);
        try {
          fotos.push(await patchTasks(file, (text) => refs.reduce((x, ref) => tasksOps.update(x, ref, { due }, todayIso()), text)));
        } catch (erro) {
          await reload();
          return { fotos, erro };
        }
      }
      return { fotos, erro: null };
    },
    removeTask: (task) => patchTasks(fileOf(task), (t) => tasksOps.remove(t, task.ref)),
    moveTask: (task, column, index, opts) => patchTasks(fileOf(task), (t) => tasksOps.move(t, task.ref, column, index, todayIso(), opts)),
    toggleTask: (task, opts) => patchTasks(fileOf(task), (t) => tasksOps.toggle(t, task.ref, todayIso(), opts)),
    completeTask: (task, mode) => patchTasks(fileOf(task), (t) => tasksOps.complete(t, task.ref, todayIso(), mode)),
    cancelTask: (task, reason) => patchTasks(fileOf(task), (t) => tasksOps.cancel(t, task.ref, todayIso(), reason)),
    toggleSubtask: (task, i) => patchTasks(fileOf(task), (t) => tasksOps.toggleSubtask(t, task.ref, i, todayIso())),
    setSubtaskStatus: (task, i, status, reason) => patchTasks(fileOf(task), (t) => tasksOps.setSubtaskStatus(t, task.ref, i, status, todayIso(), reason)),
    cancelSubtask: (task, i, reason) => patchTasks(fileOf(task), (t) => tasksOps.cancelSubtask(t, task.ref, i, todayIso(), reason)),
    commentSubtask: (task, i, comment) => patchTasks(fileOf(task), (t) => tasksOps.commentSubtask(t, task.ref, i, comment)),
    moveSubtask: (task, from, to) => patchTasks(fileOf(task), (t) => tasksOps.moveSubtask(t, task.ref, from, to)),
    addSubtask: (task, title) => patchTasks(fileOf(task), (t) => tasksOps.addSubtask(t, task.ref, title)),
    setSubtaskDue: (task, i, due) => patchTasks(fileOf(task), (t) => tasksOps.setSubtaskDue(t, task.ref, i, due)),
    renameSubtask: (task, i, title) => patchTasks(fileOf(task), (t) => tasksOps.renameSubtask(t, task.ref, i, title)),
    removeSubtask: (task, i) => patchTasks(fileOf(task), (t) => tasksOps.removeSubtask(t, task.ref, i)),
    setSubtaskComments: (task, i, comments) => patchTasks(fileOf(task), (t) => tasksOps.setSubtaskComments(t, task.ref, i, comments)),
    setDescription: (task, desc) => patchTasks(fileOf(task), (t) => tasksOps.setDescription(t, task.ref, desc)),
    setNotes: (task, notes) => patchTasks(fileOf(task), (t) => tasksOps.setNotes(t, task.ref, notes)),
    addLink: (task, link) => patchTasks(fileOf(task), (t) => tasksOps.addLink(t, task.ref, link)),
    removeLink: (task, link) => patchTasks(fileOf(task), (t) => tasksOps.removeLink(t, task.ref, link)),

    // R3: "+ Novo quadro" → wiki/Kanban/<Nome sem acento>.md pelo modelo do spec. Devolve o caminho.
    async createBoard(meta) {
      const rel = await writeNewBoard(meta);
      await reload();
      return rel;
    },
    // M43: editar quadro (nome, categoria, projeto, numeração; o arquivo mantém o nome para não quebrar links).
    async updateBoard(file, meta) {
      if (!file || file === TASKS_FILE) throw new Error('O Geral não é editável por aqui.');
      await patchFile(file, (t) => setBoardMeta(t, meta));
      await reload();
    },
    // M43: excluir quadro = a nota vai para a Lixeira do Windows (dá para recuperar). Só quadros de wiki/Kanban.
    async deleteBoard(file) {
      // Só um arquivo .md direto em wiki/Kanban que o store leu como quadro (o main ainda barra ".." e fora do cofre).
      if (!file || file === TASKS_FILE || !file.startsWith(`${KANBAN_DIR}/`) || !/^[^/\\]+\.md$/i.test(file.slice(KANBAN_DIR.length + 1))) throw new Error('Esse quadro não pode ser excluído.');
      if (!boards.some((b) => b.file === file)) throw new Error('Não achei esse quadro.');
      await api.vault.trash(file);
      await reload();
    },
    // R3: "Mover para quadro…": insere o bloco cru no topo da mesma coluna do destino e só então tira da origem
    // (se a 2ª gravação falhar, o cartão fica nos dois arquivos, nunca em nenhum).
    async moveTaskToBoard(task, toFile) {
      const from = fileOf(task);
      if (!toFile || toFile === from) return;
      if (!boards.some((b) => b.file === toFile)) throw new Error('Esse quadro não existe mais.');
      const { text } = await api.vault.read(from);
      const { lines, column } = taskBlockLines(text, task.ref);
      await patchFile(toFile, (t) => tasksOps.insertLines(t, column, 0, lines));
      try {
        await patchFile(from, (t) => tasksOps.remove(t, task.ref));
      } finally {
        await reload();
      }
    },
    // M69: integrar um cartão em outro. planIntegration só lê (prévia); integrate grava o destino ANTES de tirar a
    // origem. Arquivos diferentes: backup zip dos dois (M47) e, se a 2ª gravação falhar, o destino volta ao que era.
    async planIntegration(task, target) {
      const from = fileOf(task);
      const to = fileOf(target);
      const srcText = (await api.vault.read(from)).text;
      const dstText = to === from ? srcText : (await api.vault.read(to)).text;
      // a foto é do texto que a tela mostra (boardText); no arquivo de agora o cartão é procurado sem chute
      const src = cardSnapshot(boardOf(from).text ?? srcText, task.ref);
      const dst = cardSnapshot(boardOf(to).text ?? dstText, target.ref);
      const opts = { todayIso: todayIso(), board: boardOf(from).nome };
      return { from, to, src, dst, opts, summary: integrationSummary(srcText, src, dstText, dst, opts) };
    },
    // Devolve { parts: [{ file, before, after }] } (origem primeiro) para o undoIntegration.
    async integrate({ from, to, src, dst, opts }) {
      const step = async (file, fn) => {
        const part = { file, before: null, after: null };
        await api.vault.patch(file, (text) => { part.before = text; part.after = fn(text); return part.after; });
        return part;
      };
      try {
        if (from === to) {
          const part = await step(from, (text) => {
            const now = refreshSnapshot(text, src); // o que estiver no cartão AGORA é o que vai
            return removeCard(absorbCard(text, dst, text, now, opts), now);
          });
          return { parts: [part] };
        }
        await api.vault.backup([to, from], 'integrar-cartao');
        for (let attempt = 1; ; attempt++) {
          const srcText = (await api.vault.read(from)).text;
          const now = refreshSnapshot(srcText, src);
          const into = await step(to, (text) => absorbCard(text, dst, srcText, now, opts));
          try {
            const out = await step(from, (text) => removeCard(text, now));
            return { parts: [out, into] };
          } catch (err) {
            let reverted = false;
            try {
              await api.vault.patch(to, (text) => { reverted = text === into.after; return reverted ? into.before : text; });
            } catch { reverted = false; }
            if (!reverted) {
              throw new Error(`O conteúdo entrou no destino, mas o cartão original não saiu (${err.message}). Nada se perdeu: confira os dois e apague o que sobrar.`);
            }
            // o original mudou por fora no meio: refaz uma vez com o conteúdo novo
            if (attempt >= 2 || !/mudou no arquivo/.test(err.message)) throw new Error(`Não integrou, nada mudou: ${err.message}`);
          }
        }
      } finally {
        await reload();
      }
    },
    // Volta os arquivos ao texto de antes, só se nenhum mudou desde a integração. O original volta primeiro.
    async undoIntegration({ parts }) {
      try {
        for (const p of parts) if ((await api.vault.read(p.file)).text !== p.after) return false;
        for (const p of parts) {
          let done = false;
          await api.vault.patch(p.file, (text) => { done = text === p.after; return done ? p.before : text; });
          if (!done) return false;
        }
        return true;
      } finally {
        await reload();
      }
    },
    // Registro 💬 com data e hora de agora; autor = nome na config do IRON.
    async addLog(task, { type, text }) {
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      let author = 'André';
      try { author = (await api.config.get('userName')) || author; } catch { /* sem config: padrão */ }
      return patchTasks(fileOf(task), (t) => tasksOps.addLog(t, task.ref, { date: toISO(now), time, author, type, text }));
    },
    // 📌 pílula: marca ou desmarca só este item (M67: vários podem estar marcados). subIndex null = o cartão.
    async setPin(task, subIndex, on) {
      return patchTasks(fileOf(task), (t) => tasksOps.setPin(t, task.ref, subIndex, on));
    },
    get pinned() { return pinnedItem(allTasks); },

    // M41: detalhe do cartão em rascunho. Texto do quadro como o store leu (base do rascunho).
    boardText(file) { const b = boardOf(file || TASKS_FILE); return b.exists ? b.text : null; },
    // Grava o rascunho de uma vez: se o arquivo não mudou desde a base, grava o texto final; se mudou por fora,
    // reaplica as operações sobre o texto atual (replay).
    async commitDraft(file, { base, final, replay }) {
      await patchFile(file, (cur) => (cur === base ? final : replay(cur)));
      await reload();
    },

    // Eventos
    // inicial (M103) = o que o editor mostrava ao abrir; com ele, o que mudou na nota desde então é mantido.
    async saveEvent(original, data, { inicial = null } = {}) {
      if (!original) {
        const rel = await writeNewEvent(data);
        await reload();
        return rel;
      }
      const doEditor = data;
      await api.vault.patch(original.path, (text) => {
        const atual = inicial && parseEvent(original.path, text);
        data = atual ? mesclarEvento(original, inicial, doEditor, atual).dados : doEditor;
        // 0.16: data mudou no editor → as marcas fui/nao_vou/a_confirmar andam o mesmo número de dias (igual ao arrastar, M45).
        const day = /^\d{4}-\d{2}-\d{2}/.exec(String(data.data || ''));
        const shifted = day ? moveEventText(text, { data: day[0] }) : text;
        const out = updateEventText(shifted, data);
        // M50: só compromisso único tem o interruptor "A confirmar" no editor (série marca por data, nos botões).
        return typeof data.aConfirmar === 'boolean' && data.repete === 'nao' ? setTentativeSingleText(out, data.data, data.aConfirmar) : out;
      });
      let rel = original.path;
      const wanted = `${AGENDA_DIR}/${eventFileName(data)}`;
      // M53: arquivo antigo com acento cujo título/data não mudaram fica com o nome (renomear quebraria os [[links]] para ele).
      const onlyAccents = legacyEventFileName(data) === original.path.split('/').pop();
      if (wanted !== original.path && !onlyAccents && original.path.startsWith(`${AGENDA_DIR}/`)) {
        try { rel = (await api.vault.rename(original.path, wanted)).path; } catch { /* nome ocupado: mantém o antigo */ }
      }
      await moveAlerts(original.path, rel);
      await reload();
      return rel;
    },
    // M25: marca/desmarca "não vou" numa ocorrência.
    async setSkip(ev, date, on) {
      await api.vault.patch(ev.path, (text) => setNaoVouText(text, date, on));
      await reload();
    },
    // M34: presença numa ocorrência: 'fui' | 'nao' | null (exclusivos; grava só as linhas fui/nao_vou).
    async setPresence(ev, date, state) {
      await api.vault.patch(ev.path, (text) => setPresencaText(text, date, state));
      await reload();
    },
    async deleteEvent(ev) {
      await api.vault.trash(ev.path);
      await reload();
    },
    // M44: arrastar/esticar na grade. Grava UMA vez (só as linhas data/inicio/fim) e, se o nome do arquivo segue o padrão
    // ("AAAA-MM-DD Título.md" ou "Título (dia).md") e a data mudou, renomeia. Devolve o que o Ctrl+Z precisa para desfazer.
    async moveEvent(ev, change) {
      if (isExternal(ev)) throw new Error('Esse compromisso veio de outra agenda e é só leitura aqui.');
      let before = null;
      let after = null;
      await api.vault.patch(ev.path, (text) => { before = text; after = moveEventText(text, change); return after; });
      let rel = ev.path;
      const next = { ...ev, ...(change.data ? { data: change.data } : {}) };
      const dir = ev.path.slice(0, ev.path.lastIndexOf('/'));
      const curName = ev.path.split('/').pop();
      // só quando a DATA muda (mudar só a hora não renomeia, nem arquivo antigo com acento)
      if (dir === AGENDA_DIR && isPatternName(curName, ev) && eventFileName(next) !== eventFileName(ev)) {
        try { rel = (await api.vault.rename(ev.path, `${AGENDA_DIR}/${eventFileName(next)}`)).path; } catch { /* nome ocupado: mantém */ }
      }
      await moveAlerts(ev.path, rel);
      await reload();
      return before !== null && before !== after ? { path: rel, oldPath: ev.path, before, after } : null;
    },
    // Ctrl+Z do último arraste: volta o texto anterior se a nota não mudou por fora desde então (e o nome, se renomeou).
    async undoMove(u) {
      let undone = false;
      await api.vault.patch(u.path, (text) => { if (text !== u.after) return text; undone = true; return u.before; });
      if (undone && u.path !== u.oldPath) {
        try { await api.vault.rename(u.path, u.oldPath); await moveAlerts(u.path, u.oldPath); } catch { /* nome ocupado: fica com o novo */ }
      }
      await reload();
      return undone;
    },
  };
}

// Agora / em seguida entre as ocorrências de hoje (só as com horário).
export function nowAndNext(occsToday, nowMin) {
  const timed = occsToday.filter((o) => !o.allDay && !o.skip);
  return {
    current: timed.filter((o) => o.start <= nowMin && nowMin < o.end),
    next: timed.find((o) => o.start > nowMin) || null,
  };
}

// Milissegundos até o próximo início/fim de compromisso de hoje (para redesenhar sem polling).
export function msToNextChange(occsToday, now = new Date()) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const marks = [];
  for (const o of occsToday) {
    if (o.allDay) continue;
    if (o.start > nowMin) marks.push(o.start);
    if (o.end > nowMin) marks.push(o.end);
  }
  if (!marks.length) return null;
  return (Math.min(...marks) - nowMin) * 60000 - now.getSeconds() * 1000 - now.getMilliseconds() + 500;
}

// Prioridades do dia: tarefas abertas com ⭐ na data.
export const starredOn = (tasks, iso) => tasks.filter((t) => !t.done && t.star === iso);
export const MAX_STARS = 3;

// Texto curto de prazo: "hoje", "amanhã", "atrasada 2 dias", "20 nov".
export function dueLabel(dueIso, todayIso) {
  if (!dueIso) return null;
  const diff = Math.round((fromISO(dueIso) - fromISO(todayIso)) / 86400000);
  if (diff === 0) return { text: 'hoje', tone: 'today' };
  if (diff === 1) return { text: 'amanhã', tone: 'soon' };
  if (diff < 0) return { text: diff === -1 ? 'ontem' : `há ${-diff} dias`, tone: 'late' };
  if (diff < 7) return { text: WEEKDAYS_SHORT[fromISO(dueIso).getDay()], tone: 'soon' };
  const d = fromISO(dueIso);
  return { text: `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`, tone: 'later' };
}

export { addDays };

// 📌: o item marcado para a pílula ({ task, sub } ou null). Cartão fechado não vale; subtarefa vale enquanto o cartão está aberto.
export function pinnedItem(tasks) {
  for (const t of tasks) {
    if (t.done) continue;
    if (t.pin) return { task: t, sub: null };
    const sub = t.subtasks.find((s) => s.pin);
    if (sub) return { task: t, sub };
  }
  return null;
}
