// Aba Kanban (id interno "tarefas"): quadros sobre wiki/Tarefas.md (Geral) e wiki/Kanban/*.md (tipo: quadro).
// Seletor "All · Geral · <quadros> · + Novo quadro"; All junta todos com o chip do quadro no cartão.
// Arrastar entre colunas, criar, editar e concluir pelo círculo; tudo grava no arquivo de origem do cartão.
import { h } from '../../lib/dom.js';
import {
  organizer, COLUMNS, CATEGORIES, categoryLabel, parseTaskText, starredOn, MAX_STARS, dueLabel, TASKS_FILE, KANBAN_DIR,
  taskName, taskTitleLinks, numberLabel, boardFileName, msToNextChange,
} from '../../lib/organizador.js';
import { closeWithTrava, askCancel, warnReopened } from '../../lib/acoes-tarefa.js';
import { pickLink, linkLabel, openLink } from '../../lib/vinculos.js';
import { openDetail, closeDetail, refreshDetail } from './detalhe.js';
import { posicaoReal, resumoSubs } from '../../lib/quadros.js'; // 0.29
import { deslizar, concluir } from '../../lib/fluido.js'; // 0.29
import { oferecerDesfazer } from '../../lib/desfazer.js'; // 0.29.1
import { parseQuick } from '../../lib/captura.js'; // 0.29.1
import { telaColar } from './colar.js'; // 0.29.1
import { cardInPeriod, isPeriod } from '../../lib/periodo.js';
import { boardsForScope, taskInBoardChip, taskPmoMark, comMarcaDaConta } from '../../lib/conta.js'; // M76 + M77
import { mesclarCartao } from '../../lib/tarefas-formato.js'; // M103
import { perguntarConflito } from '../../lib/mesclar.js'; // M103
import { umaVez } from '../../lib/uma-vez.js'; // M103
import { periodBar, periodSummaryView, currentRange, dailySaved, watchBadge } from './periodo.js';

const BOARD = ['para-fazer', 'fazendo', 'on-hold', 'em-espera', 'acompanhamento'];
const DONE_PREVIEW = 6;
const ALL = 'all';

let ctx = null;

// Quadro aberto: 'all' ou o arquivo. Se o quadro sumiu (apagado/renomeado por fora), volta para All.
const isAll = () => ctx.boardSel === ALL;
const selBoard = () => (isAll() ? null : ctx.org.boards.find((b) => b.file === ctx.boardSel) || null);
const targetFile = () => (isAll() ? TASKS_FILE : ctx.boardSel); // onde entra o cartão novo (no All: Geral)
const daConta = (d) => comMarcaDaConta(d, ctx.org.scope, targetFile() === TASKS_FILE); // 0.29.1
const inBoard = (t) => isAll() || taskInBoardChip(t, selBoard() || { file: ctx.boardSel }); // M76: + inclui-tags do quadro
const shown = (t) => inBoard(t) && ctx.org.inScope(t); // chip do projeto + conta ativa (M76)
// M34: + filtro de período (Tudo = sem filtro). ctx.range é recalculado a cada desenho do quadro.
// Cartão criado ou movido nesta sessão continua na tela mesmo fora do período (senão "some" e parece que não gravou).
// A chave é quadro + título; a lista zera ao trocar de período.
const keyOf = (t) => `${t.board || TASKS_FILE}|${t.title}`;
const keep = (board, title) => { if (ctx.range && title) ctx.kept.add(`${board || TASKS_FILE}|${title}`); };
const visible = (t) => shown(t) && (cardInPeriod(t, ctx.range, todayIso()) || ctx.kept.has(keyOf(t)));
// save: false = só nesta abertura (atalho "daily" → Ontem não vira a preferência salva).
function setPeriod(period, weekOffset = 0, { save = true } = {}) {
  ctx.period = isPeriod(period) ? period : 'tudo';
  ctx.weekOffset = ctx.period === 'semana' ? weekOffset : 0;
  ctx.addingIn = null;
  ctx.showAllDone = false;
  ctx.kept.clear();
  if (save) ctx.api.config.set('kanbanPeriod', ctx.period).catch(() => { /* preferência: não é crítico */ });
  render();
}
// M76: o chip escolhido é guardado por conta (kanbanBoardPorConta).
const accountNow = () => document.body.dataset.account || 'pessoal';
async function saveBoardSel(sel) {
  try {
    const cur = (await ctx.api.config.get('kanbanBoardPorConta')) || {};
    await ctx.api.config.set('kanbanBoardPorConta', { pessoal: 'all', timenow: 'all', pmodev: 'all', ...cur, [accountNow()]: sel });
  } catch { /* preferência: não é crítico */ }
}
async function restoreBoardSel() {
  if (!ctx) return;
  let saved = null;
  try { saved = ((await ctx.api.config.get('kanbanBoardPorConta')) || {})[accountNow()]; } catch { saved = null; }
  if (!ctx) return;
  const ok = saved && (saved === ALL || boardsForScope(ctx.org.boards, ctx.org.scope).some((b) => b.file === saved));
  ctx.boardSel = ok ? saved : ALL;
}
function setBoard(sel) {
  ctx.boardSel = sel;
  ctx.addingIn = null;
  ctx.showAllDone = false;
  closeDetail();
  saveBoardSel(sel);
  render();
}

const todayIso = () => ctx.api.dates.toISO(ctx.api.dates.today());
const colTitle = (id) => COLUMNS.find((c) => c.id === id).title;
const fmtDay = (iso) => {
  const d = ctx.api.dates.fromISO(iso);
  return d ? `${d.getDate()} ${ctx.api.dates.MONTHS_SHORT[d.getMonth()]}` : iso;
};

async function run(action, okMsg) {
  try {
    await action();
    if (okMsg) ctx.api.ui.toast(okMsg, { type: 'ok' });
    return true;
  } catch (err) {
    ctx.api.ui.toast(err.message, { type: 'error' });
    ctx.org.reload();
    return false;
  }
}

// 0.29.1: grava e oferece Desfazer. Devolve o mesmo que run().
async function comDesfazer(action, msg) {
  let foto = null;
  const ok = await run(async () => { foto = await action(); });
  if (ok) oferecerDesfazer(ctx.api, ctx.org, foto, msg);
  return ok;
}

// Ações com as regras do spec 0.7 ---------------------------------------------------------------------
// 0.29: `el` (quando há) é riscado e sai depois da pergunta das subtarefas, nunca antes.
function completeCard(task, el = null) {
  return closeWithTrava(ctx.api, task, (opts) => concluir(el, () => comDesfazer(() => ctx.org.toggleTask(task, opts), 'Tarefa concluída.')));
}
async function reopen(task, action) {
  const ok = await run(action);
  if (ok) warnReopened(ctx.api, ctx.org, task);
  return ok;
}
// Mudar de coluna ou de lugar: entrar em Feito passa pela trava, sair passa pelo aviso.
// Devolve false se nada mudou (já estava ali, o André voltou atrás ou a gravação falhou).
const mesmoArquivo = (a, b) => (a.board || TASKS_FILE) === (b.board || TASKS_FILE);
async function moverCartao(task, column, index) {
  if (task.column === column && ctx.org.tasks.filter((t) => t.column === column && mesmoArquivo(t, task)).indexOf(task) === index) return false;
  keep(task.board, task.title); // M34: cartão movido continua na tela fora do período
  if (column !== 'feito' && task.done) return reopen(task, () => ctx.org.moveTask(task, column, index));
  if (column !== task.column && (column === 'on-hold' || column === 'em-espera')) return comDesfazer(() => ctx.org.moveTask(task, column, index), 'Tarefa adiada.');
  if (column !== 'feito' || task.done) return run(() => ctx.org.moveTask(task, column, index));
  let ok = false;
  await closeWithTrava(ctx.api, task, async (opts) => { ok = await comDesfazer(() => ctx.org.moveTask(task, column, index, opts), 'Tarefa concluída.'); });
  return ok;
}
// O arquivo pode ter sido relido com o cartão na mão: a tela ainda mostra os de antes, e vale o cartão de agora.
const deAgora = (task) => ctx.org.tasks.find((t) => (t.uid || t.key) === (task.uid || task.key));
// Posição no arquivo, entre os outros da mesma coluna dele, a partir dos que a tela mostra antes e depois do lugar.
function posicaoDe(task, column, antes, depois) {
  const vivos = (l) => l.map(deAgora).filter((t) => t && t !== task && t.column === column && mesmoArquivo(t, task));
  return posicaoReal(ctx.org.tasks.filter((t) => t.column === column && mesmoArquivo(t, task) && t !== task), vivos(antes), vivos(depois));
}

