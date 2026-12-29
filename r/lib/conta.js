// M76 (0.19.0) · A conta ativa é o filtro único do IRON. Regra pura (sem DOM), testada em scripts/test-m76.mjs.
//
//   Pessoal (P)  → o pessoal e o que é "ambos".
//   timenow (C)  → o corporativo e o que é "ambos".
//   pmo.dev (D)  → só o PMO. Tarefas (M77, 17/12/2026): só as marcadas com `#pmo` ou `#pdca/<movimento>` (opt-in).
//                  Compromissos e notas seguem a regra de 16/12: o corporativo menos o "Fora do PMO". O conhecimento
//                  da conta (leitura do BRAIN pelo Claude) não muda: isto filtra só o que aparece na tela.
// Conta desconhecida = falha fechada: corporativo (o pessoal não aparece).

export const ACCOUNTS = ['pessoal', 'timenow', 'pmodev'];
export const ACCOUNT_SCOPE = Object.freeze({ pessoal: 'pessoal', timenow: 'corporativo', pmodev: 'pmo' });
export const scopeOfAccount = (acc) => ACCOUNT_SCOPE[acc] || 'corporativo';
export const ACCOUNT_MARK = Object.freeze({ pessoal: 'P', timenow: 'C', pmodev: 'D' });
export const ACCOUNT_LABEL = Object.freeze({ pessoal: 'Pessoal', timenow: 'timenow', pmodev: 'pmo.dev' });

// PDCA do charter PMO 5.0 (M73 seção 3.1): movimento → fase.
export const PDCA_MOVES = ['padronizar', 'habilitar', 'monitorar', 'assegurar', 'evoluir'];
export const PDCA_PHASE = Object.freeze({ padronizar: 'P', habilitar: 'D', monitorar: 'C', assegurar: 'C', evoluir: 'A' });
export const PDCA_VALUES = new Set([...PDCA_MOVES, 'fora']);

const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const WIKI = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const baseName = (t) => fold(String(t).replace(/\.md$/i, '').split('/').pop());

