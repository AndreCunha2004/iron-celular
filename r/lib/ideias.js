// Ideias de projeto: uma nota por ideia em wiki/Ideias/ (frontmatter tipo: ideia + seções fixas).
// Funções puras (formato) + ler/gravar pelo api.vault. Usado pela aba Ideias.
import { parseFrontmatter, safeName, safeTag } from './organizador.js';
import { mesclarCampos, mesclarLista } from './mesclar.js'; // M103

export const IDEAS_DIR = 'wiki/Ideias';

export const STATUSES = [
  { id: 'ideia', label: 'Só ideia', color: 'var(--cat-financas)' },
  { id: 'desenvolvendo', label: 'Em desenvolvimento', color: 'var(--pen)' },
  { id: 'pausada', label: 'Pausada', color: 'var(--muted)' },
  { id: 'pronta', label: 'Pronta', color: 'var(--ok)' },
  { id: 'descartada', label: 'Descartada', color: 'var(--danger)' },
];
export const statusInfo = (id) => STATUSES.find((s) => s.id === id) || STATUSES[0];
const STATUS_ORDER = Object.fromEntries(STATUSES.map((s, i) => [s.id, i]));
// Na lista, o que está em desenvolvimento vem primeiro.
const SORT_ORDER = { desenvolvendo: 0, ideia: 1, pausada: 2, pronta: 3, descartada: 4 };

// Seções do corpo, nesta ordem. Outras seções que o André criar no Obsidian ficam intactas.
const SEC = { desc: 'Descrição', changes: 'Próximas alterações', notes: 'Anotações' };
const FM_KEYS = ['tipo', 'titulo', 'status', 'categoria', 'projeto', 'criada', 'link']; // M43: projeto

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const HEADING_RE = /^##\s+(.+?)\s*#*\s*$/;
const CHECK_RE = /^\s*[-*] \[([ xX])\] ?(.*)$/;

function splitLines(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (text.endsWith('\n')) lines.pop();
  return { lines, eol };
}

// Corpo → [{ title|null, lines }] (a primeira, sem título, é o que vem antes do primeiro ##).
function sections(bodyLines) {
  const out = [{ title: null, lines: [] }];
  for (const l of bodyLines) {
    const m = HEADING_RE.exec(l);
    if (m && !l.startsWith('###')) out.push({ title: m[1], lines: [] });
    else out[out.length - 1].lines.push(l);
  }
  return out;
}
const findSec = (secs, name) => secs.find((s) => s.title && fold(s.title) === fold(name));
const trimBlock = (lines) => lines.join('\n').trim();

export function parseIdea(path, text) {
  const fm = parseFrontmatter(text);
  if (!fm || fold(fm.data.tipo) !== 'ideia') return null;
  const d = fm.data;
  const secs = sections(fm.body.split('\n'));
  const ch = findSec(secs, SEC.changes);
  const changes = [];
  const changesExtra = [];
  for (const l of ch ? ch.lines : []) {
    const m = CHECK_RE.exec(l);
    if (m) changes.push({ done: m[1] !== ' ', text: m[2].trim() });
    else if (l.trim()) changesExtra.push(l);
  }
  const status = fold(d.status);
  return {
    path,
    titulo: d.titulo ? String(d.titulo) : path.split('/').pop().replace(/\.md$/i, ''),
    status: STATUS_ORDER[status] !== undefined ? status : 'ideia',
    categoria: d.categoria ? fold(d.categoria) : null,
    criada: d.criada ? String(d.criada).slice(0, 10) : null,
    link: d.link ? String(d.link) : null,
    projeto: d.projeto ? unq(d.projeto) : null,
    descricao: findSec(secs, SEC.desc) ? trimBlock(findSec(secs, SEC.desc).lines) : trimBlock(secs[0].lines),
    changes,
    changesExtra,
    anotacoes: findSec(secs, SEC.notes) ? trimBlock(findSec(secs, SEC.notes).lines) : '',
  };
}

const q = (s) => JSON.stringify(String(s));
const unq = (v) => { const s = String(v).trim(); return /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s; };
function fmLine(key, idea) {
  const v = idea[key];
  switch (key) {
    case 'tipo': return 'tipo: ideia';
    case 'titulo': return `titulo: ${q(v || 'Sem título')}`;
    case 'status': return `status: ${v || 'ideia'}`;
    case 'link': return v ? `link: ${q(v)}` : 'link:';
    case 'projeto': return v ? `projeto: ${q(v)}` : 'projeto:';
    default: return v ? `${key}: ${v}` : `${key}:`;
  }
}