// Cartão (0.29.1, a partir do quadrado do AMOR): categoria e prazo no alto · título em até 3 linhas · até 3
// subtarefas abertas marcáveis · barra de progresso · embaixo só o que não apareceu acima.
function chips(task) {
  const out = [];
  const today = todayIso();
  const chip = (cls, text, title) => out.push(h('span', { class: `tk-chip ${cls}`, title: title || null, text }));
  if (task.startDate && task.startDate > today) chip('tk-start', `🛫 começa ${fmtDay(task.startDate)}`, `Início: ${fmtDay(task.startDate)}`);
  if (task.prio === 'alta') chip('tk-prio is-alta', '⏫', 'Prioridade alta');
  if (task.prio === 'baixa') chip('tk-prio is-baixa', '🔽', 'Prioridade baixa');
  if (task.star === today) chip('tk-star', '⭐ hoje', 'Prioridade de hoje');
  // M77: na timenow (e no Tudo), o selo diz o que foi para o PMO; na pmo.dev todo cartão já é do PMO
  if (ctx.org.scope !== 'pmo' && taskPmoMark(task)) chip('tk-pmo', 'PMO', 'Marcada para o PMO: aparece também na pmo.dev');
  if (task.logs && task.logs.length) chip('tk-logs', `💬 ${task.logs.length}`, 'Registros de acompanhamento');
  if (task.links && task.links.length) chip('tk-links', `🔗 ${task.links.length}`, `Vínculos: ${task.links.join(' · ')}`);
  // links do título antigo viram um chip "referência" (o texto todo fica na dica)
  const refs = taskTitleLinks(task);
  if (refs.length) chip('tk-ref-chip', refs.length === 1 ? `↗ ${refs[0].text}` : `↗ ${refs.length} referências`, refs.map((l) => l.link).join(' · '));
  // R3: no All, o nome do quadro de origem num chip discreto
  if (isAll()) chip(`tk-board-chip${task.boardCategory === 'timenow' ? ' is-tn' : ''}`, task.boardName || 'Geral', `Quadro: ${task.boardName || 'Geral'} (${task.board || TASKS_FILE})`);
  const pinSub = task.subtasks.find((x) => x.pin);
  if (!task.done && (task.pin || pinSub)) chip('tk-pin', '📌', pinSub ? `Na pílula: ${pinSub.title}` : 'Na pílula');
  return out;
}

function cardHead(task) {
  const due = task.done ? null : dueLabel(task.due, todayIso());
  if (!task.category && !due) return null;
  return h('div', { class: 'tk-card-head' },
    task.category ? h('span', { class: 'tk-cat', text: categoryLabel(task.category) }) : null,
    due ? h('span', { class: `tk-chip tk-due is-${due.tone}`, title: `Prazo: ${fmtDay(task.due)}`, text: due.text }) : null);
}

// Até 3 subtarefas abertas (as com prazo primeiro), marcáveis sem abrir o cartão, e a barra de progresso.
function cardSubs(task) {
  const r = resumoSubs(task.subtasks);
  if (!r.total) return null;
  const linha = (s) => {
    const n = numberLabel(s.i, task.numeracao), prazo = dueLabel(s.due, todayIso());
    return h('li', { class: 'tk-csub' },
      h('button', {
        class: 'tk-marca', type: 'button', title: 'Marcar como feita', 'aria-label': `Marcar "${s.title}" como feita`,
        onClick: (e) => { e.stopPropagation(); keep(task.board, task.title); comDesfazer(() => ctx.org.setSubtaskStatus(task, s.i, 'done'), 'Subtarefa concluída.'); },
      }),
      h('span', { class: 'tk-csub-text', title: s.title }, `${n ? `${n} ` : ''}${s.title}`,
      prazo ? h('span', { class: `tk-csub-due is-${prazo.tone}`, title: `Prazo: ${fmtDay(s.due)}`, text: ` · ${prazo.text}` }) : null));
  };
  return h('div', { class: 'tk-csubs-box' },
    r.mostrar.length ? h('ul', { class: 'tk-csubs' }, r.mostrar.map(linha), r.mais ? h('li', { class: 'tk-csub-mais', text: `mais ${r.mais}` }) : null) : null,
    h('div', { class: `tk-barra${r.parte === 1 ? ' is-full' : ''}`, title: `${r.feitas} de ${r.total} subtarefas feitas ou canceladas` },
      h('span', { class: 'tk-barra-trilho' }, h('i', { style: `width:${Math.round(r.parte * 100)}%` })),
      h('span', { class: 'tk-barra-n num', text: `${r.feitas}/${r.total}` })));
}

function card(task) {
  const late = task.due && !task.done && task.due < todayIso();
  const el = h('article', {
    class: `tk-card${late ? ' is-late' : ''}`, draggable: 'true', tabindex: '0', 'aria-label': taskName(task), dataset: { col: task.column, uid: task.uid || task.key },
    onClick: () => openDetail(ctx, task),
    onKeydown: (e) => { if (e.key === 'Enter' && e.target === el) openDetail(ctx, task); },
    onDragstart: (e) => {
      ctx.drag = task;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', task.key);
      requestAnimationFrame(() => el.classList.add('is-dragging'));
    },
    onDragend: () => { ctx.drag = null; clearDropMarkers(); el.classList.remove('is-dragging'); retomar(); },
  },
  cardHead(task),
  h('div', { class: 'tk-card-top' },
    h('button', {
      class: 'tk-check', type: 'button', title: 'Concluir', 'aria-label': `Concluir ${taskName(task)}`,
      onClick: (e) => { e.stopPropagation(); completeCard(task, el); },
    }),
    h('span', { class: 'tk-title', title: taskName(task), text: taskName(task) })),
  cardSubs(task),
  h('div', { class: 'tk-meta' }, chips(task)));
  if (task.category) el.style.setProperty('--cat', `var(--cat-${task.category})`);
  return el;
}

// Arrastar --------------------------------------------------------------------------------------
function clearDropMarkers() {
  for (const m of ctx.el.querySelectorAll('.tk-drop')) m.remove();
  for (const c of ctx.el.querySelectorAll('.is-over')) c.classList.remove('is-over');
}

function dropIndex(list, y) {
  const cards = [...list.querySelectorAll('.tk-card:not(.is-dragging)')];
  const i = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
  const n = i < 0 ? cards.length : i;
  const uids = cards.map((c) => ({ uid: c.dataset.uid }));
  return { before: cards[n] || null, antes: uids.slice(0, n), depois: uids.slice(n) };
}