// Movimento de uma tarefa: tag #pdca/<mov> → ligação [[nota]] (no texto, descrição e 🔗) → quadro.
// pdca = Map(nome da nota sem acento e sem caixa → movimento) que o main calcula no índice do Mapa (M73).
export function taskPdca(t, pdca) {
  if (!t) return null;
  for (const g of t.tags || []) {
    const m = /^pdca\/(.+)$/.exec(fold(g).replace(/^#/, ''));
    if (m && PDCA_VALUES.has(m[1])) return m[1];
  }
  if (!pdca || !pdca.size) return null;
  const text = [t.text || '', t.title || '', ...(t.raw || [])].join('\n');
  const votes = new Map();
  const alvos = [...[...text.matchAll(WIKI)].map((m) => m[1]), ...(t.links || [])]; // links = a linha 🔗 da tarefa
  for (const a of new Set(alvos.map(baseName))) {
    const p = pdca.get(a);
    if (p) votes.set(p, (votes.get(p) || 0) + 1);
  }
  if (votes.size) return [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  if (t.boardName) { const p = pdca.get(fold(t.boardName)); if (p) return p; }
  return null;
}

// Compromisso: a nota do evento no índice (pelo caminho) ou as ligações dela.
export function eventPdca(ev, pdca) {
  if (!ev || !pdca || !pdca.size) return null;
  const own = ev.path && pdca.get(baseName(ev.path));
  return own || null;
}

// M77 (0.19.1, decisão do André 17/12/2026): a tarefa vai para o PMO só quando é marcada (opt-in): tag `#pmo` ou um
// movimento explícito `#pdca/<movimento>`. `#pdca/fora` vence. Ligação a nota-assunto NÃO marca (só a tag conta).
export const PMO_TAG = 'pmo';
export function taskPmoMark(t) {
  const tags = ((t && t.tags) || []).map((g) => fold(g).replace(/^#/, ''));
  if (tags.includes('pdca/fora')) return false;
  return tags.some((g) => g === PMO_TAG || (g.startsWith('pdca/') && PDCA_MOVES.includes(g.slice(5))));
}

const corpTask = (scopeOfTask) => scopeOfTask === 'corporativo';
// 0.29.1: tarefa criada por atalho (campo rápido, Colar lista, "Depois" do e-mail) no quadro Geral, fora da conta pessoal,
// sem marca corporativa, ganha a marca da conta; sem ela nasceria pessoal e sumiria da tela. Devolve os dados a gravar.
export function comMarcaDaConta(d, scope, noGeral = true) {
  const marca = { corporativo: 'timenow', pmo: PMO_TAG }[scope];
  const tags = d.tags || [];
  const jaTem = [...tags, d.category].map((g) => fold(g).replace(/^#/, '')).some((g) => CORP_TAGS.has(g) || g.startsWith('pdca/'));
  return marca && noGeral && !jaTem ? { ...d, tags: [...tags, marca] } : d;
}

// scopeOfTask = taskScope(t) do tarefas-formato ('pessoal' | 'corporativo'). pmoOf = a tarefa está marcada para o PMO?
// timenow (C) vê todo o corporativo (as do PMO com selo); pmo.dev (D) só as marcadas.
export function taskVisible(scope, scopeOfTask, pdcaOf, pmoOf = () => false) {
  if (scope === 'tudo') return true;
  if (scope === 'pmo') return corpTask(scopeOfTask) && !!pmoOf();
  return scopeOfTask === scope;
}
// calendario = 'pessoal' | 'corporativo' | 'ambos'.
export function eventVisible(scope, calendario, pdcaOf) {
  if (scope === 'tudo') return true;
  const cal = calendario || 'pessoal';
  if (scope === 'pmo') return (cal === 'corporativo' || cal === 'ambos') && pdcaOf() !== 'fora';
  return cal === 'ambos' || cal === scope;
}
// Nota do índice do Mapa: s = 'pessoal' | 'corporativo' | 'ambos'; p = movimento herdado.
export function noteVisible(scope, n) {
  if (!n) return false;
  if (scope === 'tudo') return true;
  if (scope === 'pmo') return (n.s === 'corporativo' || n.s === 'ambos') && n.p !== 'fora';
  return n.s === 'ambos' || n.s === scope;
}

// Kanban por projeto (M76 fatia 3) ----------------------------------------------------------------------
// `inclui-tags: [estagio, timenow]` no frontmatter de um quadro: o chip dele puxa também as tarefas de OUTROS quadros com
// essas tags (só leitura: a tarefa continua no arquivo dela). Sem a chave, o chip mostra só as tarefas do quadro.
export function boardIncludeTags(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  if (!m) return [];
  const lines = m[1].split(/\r?\n/);
  const at = lines.findIndex((l) => /^inclui-tags:/.test(l));
  if (at < 0) return [];
  const v = lines[at].slice('inclui-tags:'.length).trim();
  let out = [];
  if (v.startsWith('[')) out = v.replace(/^\[|\]$/g, '').split(',');
  else if (v) out = [v];
  else for (let j = at + 1; j < lines.length && /^\s+-\s*/.test(lines[j]); j++) out.push(lines[j].replace(/^\s+-\s*/, ''));
  return [...new Set(out.map((x) => fold(x.replace(/["']/g, '')).replace(/^#/, '')).filter(Boolean))];
}
// Quadros (chips) da conta: Pessoal = Geral + quadros sem categoria timenow; timenow e pmo.dev = quadros timenow.
export function boardsForScope(boards, scope) {
  const corp = (b) => b.categoria === 'timenow' || b.categoria === 'corporativo';
  return (boards || []).filter((b) => (scope === 'tudo' ? true : scope === 'pessoal' ? !corp(b) : corp(b) && !b.geral));
}
// A tarefa entra no chip do quadro `board`? (o próprio quadro ou, com inclui-tags, a tag em qualquer quadro)
export function taskInBoardChip(t, board) {
  if (!board) return true;
  if (t.board === board.file) return true;
  const inc = board.incluiTags || [];
  return inc.length > 0 && (t.tags || []).some((g) => inc.includes(fold(g).replace(/^#/, '')));
}

// Ideias (M76 fatia 4): categoria estagio/timenow/trabalho/corporativo = corporativa; o resto, pessoal.
// pmo.dev: corporativa e sem "fora" (pelo projeto da ideia ligado a uma nota-assunto com `pdca:`).
const CORP_IDEA = new Set(['estagio', 'timenow', 'trabalho', 'corporativo']);
export const ideaScope = (i) => (CORP_IDEA.has(fold(i && i.categoria)) ? 'corporativo' : 'pessoal');
export function ideaVisible(scope, i, pdca = null) {
  if (scope === 'tudo') return true;
  const s = ideaScope(i);
  if (scope === 'pmo') return s === 'corporativo' && !(pdca && i.projeto && pdca.get(fold(i.projeto)) === 'fora');
  return s === scope;
}

// Hoje na Pessoal (M76 fatia 4): "timenow: N tarefas e N compromissos hoje" (sem detalhe). null se não há nada.
// tasks = org.tasks; occs = ocorrências de hoje ({ ev }); conta como "hoje" a tarefa aberta com prazo ou ⭐ de hoje
// (ou atrasada) e a que está em Fazendo.
export function otherAccountLine({ tasks = [], occs = [], todayIso }) {
  const corpTask = (t) => t && !t.done && !t.cancelled && taskVisible('corporativo', corpOf(t), () => null)
    && ((t.due && t.due <= todayIso) || t.star === todayIso || t.column === 'fazendo');
  const nT = tasks.filter(corpTask).length;
  const nE = occs.filter((o) => o.ev && (o.ev.calendario === 'corporativo')).length;
  if (!nT && !nE) return null;
  const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  return `timenow: ${pl(nT, 'tarefa', 'tarefas')} e ${pl(nE, 'compromisso', 'compromissos')} hoje.`;
}
// taskScope do tarefas-formato, repetido aqui para a função ficar pura (mesma regra: tag corporativa → categoria do quadro).
const CORP_TAGS = new Set(['timenow', 'estagio', 'trabalho', 'pmo']);
function corpOf(t) {
  const tags = (t && t.tags) || [];
  if (tags.some((x) => CORP_TAGS.has(fold(x)))) return 'corporativo';
  if (tags.length) return 'pessoal';
  const cat = fold((t && t.boardCategory) || '');
  return cat === 'timenow' || cat === 'corporativo' ? 'corporativo' : 'pessoal';
}