const changeLines = (idea) => [
  ...idea.changes.filter((c) => c.text.trim()).map((c) => `- [${c.done ? 'x' : ' '}] ${c.text.trim()}`),
  ...(idea.changesExtra || []),
];
function sectionBody(key, idea) {
  if (key === 'desc') return (idea.descricao || '').trim();
  if (key === 'changes') return changeLines(idea).join('\n');
  return (idea.anotacoes || '').trim();
}

export function ideaNote(idea) {
  // M10: nota nova nasce com tags + criado (padrão do cofre). updateIdeaText preserva chaves extras.
  const tags = ['ideia', ...(idea.categoria ? [safeTag(idea.categoria)] : [])];
  const now = new Date();
  const criado = idea.criada || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const out = ['---', ...FM_KEYS.map((k) => fmLine(k, idea)), `tags: [${tags.join(', ')}]`, `criado: ${criado}`, '---'];
  for (const key of Object.keys(SEC)) {
    const body = sectionBody(key, idea);
    out.push('', `## ${SEC[key]}`, ...(body ? ['', ...body.split('\n')] : []));
  }
  return `${out.join('\n')}\n`;
}

// Atualiza só as chaves e seções que mudaram; o resto da nota (seções extras, outras chaves) fica igual.
export function updateIdeaText(text, idea) {
  const fm = parseFrontmatter(text);
  if (!fm || fold(fm.data.tipo) !== 'ideia') return ideaNote(idea);
  const current = parseIdea('', text);
  const { lines, eol } = splitLines(text);

  // Frontmatter
  let insertAt = fm.close;
  for (const key of FM_KEYS) {
    if (key === 'tipo') continue;
    const want = fmLine(key, idea);
    if (fm.keyLine[key] !== undefined) {
      if (fmLine(key, current) !== want) lines[fm.keyLine[key]] = want;
    } else {
      lines.splice(insertAt, 0, want);
      insertAt++;
    }
  }
  const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
  const head = lines.slice(0, close + 1);
  const secs = sections(lines.slice(close + 1));

  // Seções conhecidas: troca o conteúdo só se mudou; a que faltar entra no fim.
  for (const key of Object.keys(SEC)) {
    const want = sectionBody(key, idea);
    const have = key === 'changes' ? changeLines(current).join('\n') : key === 'desc' ? current.descricao : current.anotacoes;
    let sec = findSec(secs, SEC[key]);
    if (sec && want === have) continue;
    if (!sec && key === 'desc' && !want && !have) continue;
    if (!sec && key === 'desc' && have) secs[0].lines = ['']; // texto solto do topo vira a Descrição
    if (!sec) {
      sec = { title: SEC[key], lines: [] };
      secs.push(sec);
    }
    sec.lines = want ? ['', ...want.split('\n'), ''] : [''];
  }

  const body = [];
  for (const s of secs) {
    if (s.title) body.push(`## ${s.title}`);
    body.push(...s.lines);
  }
  while (body.length && body[body.length - 1].trim() === '') body.pop();
  const all = [...head, ...body];
  // Uma linha em branco entre o fim de uma seção e o próximo título.
  for (let i = all.length - 1; i > close + 1; i--) {
    if (HEADING_RE.test(all[i]) && all[i - 1].trim() !== '') all.splice(i, 0, '');
  }
  if (all[close + 1] !== undefined && all[close + 1].trim() !== '') all.splice(close + 1, 0, '');
  return all.join(eol) + eol;
}

// M103 (D6): o que gravar quando a nota pode ter mudado com o editor aberto (ver mesclar.js). Em form.changes, `de` = posição da
// linha na lista da nota aberta (sem `de` = nova). Devolve { dados, conflitos }.
export function mesclarIdeia(abriu, inicial, form, atual) {
  const r = mesclarCampos({ abriu, inicial, form, atual }, ['titulo', 'status', 'categoria', 'projeto', 'criada', 'link', 'descricao', 'anotacoes']);
  const limpa = (c) => ({ done: c.done, text: c.text });
  r.dados.changesExtra = atual.changesExtra; // linhas soltas da seção: o editor não mexe nelas
  r.dados.changes = mesclarLista({
    abriu: abriu.changes, form: form.changes, atual: atual.changes,
    chaves: [(c) => c.text],
    origem: (f) => (Number.isInteger(f.de) ? f.de : -1),
    mexeu: (f, o) => f.text !== o.text || f.done !== o.done,
    juntar: (f, o, c) => ({ done: f.done !== o.done ? f.done : c.done, text: f.text !== o.text ? f.text : c.text }),
    soForm: limpa, soAtual: limpa, texto: (c) => c.text,
  });
  return r;
}