function makeDropZone(zone, list, column) {
  zone.addEventListener('dragover', (e) => {
    if (!ctx.drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropMarkers();
    zone.classList.add('is-over');
    if (list) {
      const { before } = dropIndex(list, e.clientY);
      const marker = h('div', { class: 'tk-drop' });
      if (before) list.insertBefore(marker, before);
      else list.append(marker);
    }
  });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) clearDropMarkers(); });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    const task = ctx.drag && (deAgora(ctx.drag) || ctx.drag);
    const lugar = list && dropIndex(list, e.clientY);
    clearDropMarkers();
    ctx.drag = null;
    if (!task) return;
    // M18 + R3: a posição na tela conta só os cartões visíveis (filtro global e, no All, cartões de outros quadros).
    // Traduz para a posição real na coluna do ARQUIVO do cartão: conta só os do mesmo quadro.
    moverCartao(task, column, lugar ? posicaoDe(task, column, lugar.antes, lugar.depois) : 0);
    retomar(); // solto no mesmo lugar não grava nem redesenha
  });
}

// Quadro ----------------------------------------------------------------------------------------
// M103 (D18): o texto dos campos de adição rápida fica em ctx.novo ('quick' ou o id da coluna) e volta a cada redesenho do quadro.
const campoNovo = (k) => ctx.el.querySelector(`[data-novo="${k}"]`);
async function criarRapida(k, raw, criar) {
  // sai do campo antes de gravar: a própria gravação redesenha o quadro
  delete ctx.novo[k];
  const antes = campoNovo(k);
  if (antes) antes.value = '';
  const ok = await run(criar);
  if (!ctx) return;
  const input = campoNovo(k);
  if (!ok && !ctx.novo[k]) { // não gravou: o texto volta
    ctx.novo[k] = raw;
    if (input) input.value = raw;
  }
  if (input) input.focus();
}

// 0.29.1: datas em português. Antes de gravar, a linha embaixo do campo diz o que foi entendido;
// "Manter como escrevi" grava o texto sem ler data nem "!".
function entendido(k, inicial) {
  const box = h('p', { class: 'tk-entendi', 'aria-live': 'polite' });
  const ler = (raw) => ((ctx.literal || {})[k] ? parseTaskText(raw) : parseQuick(raw, ctx.api.dates.today()));
  const pintar = (raw) => {
    if (!raw.trim()) delete (ctx.literal || {})[k];
    const p = ler(raw), cru = parseTaskText(raw);
    const lido = parseQuick(raw, ctx.api.dates.today());
    const mudou = lido.title !== cru.title || lido.due !== cru.due || lido.prio !== cru.prio;
    const d = p.due ? ctx.api.dates.fromISO(p.due) : null;
    const partes = [
      d ? `prazo ${ctx.api.dates.WEEKDAYS_SHORT[d.getDay()]} ${fmtDay(p.due)}` : null,
      p.prio !== 'media' ? `prioridade ${p.prio}` : null,
      p.category ? categoryLabel(p.category) : null,
    ].filter(Boolean);
    box.hidden = !p.title || (!mudou && !partes.length);
    if (box.hidden) { box.replaceChildren(); return; }
    box.replaceChildren(
      h('span', {}, 'Vai criar: ', h('strong', { text: p.title }), partes.length ? ` · ${partes.join(' · ')}` : ''),
      mudou ? h('button', {
        class: 'tk-entendi-btn', type: 'button', text: (ctx.literal || {})[k] ? 'Ler a data' : 'Manter como escrevi',
        onClick: () => { ctx.literal = { ...ctx.literal, [k]: !(ctx.literal || {})[k] }; pintar(raw); campoNovo(k)?.focus(); },
      }) : '');
  };
  pintar(inicial);
  return { box, ler, pintar };
}

function quickAdd() {
  const antes = entendido('quick', ctx.novo.quick || '');
  const input = h('input', {
    class: 'input', type: 'text', 'aria-label': 'Nova tarefa', 'data-novo': 'quick', value: ctx.novo.quick || '',
    onInput: (e) => { ctx.novo.quick = e.target.value; antes.pintar(e.target.value); },
    placeholder: isAll() ? 'Nova tarefa no Geral… ex.: pagar boleto sexta ! #casa' : 'Nova tarefa… ex.: pagar boleto sexta ! #casa',
  });
  const add = async () => {
    const raw = input.value.trim();
    if (!raw) { input.focus(); return; }
    const p = antes.ler(raw);
    if (!p.title) { ctx.api.ui.toast('Escreva o título da tarefa.', { type: 'error' }); return; }
    keep(targetFile(), p.title); // M34: não some se estiver fora do período
    await criarRapida('quick', raw, () => ctx.org.addTask(daConta({ title: p.title, due: p.due, prio: p.prio, star: p.star, category: p.category, tags: p.tags }), 'para-fazer', Infinity, targetFile()));
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  // Várias linhas coladas no campo de uma linha viram a prévia do Colar lista.
  input.addEventListener('paste', (e) => {
    const texto = e.clipboardData?.getData('text') || '';
    if (texto.trim().split(/\r?\n/).filter((l) => l.trim()).length < 2) return;
    e.preventDefault();
    openColar(texto);
  });
  return h('div', { class: 'tk-quick-box' },
    h('div', { class: 'tk-quick' }, input,
      h('button', { class: 'btn btn-primary', type: 'button', onClick: add, text: 'Adicionar' }),
      h('button', { class: 'btn', type: 'button', onClick: () => openEditor(null), text: 'Com detalhes' }),
      h('button', { class: 'btn', type: 'button', onClick: () => openColar(''), text: 'Colar lista' })),
    antes.box);
}

// M9: o "Analisar o dia" saiu daqui na 0.18.0 (M36): fica só na aba Hoje, com as conversas de hoje.

// M8: campo rápido no topo de uma coluna (Enter cria ali, Esc cancela).
const TITLE_HINT = 60;
function columnQuickAdd(colId) {
  const input = h('input', {
    class: 'input tk-col-input', type: 'text', 'aria-label': `Nova tarefa em ${colTitle(colId)}`,
    placeholder: 'Título curto… ex.: ligar amanhã !', 'data-novo': colId, value: ctx.novo[colId] || '',
  });
  const antes = entendido(colId, ctx.novo[colId] || '');
  const hint = h('p', { class: 'small muted tk-col-hint', text: `Título curto (até ~${TITLE_HINT} caracteres). Detalhes vão em subtarefas/observações.` });
  hint.classList.toggle('is-warn', input.value.length > TITLE_HINT);
  input.addEventListener('input', () => { ctx.novo[colId] = input.value; hint.classList.toggle('is-warn', input.value.length > TITLE_HINT); antes.pintar(input.value); });
  const close = () => { delete ctx.novo[colId]; ctx.addingIn = null; render(); };
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Enter') return;
    const raw = input.value.trim();
    if (!raw) { close(); return; }
    const p = antes.ler(raw);
    if (!p.title) { ctx.api.ui.toast('Escreva o título da tarefa.', { type: 'error' }); return; }
    keep(targetFile(), p.title); // M34: não some se estiver fora do período
    // o campo continua aberto para a próxima (ctx.addingIn não muda)
    await criarRapida(colId, raw, () => ctx.org.addTask(daConta({ title: p.title, due: p.due, prio: p.prio, star: p.star, category: p.category, tags: p.tags }), colId, 0, targetFile()));
  });
  requestAnimationFrame(() => { const a = document.activeElement; if (!(a && a.dataset && a.dataset.novo)) input.focus(); }); // não tira o foco de quem digita na "Nova tarefa"
  return h('div', { class: 'tk-col-add' }, input, antes.box, hint);
}

// Arrastar colunas pelo cabeçalho: solta à esquerda/direita da coluna de destino.
function clearColMarkers() {
  for (const c of ctx.el.querySelectorAll('.is-col-before, .is-col-after, .is-col-dragging')) {
    c.classList.remove('is-col-before', 'is-col-after', 'is-col-dragging');
  }
}

function colSide(col, x) {
  const r = col.getBoundingClientRect();
  return x < r.left + r.width / 2 ? 'before' : 'after';
}

function makeColumnDraggable(col, head, colId) {
  head.draggable = true;
  head.title = 'Arraste para mudar a ordem das colunas';
  head.addEventListener('dragstart', (e) => {
    ctx.dragCol = colId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `col:${colId}`);
    requestAnimationFrame(() => col.classList.add('is-col-dragging'));
  });
  head.addEventListener('dragend', () => { ctx.dragCol = null; clearColMarkers(); retomar(); });
  col.addEventListener('dragover', (e) => {
    if (!ctx.dragCol || ctx.dragCol === colId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    for (const c of ctx.el.querySelectorAll('.is-col-before, .is-col-after')) c.classList.remove('is-col-before', 'is-col-after');
    col.classList.add(colSide(col, e.clientX) === 'before' ? 'is-col-before' : 'is-col-after');
  });
  col.addEventListener('drop', (e) => {
    const moving = ctx.dragCol;
    if (!moving) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.dragCol = null;
    clearColMarkers();
    if (moving === colId) return;
    const order = ctx.org.columnOrder(BOARD, ctx.boardSel).filter((id) => id !== moving);
    const at = order.indexOf(colId) + (colSide(col, e.clientX) === 'after' ? 1 : 0);
    const beforeId = order[at] || null;
    run(() => ctx.org.moveColumn(moving, beforeId, ctx.boardSel));
  });
}

function column(colId) {
  const tasks = ctx.org.tasks.filter((t) => t.column === colId && visible(t)); // quadro escolhido + filtro global (M18) + período (M34)
  const list = h('div', { class: 'tk-list' }, tasks.length ? tasks.map(card) : h('p', { class: 'tk-empty', text: ctx.range ? 'Nada no período' : 'Arraste uma tarefa para cá' }));
  const plus = h('button', {
    class: 'tk-col-plus', type: 'button', title: `Nova tarefa em ${colTitle(colId)}`, 'aria-label': `Nova tarefa em ${colTitle(colId)}`, text: '+',
    onClick: (e) => { e.stopPropagation(); ctx.addingIn = ctx.addingIn === colId ? null : colId; render(); },
  });
  plus.draggable = false;
  const head = h('header', { class: 'tk-col-head tk-col-grab' }, h('span', { class: 'tk-col-name', text: colTitle(colId) }),
    h('span', { class: 'tk-col-tools' }, h('span', { class: 'tk-count', text: String(tasks.length) }), plus));
  const col = h('section', { class: `tk-col is-col-${colId}`, dataset: { col: colId } }, head, ...(ctx.addingIn === colId ? [columnQuickAdd(colId)] : []), list);
  makeDropZone(col, list, colId);
  // No All a ordem das colunas é a do Geral e não muda por aqui (cada quadro tem a sua no próprio arquivo).
  if (!isAll()) makeColumnDraggable(col, head, colId);
  else head.classList.remove('tk-col-grab');
  return col;
}