export const ideaPath = (titulo) => `${IDEAS_DIR}/${safeName(titulo)}.md`;

export function sortIdeas(list) {
  return [...list].sort((a, b) => (SORT_ORDER[a.status] - SORT_ORDER[b.status]) || (b.mtime || 0) - (a.mtime || 0));
}

// Lê todas as ideias (notas com tipo: ideia em wiki/Ideias/, sem subpastas).
export async function loadIdeas(vault) {
  let entries = [];
  try {
    entries = await vault.list(IDEAS_DIR);
  } catch {
    return [];
  }
  const files = entries.filter((e) => e.type === 'file' && /\.md$/i.test(e.path) && !/\/CLAUDE\.md$/i.test(e.path));
  const out = await Promise.all(files.map(async (f) => {
    try {
      const { text } = await vault.read(f.path);
      const idea = parseIdea(f.path, text);
      return idea ? { ...idea, mtime: f.mtime } : null;
    } catch {
      return null;
    }
  }));
  return sortIdeas(out.filter(Boolean));
}

// M43: projetos (áreas de atuação) para separar as ideias. Lista numa nota própria (não é ideia, fica fora da
// lista) + campo "projeto:" no frontmatter de cada ideia. Projeto vazio continua na lista.
export const PROJECTS_FILE = `${IDEAS_DIR}/Projetos das ideias.md`;
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').replace(/["\r\n]/g, '').trim().slice(0, 60);
export const projectName = cleanName;

// 0.14.2: primeira linha do corpo (depois do fecho do frontmatter; aceita BOM no início). Sem frontmatter = 0.
function bodyStart(lines) {
  if (!lines.length || lines[0].replace(/^\uFEFF/, '') !== '---') return 0;
  const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
  return close >= 0 ? close + 1 : 0;
}

export function parseProjects(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (const l of lines.slice(bodyStart(lines))) {
    const m = /^\s*[-*]\s+(.+?)\s*$/.exec(l);
    if (m && !out.some((x) => fold(x) === fold(m[1]))) out.push(cleanName(m[1]));
  }
  return out.filter(Boolean);
}

export function projectsNote(names, todayIso) {
  return [
    '---', 'tipo: projetos-de-ideias', 'tags: [ideia, meta]', `criado: ${todayIso}`, '---', '',
    '# Projetos das ideias', '',
    'Áreas de atuação usadas pela aba Ideias do IRON para separar as ideias. Um projeto por linha.', '',
    ...names.map((n) => `- ${n}`), '',
  ].join('\n');
}

// Troca a lista mantendo o que estiver antes dela (frontmatter, título, texto). Só as linhas "- " DO CORPO mudam.
// 0.14.2: o frontmatter fica intacto (tags em lista de bloco "  - ideia", como o Obsidian grava, não viram projeto)
// e nota existente sem frontmatter não é trocada pelo modelo (só a lista do corpo muda).
export function setProjectsText(text, names, todayIso) {
  if (!text || !String(text).trim()) return projectsNote(names, todayIso);
  const { lines, eol } = splitLines(text);
  const start = bodyStart(lines); // o frontmatter fica como está
  const head = lines.slice(0, start);
  const body = lines.slice(start);
  const isItem = (l) => /^\s*[-*]\s+\S/.test(l);
  const first = body.findIndex(isItem);
  const kept = body.filter((l) => !isItem(l));
  while (first < 0 && kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  if (first < 0 && kept.length) kept.push('');
  const at = first >= 0 ? first : kept.length;
  kept.splice(at, 0, ...names.map((n) => `- ${n}`));
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  return [...head, ...kept].join(eol) + eol;
}

// Só a linha "projeto:" da ideia muda (entra antes do fecho do frontmatter se faltar). name null = sem projeto.
export function setIdeaProjectText(text, name) {
  const fm = parseFrontmatter(text);
  if (!fm || fold(fm.data.tipo) !== 'ideia') throw new Error('Essa nota não é uma ideia.');
  const { lines, eol } = splitLines(text);
  const line = name ? `projeto: ${q(cleanName(name))}` : 'projeto:';
  if (fm.keyLine.projeto !== undefined) lines[fm.keyLine.projeto] = line;
  else lines.splice(fm.close, 0, line);
  return lines.join(eol) + eol;
}