// Feito: filtro Todos · Concluídos · Não feitos; cancelado aparece riscado e apagado, com ⊘.
const DONE_FILTERS = [['todos', 'Todos'], ['feitos', 'Concluídos'], ['nao', 'Não feitos']];
function doneSection() {
  const inCol = ctx.org.tasks.filter((t) => t.column === 'feito' && visible(t)); // M34: + período
  const f = ctx.doneFilter;
  const all = inCol.filter((t) => f === 'todos' || (f === 'nao' ? t.cancelled : !t.cancelled));
  const doneShown = ctx.showAllDone ? all : all.slice(0, DONE_PREVIEW);
  const nNao = inCol.filter((t) => t.cancelled).length;
  const seg = h('div', { class: 'seg tk-done-filter', role: 'radiogroup', 'aria-label': 'Mostrar em Feito' },
    DONE_FILTERS.map(([id, label]) => h('button', {
      class: `seg-btn${f === id ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(f === id),
      text: id === 'todos' ? label : `${label} ${id === 'nao' ? nNao : inCol.length - nNao}`,
      onClick: () => { ctx.doneFilter = id; ctx.showAllDone = false; render(); },
    })));
  const sec = h('section', { class: 'tk-done' },
    h('header', { class: 'tk-col-head' },
      h('span', { class: 'tk-col-name', text: 'Feito' }), h('span', { class: 'tk-count', text: String(inCol.length) }),
      seg,
      all.length > DONE_PREVIEW
        ? h('button', { class: 'btn btn-ghost tk-more', type: 'button', text: ctx.showAllDone ? 'Mostrar menos' : `Mostrar todas (${all.length})`, onClick: () => { ctx.showAllDone = !ctx.showAllDone; render(); } })
        : null),
    doneShown.length
      ? h('ul', { class: 'tk-done-list' }, doneShown.map((t) => h('li', { class: `tk-done-row${t.cancelled ? ' is-cancelled' : ''}`, dataset: { uid: t.uid || t.key }, onClick: () => openDetail(ctx, t) },
        h('button', {
          class: `tk-check is-done${t.cancelled ? ' is-cancel' : ''}`, type: 'button', title: 'Reabrir', 'aria-label': `Reabrir ${taskName(t)}`,
          onClick: (e) => { e.stopPropagation(); reopen(t, () => ctx.org.toggleTask(t)); },
        }),
        h('span', { class: 'tk-title', text: taskName(t) }),
        isAll() ? h('span', { class: `tk-chip tk-board-chip${t.boardCategory === 'timenow' ? ' is-tn' : ''}`, text: t.boardName || 'Geral' }) : null,
        t.cancelled ? h('span', { class: 'tk-chip tk-cancel', text: '⊘ não feito' }) : null,
        (t.cancelled ? t.cancelDate : t.doneDate) ? h('span', { class: 'small muted', text: fmtDay(t.cancelled ? t.cancelDate : t.doneDate) }) : null)))
      : h('p', { class: 'tk-empty', text: f === 'nao' ? 'Nenhum cartão cancelado.' : 'Arraste para cá o que terminou' }));
  makeDropZone(sec, null, 'feito');
  return sec;
}

// Redesenhar troca os nós: com um cartão na mão, espera ele ser solto.
const naMao = () => !!(ctx.drag || ctx.dragCol);
function retomar() { if (ctx && ctx.pendente && !naMao()) render(); }

// Seletor de quadros (R3): "All · Geral · <quadros> · + Novo quadro", em pílulas (seg) como o resto do IRON.
// Se as pílulas não couberem na largura, viram um menu (select) com o mesmo conteúdo.
function boardPicker() {
  const boards = ctx.org.boards;
  const openIn = (file) => ctx.org.tasks.filter((t) => !t.done && ctx.org.inScope(t) && (file === ALL || t.board === file)).length;
  const items = [{ id: ALL, label: 'Sem filtro', title: 'Todos os projetos da conta juntos' },
    ...boardsForScope(boards, ctx.org.scope).map((b) => ({ id: b.file, label: b.nome, title: `${b.nome} · ${b.categoria === 'timenow' ? 'timenow' : 'pessoal'} · ${b.file}`, tn: b.categoria === 'timenow' }))];
  const newBtn = h('button', { class: 'btn btn-ghost tk-board-new', type: 'button', text: '+ Novo quadro', title: 'Criar um quadro em wiki/Kanban', onClick: openNewBoard });
  const seg = h('div', { class: 'seg tk-boards', role: 'radiogroup', 'aria-label': 'Quadro' },
    items.map((it) => h('button', {
      class: `seg-btn tk-board-btn${ctx.boardSel === it.id ? ' is-on' : ''}${it.tn ? ' is-tn' : ''}`, type: 'button', role: 'radio',
      'aria-checked': String(ctx.boardSel === it.id), title: it.title,
      onClick: () => { if (ctx.boardSel !== it.id) setBoard(it.id); },
    }, it.tn ? h('span', { class: 'tk-board-dot', 'aria-hidden': 'true' }) : null, h('span', { class: 'tk-board-name', text: it.label }),
    h('span', { class: 'tk-board-n num', text: String(openIn(it.id)) }))));
  const menu = h('select', {
    class: 'input tk-boards-menu', 'aria-label': 'Quadro',
    onChange: (e) => setBoard(e.target.value),
  }, items.map((it) => h('option', { value: it.id, selected: ctx.boardSel === it.id ? true : null, text: `${it.label} (${openIn(it.id)})` })));
  const cur = selBoard();
  const editBtn = cur && !cur.geral ? h('button', {
    class: 'btn btn-ghost tk-board-edit', type: 'button', text: '✎ Editar quadro', title: `Renomear, mudar categoria/numeração ou excluir "${cur.nome}"`,
    onClick: () => openEditBoard(cur),
  }) : null;
  const wrap = h('div', { class: 'tk-boardbar' }, seg, editBtn, newBtn);
  // Mede depois de entrar na tela (sem polling): não coube → troca pelas mesmas opções num menu.
  requestAnimationFrame(() => {
    if (!wrap.isConnected) return;
    if (seg.scrollWidth > seg.clientWidth + 1 || wrap.scrollWidth > wrap.clientWidth + 1) seg.replaceWith(menu);
  });
  return wrap;
}

function renderBoard() {
  ctx.pendente = naMao();
  if (ctx.pendente) return;
  const sel = selBoard();
  if (!isAll() && !sel) ctx.boardSel = ALL; // quadro sumiu (apagado ou renomeado por fora)
  ctx.range = currentRange(ctx); // M34: null = Tudo
  const open = ctx.org.tasks.filter((t) => !t.done && visible(t)).length;
  const where = isAll() ? `${ctx.org.boards.length} ${ctx.org.boards.length === 1 ? 'quadro' : 'quadros'}` : sel.file;
  const layer = ctx.el.querySelector(':scope > .tk-detail-layer'); // o detalhe aberto fica por cima do quadro
  const kids = [ // replaceChildren(null) viraria o texto "null"
    h('header', { class: 'tk-head' },
      h('h1', { class: 'display', text: 'Kanban' }),
      h('span', { class: 'small muted', text: `${open} ${open === 1 ? 'aberta' : 'abertas'}${ctx.range ? ' no período' : ''} · ${where}` })),
    boardPicker(),
    h('div', { class: 'tk-tools' }, periodBar(ctx, setPeriod)),
    sel && sel.projeto ? h('p', { class: 'small muted tk-board-proj' }, 'Projeto: ',
      h('button', { class: 'tk-inline-link', type: 'button', text: sel.projeto, title: `Abrir ${sel.projeto} no Obsidian`, onClick: () => openLink(ctx.api, sel.projeto) })) : null,
    periodSummaryView(ctx, {
      run, comDesfazer, completeCard, shownTask: shown, rerender: render,
      openDetail: (t) => openDetail(ctx, t),
    }),
    quickAdd(),
    h('div', { class: 'tk-board' }, ctx.org.columnOrder(BOARD, isAll() ? TASKS_FILE : ctx.boardSel).map(column)),
    doneSection(),
  ].filter(Boolean);
  // M103 (D18): quem estava digitando num campo de adição rápida continua nele, com o cursor no lugar.
  const ativo = document.activeElement;
  const digitando = ativo && ativo.dataset && ativo.dataset.novo && ctx.el.contains(ativo)
    ? { k: ativo.dataset.novo, de: ativo.selectionStart, ate: ativo.selectionEnd } : null;
  // 0.19.1: com o detalhe aberto, troca só o quadro por baixo e deixa a camada no lugar. Antes ela saía e voltava ao
  // documento a cada redesenho do quadro (toda gravação, agora também a automática): o campo em foco perdia o foco e o
  // clique em curso no menu ⋯ ("Comentar") se perdia.
  if (layer) {
    for (const n of [...ctx.el.childNodes]) if (n !== layer) n.remove();
    layer.before(...kids);
  } else ctx.el.replaceChildren(...kids);
  const campo = digitando && campoNovo(digitando.k);
  if (campo) {
    campo.focus();
    if (campo.setSelectionRange) campo.setSelectionRange(digitando.de, digitando.ate);
  }
  // M34: o resumo mostra "✓ Fui" só depois do início; redesenha no próximo início/fim de compromisso de hoje
  // (um timer até a hora certa, não é polling).
  clearTimeout(ctx.startTimer);
  if (ctx.range) {
    const t = todayIso();
    const ms = msToNextChange(ctx.org.appointments(t, t));
    if (ms !== null) ctx.startTimer = setTimeout(() => { if (ctx && ctx.view === 'board') render(); }, ms);
  }
}

// + Novo quadro (R3): formulário dentro do painel. Nome, categoria (pessoal | timenow), projeto (mesmo seletor
// de vínculo do cartão, só a nota) e numeração das subtarefas. Cria wiki/Kanban/<Nome sem acento>.md pelo modelo.
function openNewBoard() {
  closeDetail();
  ctx.view = 'new-board';
  ctx.newBoard = { nome: '', categoria: ctx.org.scope !== 'pessoal' ? 'timenow' : 'pessoal', projeto: null, numeracao: 'numero' };
  render();
}
// M43: excluir quadro. A nota vai para a Lixeira do Windows, com os cartões dentro (dá para recuperar de lá).
async function deleteBoard(file) {
  const b = ctx.org.boards.find((x) => x.file === file);
  if (!b) return;
  const cards = ctx.org.tasks.filter((t) => t.board === file);
  const open = cards.filter((t) => !t.done).length;
  const yes = await ctx.api.ui.confirm({
    title: `Excluir o quadro "${b.nome}"?`,
    message: cards.length
      ? `O arquivo ${file} vai para a Lixeira do Windows com ${cards.length} ${cards.length === 1 ? 'cartão' : 'cartões'} (${open} ${open === 1 ? 'aberto' : 'abertos'}). Para manter algum, use "Mover para quadro…" no cartão antes.`
      : `O arquivo ${file} (sem cartões) vai para a Lixeira do Windows.`,
    confirmLabel: 'Excluir quadro', danger: true,
  });
  if (!yes || !ctx) return;
  try {
    await ctx.org.deleteBoard(file);
    ctx.api.ui.toast(`Quadro "${b.nome}" foi para a Lixeira.`, { type: 'ok' });
    ctx.view = 'board';
    ctx.newBoard = null;
    setBoard(ALL);
  } catch (err) { ctx.api.ui.toast(err.message, { type: 'error' }); }
}
// M43: editar o quadro escolhido (mesmo formulário; excluir fica no rodapé).
function openEditBoard(b) {
  closeDetail();
  ctx.view = 'new-board';
  ctx.newBoard = { nome: b.nome, categoria: b.categoria === 'timenow' ? 'timenow' : 'pessoal', projeto: b.projeto || null, numeracao: b.numeracao || 'nenhuma', editFile: b.file };
  render();
}

function renderNewBoard() {
  const nb = ctx.newBoard;
  const aoAbrir = JSON.stringify(nb);
  ctx.mudou = () => JSON.stringify(nb) !== aoAbrir; // M103 (D11)
  const back = () => { ctx.view = 'board'; ctx.newBoard = null; render(); };
  const fileHint = h('small', { class: 'muted mono tk-nb-file' });
  const editing = !!nb.editFile;
  const showFile = () => {
    fileHint.textContent = editing ? `Arquivo: ${nb.editFile} (o nome do arquivo não muda, para não quebrar links)` : `Arquivo: ${KANBAN_DIR}/${boardFileName(nb.nome || 'Quadro')}`;
  };
  const name = h('input', {
    class: 'input', type: 'text', value: nb.nome, placeholder: 'Ex.: BPMS · Canal de chamados', 'aria-label': 'Nome do quadro', maxlength: '80',
    onInput: (e) => { nb.nome = e.target.value; showFile(); },
  });
  showFile();
  const segOf = (label, opts, key) => {
    const box = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
    const draw = () => box.replaceChildren(...opts.map(([v, text]) => h('button', {
      class: `seg-btn${nb[key] === v ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(nb[key] === v), text,
      onClick: () => { nb[key] = v; draw(); },
    })));
    draw();
    return box;
  };
  const projBox = h('div', { class: 'tk-d-links' });
  const drawProj = () => projBox.replaceChildren(...[
    nb.projeto ? h('span', { class: 'tk-link-pill' },
      h('span', { class: 'tk-link-open', text: linkLabel(nb.projeto) }),
      h('button', { class: 'tk-link-x', type: 'button', title: 'Tirar o projeto', 'aria-label': 'Tirar o projeto', text: '×', onClick: () => { nb.projeto = null; drawProj(); } })) : null,
    h('button', {
      class: 'btn btn-ghost tk-d-addlink', type: 'button', text: nb.projeto ? 'Trocar' : '+ Escolher nota',
      onClick: async () => {
        const link = await pickLink(ctx.api, form, { existing: nb.projeto ? [nb.projeto] : [] });
        if (link && ctx && ctx.newBoard === nb) { nb.projeto = link.split('#')[0]; drawProj(); }
      },
    })].filter(Boolean));
  drawProj();
  let busy = false;
  const create = async () => {
    if (busy) return;
    const nome = nb.nome.replace(/\s+/g, ' ').trim();
    if (!nome) { ctx.api.ui.toast('Dê um nome ao quadro.', { type: 'error' }); name.focus(); return; }
    if (ctx.org.boards.some((b) => b.file !== nb.editFile && b.nome.toLowerCase() === nome.toLowerCase())) {
      ctx.api.ui.toast(`Já existe um quadro chamado "${nome}".`, { type: 'error' }); name.focus(); return;
    }
    busy = true;
    if (editing) {
      try {
        await ctx.org.updateBoard(nb.editFile, { ...nb, nome });
        ctx.api.ui.toast(`Quadro "${nome}" salvo.`, { type: 'ok' });
        ctx.view = 'board';
        ctx.newBoard = null;
        setBoard(nb.editFile);
      } catch (err) {
        busy = false;
        ctx.api.ui.toast(err.message, { type: 'error' });
      }
      return;
    }
    try {
      const rel = await ctx.org.createBoard({ ...nb, nome });
      ctx.api.ui.toast(`Quadro "${nome}" criado em ${rel}.`, { type: 'ok' });
      ctx.view = 'board';
      ctx.newBoard = null;
      setBoard(rel);
    } catch (err) {
      busy = false;
      ctx.api.ui.toast(err.message, { type: 'error' });
    }
  };
  const form = h('form', { class: 'tk-editor tk-newboard card', onSubmit: (e) => { e.preventDefault(); create(); } },
    h('header', { class: 'tk-editor-head' },
      h('span', { class: 'tk-eyebrow', text: editing ? `Kanban · ${nb.editFile}` : 'Kanban · quadro novo' }),
      h('h1', { class: 'display', text: editing ? 'Editar quadro' : 'Novo quadro' })),
    field('Nome', name),
    fileHint,
    h('div', { class: 'tk-row' },
      h('div', { class: 'field' }, h('span', { text: 'Categoria (filtro All · Pessoal · timenow)' }), segOf('Categoria', [['pessoal', 'Pessoal'], ['timenow', 'timenow']], 'categoria')),
      h('div', { class: 'field' }, h('span', { text: 'Numeração das subtarefas' }), segOf('Numeração', [['numero', '1, 2, 3'], ['letra', 'a, b, c'], ['nenhuma', 'Nenhuma']], 'numeracao'))),
    h('div', { class: 'field' }, h('span', { text: 'Projeto (opcional): nota do cofre' }), projBox),
    h('p', { class: 'small muted', text: 'Cartão sem tag segue a categoria do quadro no filtro global. A numeração só aparece na tela; nada é gravado no texto.' }),
    h('footer', { class: 'tk-editor-foot' },
      editing ? h('button', { class: 'btn btn-danger', type: 'button', text: 'Excluir quadro', onClick: () => deleteBoard(nb.editFile) }) : h('span'),
      h('div', { class: 'tk-editor-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancelar', onClick: back }),
        h('button', { class: 'btn btn-primary', type: 'submit', text: editing ? 'Salvar' : 'Criar quadro' }))));
  form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !form.querySelector('.lk-layer')) { e.preventDefault(); back(); } });
  ctx.el.replaceChildren(form);
  name.focus();
}

// Editor ----------------------------------------------------------------------------------------
function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { text: label }), control, hint ? h('small', { class: 'muted', text: hint }) : null);
}

function select(options, value) {
  return h('select', { class: 'input' }, options.map(([v, label]) => h('option', { value: v, selected: v === value ? true : null, text: label })));
}

// 0.29.1: Colar lista (colar.js). Nada é gravado sem "Criar".
function openColar(texto) {
  closeDetail();
  ctx.view = 'colar';
  ctx.colar = { texto: String(texto || '').slice(0, 12000), itens: null, lendo: false, erro: '' };
  render();
}
function renderColar() {
  const st = ctx.colar;
  ctx.mudou = () => !!(st.texto.trim() || st.itens); // M103 (D11)
  const voltar = () => { ctx.view = 'board'; ctx.colar = null; ctx.mudou = () => false; render(); };
  ctx.el.replaceChildren(telaColar(st, {
    api: ctx.api, voltar,
    vivo: () => !!ctx && ctx.colar === st,
    desenhar: () => render(),
    criar: async (lista) => {
      const file = targetFile();
      for (const d of lista) keep(file, d.title);
      try {
        const foto = await ctx.org.addTasks(lista.map(daConta), 'para-fazer', file);
        oferecerDesfazer(ctx.api, ctx.org, foto, lista.length === 1 ? '1 tarefa criada.' : `${lista.length} tarefas criadas.`);
        if (ctx && ctx.colar === st) voltar();
      } catch (err) {
        ctx.api.ui.toast(err.message, { type: 'error' });
        if (ctx && ctx.colar === st) render();
      }
    },
  }));
}

function openEditor(task) {
  ctx.view = 'edit';
  ctx.editing = task;
  render();
}

function closeEditor() {
  ctx.view = 'board';
  ctx.editing = null;
  render();
}

function renderEditor() {
  const task = ctx.editing;
  const today = todayIso();
  const title = h('input', { class: 'input', type: 'text', value: task ? task.title : '', placeholder: 'O que precisa ser feito?' });
  const col = select(COLUMNS.map((c) => [c.id, c.title]), task ? task.column : 'para-fazer');
  const due = h('input', { class: 'input', type: 'date', value: task && task.due ? task.due : '' });
  const cat = select([['', 'Sem categoria'], ...CATEGORIES.map((c) => [c.id, c.label])], task && task.category ? task.category : '');
  // R3: quadro do cartão novo (padrão: o aberto; no All, o Geral). Cartão existente não troca de quadro por aqui.
  const boardSelect = select(ctx.org.boards.map((b) => [b.file, b.nome]), task ? (task.board || TASKS_FILE) : targetFile());
  if (task) boardSelect.disabled = true;

  let prio = task ? task.prio : 'media';
  const prioBox = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Prioridade' });
  const drawPrio = () => prioBox.replaceChildren(...[['alta', 'Alta'], ['media', 'Média'], ['baixa', 'Baixa']].map(([v, label]) => h('button', {
    class: `seg-btn${prio === v ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(prio === v), text: label,
    onClick: () => { prio = v; drawPrio(); },
  })));
  drawPrio();

  const starCb = h('input', { type: 'checkbox', checked: task && task.star === today ? true : null });
  const star = h('label', { class: 'switch' }, starCb, h('span', { class: 'track' }), h('span', { text: '★ Prioridade de hoje (até 3 por dia)' }));

  // 0.21 📌: vários itens podem ter 📌 (cartão ou subtarefa); a pílula mostra os 2 de prazo mais próximo (M67). Aqui é estado local.
  let pinCard = !!(task && task.pin);
  const pinCb = h('input', { type: 'checkbox', checked: pinCard ? true : null, onChange: (e) => { pinCard = e.target.checked; } });
  const pinSwitch = h('label', { class: 'switch' }, pinCb, h('span', { class: 'track' }), h('span', { text: '📌 Mostrar na pílula (aparecem as 2 de prazo mais próximo)' }));

  // orig = a subtarefa lida do arquivo: ao salvar, só o que mudou é regravado (comentários vão junto).
  const subs = task ? task.subtasks.map((s) => ({ orig: s, title: s.title, status: s.status, pin: s.pin, newComments: [] })) : [];
  const subList = h('div', { class: 'tk-subs' });
  const subComment = async (s) => {
    const r = await ctx.api.ui.choose({
      title: 'Comentário da subtarefa', message: s.title || 'Subtarefa nova',
      input: { placeholder: 'Escreva o comentário', label: 'Comentário' },
      options: [{ id: 'back', label: 'Voltar', cancel: true }, { id: 'ok', label: 'Adicionar', primary: true }],
    });
    if (r && r.value) { s.newComments.push(r.value); drawSubs(); }
  };
  const subCancel = async (s) => {
    const r = await askCancel(ctx.api, { sub: s });
    if (!r) return;
    s.status = 'cancelled';
    if (r.reason) s.newComments.push(`Motivo: ${r.reason}`);
    drawSubs();
  };
  const drawSubs = () => subList.replaceChildren(...subs.map((s, i) => {
    const comments = [...(s.orig ? s.orig.comments : []), ...s.newComments];
    const cancelled = s.status === 'cancelled';
    return h('div', { class: `tk-sub-wrap${cancelled ? ' is-cancelled' : ''}` },
      h('div', { class: 'tk-sub' },
        h('input', {
          type: 'checkbox', checked: s.status === 'done' ? true : null, 'aria-label': 'Feita', disabled: cancelled ? true : null,
          onChange: (e) => { s.status = e.target.checked ? 'done' : 'open'; },
        }),
        h('input', { class: 'input', type: 'text', value: s.title, placeholder: 'Subtarefa', onInput: (e) => { s.title = e.target.value; } }),
        cancelled
          ? h('button', { class: 'btn btn-ghost tk-sub-btn', type: 'button', title: 'Voltar a subtarefa para aberta', text: 'Reabrir', onClick: () => { s.status = 'open'; drawSubs(); } })
          : h('button', { class: 'icon-btn', type: 'button', title: 'Não vou fazer (cancelar subtarefa)', 'aria-label': 'Cancelar subtarefa', text: '⊘', onClick: () => subCancel(s) }),
        h('button', {
          class: `icon-btn tk-sub-pin${s.pin ? ' is-on' : ''}`, type: 'button', title: s.pin ? 'Tirar da pílula' : 'Mostrar na pílula', 'aria-pressed': String(!!s.pin), text: '📌',
          onClick: () => { s.pin = !s.pin; drawSubs(); },
        }),
        h('button', { class: 'icon-btn tk-sub-com', type: 'button', title: 'Comentar', 'aria-label': 'Comentar subtarefa', text: comments.length ? `💬${comments.length}` : '💬', onClick: () => subComment(s) }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Tirar', 'aria-label': 'Tirar subtarefa', text: '×', onClick: () => { subs.splice(i, 1); drawSubs(); } })),
      comments.length ? h('ul', { class: 'tk-sub-comments' }, comments.map((c) => h('li', { class: 'small muted', text: c }))) : null);
  }));
  drawSubs();
  const addSub = h('button', {
    class: 'btn btn-ghost', type: 'button', text: '+ Subtarefa',
    onClick: () => { subs.push({ status: 'open', title: '' }); drawSubs(); subList.querySelector('.tk-sub:last-child .input').focus(); },
  });
  const notes = h('textarea', { class: 'input tk-notes', rows: '3', placeholder: 'Uma observação por linha. A 1ª aparece no cartão (aceita [[links]])' });
  notes.value = task ? task.notes.join('\n') : '';
  const estado = () => JSON.stringify([title.value, col.value, due.value, cat.value, boardSelect.value, prio, starCb.checked, pinCard,
    subs.map((s) => [s.title, s.status, !!s.pin, s.newComments]), notes.value]);
  const aoAbrir = estado();
  ctx.mudou = () => estado() !== aoAbrir; // M103 (D11)

  const save = umaVez(async () => { // M103 (D24)
    const t = title.value.trim();
    if (!t) { ctx.api.ui.toast('Escreva o título da tarefa.', { type: 'error' }); title.focus(); return; }
    const wantStar = starCb.checked;
    if (wantStar && !(task && task.star === today) && starredOn(ctx.org.tasks, today).length >= MAX_STARS) {
      ctx.api.ui.toast(`Já há ${MAX_STARS} prioridades hoje. Tire uma antes.`, { type: 'error' });
      return;
    }
    const obs = notes.value.split('\n').map((x) => x.trim()).filter(Boolean);
    // M103 (D6): o cartão pode ter mudado no arquivo com o editor aberto (skill tarefas, Obsidian).
    const agora = task && ctx.org.tasks.find((x) => x.uid === task.uid);
    if (agora && !(await perguntarConflito(ctx.api.ui, mesclarCartao(task, { notes: obs }, agora).conflitos, { notes: 'observações' }))) return;
    if (!ctx) return;
    const column = col.value;
    const kept = subs.filter((s) => s.title.trim());
    // Trava: entrar em Feito com subtarefa aberta pergunta antes (Concluir todas · Cancelar as abertas · Voltar).
    if (column === 'feito' && !(task && task.done)) {
      const open = kept.filter((s) => s.status === 'open');
      let mode = null;
      const go = await closeWithTrava(ctx.api, task || { title: t, subtasks: [] }, async (opts) => { mode = opts ? opts.closeMode : null; }, open.length);
      if (!go) return;
      for (const s of open) if (mode) s.status = mode === 'cancel' ? 'cancelled' : 'done';
    }
    const data = {
      title: t,
      due: due.value || null,
      prio,
      // ⭐ de outro dia não aparece no editor: fica como está se o André não mexeu no interruptor
      star: wantStar ? today : (task && task.star && task.star !== today ? task.star : null),
      pin: pinCard,
      category: cat.value || null,
      tags: task ? task.tags : [],
      subtasks: kept,
      notes: obs,
    };
    const ok = await run(async () => {
      if (task) { keep(task.board, data.title); await ctx.org.saveTask(task, data, column, { abriu: task }); return; }
      keep(boardSelect.value, data.title); // M34
      await ctx.org.addTask({ ...data, doneDate: column === 'feito' ? today : null }, column, column === 'feito' ? 0 : Infinity, boardSelect.value);
    }, task ? 'Tarefa salva.' : 'Tarefa criada.');
    if (ok) closeEditor();
  });

  // "Não vou fazer": cancela o cartão (e as subtarefas abertas) e leva para Feito. Edições não salvas ficam de fora.
  const cancelCard = async () => {
    const r = await askCancel(ctx.api, { task });
    if (!r) return;
    if (await comDesfazer(() => ctx.org.cancelTask(task, r.reason), 'Cartão cancelado (não vou fazer).')) closeEditor();
  };

  // Vínculos 🔗 e registros 💬: só leitura nesta versão (o seletor e a linha do tempo vêm no detalhe do cartão).
  const extras = task && (task.links.length || task.logs.length)
    ? h('div', { class: 'field tk-extras' },
      task.links.length ? h('p', { class: 'small' }, h('strong', { text: '🔗 Vínculos: ' }), task.links.join(' · ')) : null,
      task.logs.length ? h('ul', { class: 'tk-logs' }, [...task.logs].reverse().map((g) => h('li', { class: 'small' },
        h('span', { class: 'muted mono', text: `${g.date.split('-').reverse().slice(0, 2).join('/')} ${g.time} · ${g.author} · ` }),
        h('span', { class: 'tk-chip', text: g.type }), ` ${g.text}`))) : null)
    : null;

  const remove = async () => {
    const yes = await ctx.api.ui.confirm({
      title: 'Apagar esta tarefa?', message: `"${task.title}" sai do arquivo do quadro, junto com as subtarefas.`, confirmLabel: 'Apagar', danger: true,
    });
    if (yes && await comDesfazer(() => ctx.org.removeTask(task), 'Tarefa apagada.')) closeEditor();
  };

  ctx.el.replaceChildren(h('form', { class: 'tk-editor card', onSubmit: (e) => { e.preventDefault(); save(); } },
    h('header', { class: 'tk-editor-head' }, h('h1', { class: 'display', text: task ? 'Editar tarefa' : 'Nova tarefa' })),
    field('Título', title),
    h('div', { class: 'tk-row' }, field('Quadro', boardSelect), field('Coluna', col), field('Prazo', due), field('Categoria', cat)),
    field('Prioridade', prioBox),
    star,
    pinSwitch,
    h('div', { class: 'field' }, h('span', { text: 'Subtarefas' }), subList, addSub),
    field('Observações · a 1ª linha é a descrição do cartão', notes),
    extras,
    h('footer', { class: 'tk-editor-foot' },
      task ? h('div', { class: 'tk-editor-actions' },
        h('button', { class: 'btn btn-danger', type: 'button', text: 'Apagar', onClick: remove }),
        task.cancelled ? null : h('button', { class: 'btn btn-ghost', type: 'button', text: '⊘ Não vou fazer', title: 'Cancelar o cartão (vai para Feito, riscado)', onClick: cancelCard }))
        : h('span'),
      h('div', { class: 'tk-editor-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancelar', onClick: closeEditor }),
        h('button', { class: 'btn btn-primary', type: 'submit', text: 'Salvar' })))));
  title.focus();
}

async function takeOpenRequest() {
  if (!ctx) return;
  const req = ctx.org.takeOpenRequest();
  if (!req) return;
  const achar = () => {
    const same = ctx.org.tasks.filter((t) => t.title === req.title && (!req.board || t.board === req.board));
    return same.find((t) => !t.done) || same[0];
  };
  let hit = achar();
  if (!hit) return;
  // M103 (D11): formulário aberto com mudança não salva: pergunta antes de trocar pelo cartão pedido.
  if (ctx.view !== 'board' && ctx.mudou()) {
    const yes = await ctx.api.ui.confirm({ title: 'Descartar as mudanças?', message: `O que você escreveu aqui no Kanban não foi salvo. Descartar e abrir "${taskName(hit)}"?`, confirmLabel: 'Descartar', danger: true });
    if (!yes || !ctx) return;
    hit = achar(); // o quadro pode ter sido relido enquanto a pergunta estava aberta
    if (!hit) return;
  }
  if (ctx.view !== 'board') { ctx.view = 'board'; ctx.editing = null; ctx.newBoard = null; }
  if (!inBoard(hit)) { ctx.boardSel = ALL; } // o cartão é de outro quadro: abre o All para ele aparecer
  render();
  openDetail(ctx, hit);
}

// M34: pedido de período (ex.: atalho "Daily" → Ontem). Devolve true se trocou (e já redesenhou).
function takePeriodRequest() {
  if (!ctx) return false;
  const p = ctx.org.takePeriodRequest();
  if (!isPeriod(p)) return false;
  // Editor ou quadro novo aberto: não descarta o que está sendo digitado; o pedido fica para quando voltar ao quadro.
  if (ctx.view !== 'board') { ctx.org.requestPeriod(p); return false; }
  ctx.summaryOpen = true;
  setPeriod(p, 0, { save: false }); // só nesta abertura: não vira a preferência salva
  return true;
}

function render() {
  if (!ctx) return;
  if (ctx.view === 'board' && takePeriodRequest()) return; // pedido pendente (atalho daily): setPeriod já redesenhou
  if (ctx.view === 'edit') renderEditor();
  else if (ctx.view === 'new-board') renderNewBoard();
  else if (ctx.view === 'colar') renderColar();
  else renderBoard();
}

export default {
  id: 'tarefas', // id interno continua "tarefas" (modules.json, lastTab, atalhos); o nome na tela é Kanban (0.7)
  title: 'Kanban',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="9.5" y="4" width="5" height="11" rx="1.5"/><rect x="16" y="4" width="5" height="7" rx="1.5"/></svg>',

  // M34: a bolinha da antiga aba Daily passa para o Kanban (mesmo número; zera com a nota da daily de hoje).
  watch(api, setBadge) { watchBadge(api, setBadge); },

  async mount(el, api) {
    const org = organizer(api);
    ctx = {
      api, el, org, view: 'board', editing: null, newBoard: null, boardSel: ALL, drag: null, dragCol: null, addingIn: null, showAllDone: false, doneFilter: 'todos', offs: [],
      period: 'tudo', weekOffset: 0, range: null, summaryOpen: true, dailySaved: false, kept: new Set(), startTimer: null, // M34
      pendente: false, // 0.29: redesenho adiado enquanto há cartão na mão
      novo: {}, mudou: () => false, // M103: texto da adição rápida · o formulário aberto tem mudança não salva?
    };
    el.replaceChildren(h('p', { class: 'muted', text: 'Lendo os quadros…' }));
    await org.ready();
    await restoreBoardSel(); // M76: o projeto escolhido nesta conta
    const onAccount = () => { restoreBoardSel().then(() => { if (ctx && ctx.view === 'board') { closeDetail(); render(); } }); }; // M103 (D11): editor aberto fica como está
    window.addEventListener('iron:account', onAccount);
    ctx.offs.push(() => window.removeEventListener('iron:account', onAccount));
    try { const p = await api.config.get('kanbanPeriod'); if (isPeriod(p)) ctx.period = p; } catch { /* padrão: Tudo */ }
    const todayStr = () => api.dates.toISO(api.dates.today());
    ctx.dailySaved = await dailySaved(api, todayStr());
    ctx.offs.push(org.subscribe(() => { if (ctx && ctx.view === 'board') render(); refreshDetail(); }));
    ctx.offs.push(api.dates.onDayChange(async () => {
      if (!ctx) return;
      ctx.dailySaved = await dailySaved(api, todayStr());
      if (ctx && ctx.view === 'board') render();
    }));
    // A nota da daily criada/apagada por fora muda o botão "Gerar nota da daily".
    ctx.offs.push(api.vault.onChange(async (paths) => {
      if (!ctx || !paths.some((p) => p.startsWith('wiki/diario'))) return;
      const was = ctx.dailySaved;
      ctx.dailySaved = await dailySaved(api, todayStr());
      if (ctx && was !== ctx.dailySaved && ctx.view === 'board') render();
    }));
    // "Revisar" (aviso de subtarefas abertas ao sair de Feito) abre o detalhe do cartão.
    // M34: atalho que abria a Daily pede o Kanban em "Ontem" (org.requestPeriod).
    const onShow = () => { takePeriodRequest(); takeOpenRequest(); };
    el.addEventListener('module:show', onShow);
    ctx.offs.push(() => el.removeEventListener('module:show', onShow));
    if (globalThis.MutationObserver) ctx.offs.push(deslizar(el, { seletor: '.tk-card, .tk-done-row', chave: (n) => n.dataset.uid })); // 0.29
    if (!takePeriodRequest()) render();
    takeOpenRequest();
  },

  unmount() {
    if (!ctx) return;
    clearTimeout(ctx.startTimer);
    closeDetail();
    for (const off of ctx.offs) off();
    ctx = null;
  },
};
