// 0.7 R2: detalhe do cartão ("verso do cartão", estilo Trello) dentro do painel do IRON. Inspiração visual: Central
// BPMS (eyebrow, cantos 10px, chips, linha do tempo de registros com data/hora/autor, registro rápido com tipo).
// M41 (0.13): o detalhe trabalha num RASCUNHO em memória (lib/rascunho-cartao.js). Nada vai para o disco a cada
// clique: grava tudo de uma vez no "Salvar" (fica no cartão; Ctrl+S igual) e ao Voltar, Esc ou clique fora (fecha). Antes,
// cada mudança gravava, relia o arquivo e redesenhava o detalhe inteiro: o botão clicado sumia no meio do clique
// (cancelar/comentar "não iam") e a tela piscava.
import { h } from '../../lib/dom.js';
import {
  COLUMNS, CATEGORIES, LOG_TYPES, taskName, starredOn, MAX_STARS, numberLabel, cardReferences, linkParts, dueLabel,
} from '../../lib/organizador.js';
import { tasksOps } from '../../lib/tarefas-formato.js';
import { createDraft, subStep, moveSubStep } from '../../lib/rascunho-cartao.js';
import { oferecerDesfazer } from '../../lib/desfazer.js'; // 0.29.1
import { closeWithTrava, askCancel, warnReopened } from '../../lib/acoes-tarefa.js';
import { pickLink, openLink, linkLabel } from '../../lib/vinculos.js';
import { taskPmoMark, PMO_TAG } from '../../lib/conta.js'; // M77
import { taskScope } from '../../lib/tarefas-formato.js';
import { rascunhoAjuda, abrirRascunho } from '../../lib/ajuda-claude.js'; // 0.29.1
import { pickIntegration } from './integrar.js'; // M69

const colTitle = (id) => (COLUMNS.find((c) => c.id === id) || { title: id }).title;
const op = (name, ...args) => (text, ref) => tasksOps[name](text, ref, ...args);
// M46: passos de subtarefa levam o nome dela no clique (o replay acha a posição certa se o arquivo mudou por fora).
// subOpAt: com a subtarefa capturada ANTES de um await (confirmação), porque o rascunho pode ter acompanhado o arquivo.
const subOpAt = (s, name, i, ...args) => subStep((text, ref, at) => tasksOps[name](text, ref, at, ...args), i, s);
const subOp = (name, i, ...args) => subOpAt(d && d.task.subtasks[i], name, i, ...args);
const hasPin = (t) => !!(t && (t.pin || t.subtasks.some((s) => s.pin)));
const hhmm = (dt) => `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;

// d = { ctx, el, file, meta, draft, task, basePin, saving, savedAt, error, author, openComments:Set, logType, dragFrom, menu }
let d = null;

// O cartão do rascunho com os dados do quadro (o parse do texto não sabe de que arquivo veio).
const decorate = (t) => Object.assign(t, d.meta, { uid: `${d.meta.board}|${t.key}` });
const today = () => d.ctx.api.dates.toISO(d.ctx.api.dates.today());

// Aplica uma mudança no rascunho. Sem disco, sem reler. render=false para campos de texto: a tela já mostra o que foi
// digitado, e redesenhar no blur tiraria do lugar o botão que o André está clicando.
function edit(step, { render: redraw = true } = {}) {
  if (!d) return false;
  flushStaged();
  // 0.19.1: mudança feita DURANTE uma gravação (a automática dispara sozinha, até com o "Não vou fazer" aberto) espera o
  // fim dela e entra no rascunho logo depois. Antes ela entrava no rascunho e o draft.saved() da gravação em curso a
  // apagava: a tela mostrava a mudança e o arquivo não (captura M41). Aplicar no meio também faria o replay de um arquivo
  // mudado por fora gravar passos que ainda não eram desta gravação.
  if (d.saving) { d.queue.push({ step, redraw }); return true; }
  try {
    d.draft.apply(step);
  } catch (err) {
    d.ctx.api.ui.toast(err.message, { type: 'error' });
    return false;
  }
  d.task = decorate(d.draft.task);
  d.error = null;
  if (redraw) render(); else paintSaveState();
  scheduleAuto();
  return true;
}

// 0.19.1: grava sozinho ~1 s depois da última mudança (antes só gravava no Salvar/Voltar/fechar e o cartão ficava
// "Não salvo" enquanto aberto). A gravação automática não redesenha o detalhe: o foco e o cursor ficam onde estão.
const AUTO_MS = 1200;
function scheduleAuto() {
  if (!d) return;
  const cur = d;
  clearTimeout(cur.autoT);
  cur.autoT = setTimeout(() => autoSave(cur), AUTO_MS);
}
async function autoSave(cur) {
  if (d !== cur) return; // fechou: o fechamento já gravou
  if (cur.saving || cur.savingP) { scheduleAuto(); return; }
  if (!(cur.draft.dirty || cur.staged.size)) return;
  await commit({ auto: true });
}

function saveText() {
  if (d.saving || d.queue.length) return ['Salvando…', 'busy'];
  if (d.error) return ['Não salvou', 'error'];
  if (d.draft.dirty || d.staged.size) return ['Salvando…', 'busy']; // 0.19.1: a gravação automática vem em ~1 s
  if (d.savedAt) return [`✓ Salvo às ${d.savedAt}`, 'ok'];
  return ['Sem alterações', ''];
}
function paintSaveState() {
  const el = d && d.el.querySelector('.tk-d-saved');
  if (!el) return;
  const [text, tone] = saveText();
  el.textContent = text;
  el.dataset.tone = tone;
  // 0.16.1: Salvar grava e continua no cartão; fica apagado quando não há o que gravar.
  const btn = d.el.querySelector('.tk-d-done');
  if (btn) btn.disabled = !(d.draft.dirty || d.staged.size || d.queue.length) || d.saving;
}

// Grava o rascunho (uma gravação só). Devolve true se não sobrou nada pendente.
// 0.14.2: uma gravação por vez. Se já há uma em andamento (Ctrl+S e logo Esc, por exemplo), espera ela em vez de
// começar outra: a segunda reaplicaria o rascunho sobre o arquivo já gravado (subtarefa ou 💬 em dobro).
// 0.19.1: em série e até o fim. Se, ao terminar a gravação em curso, ainda há mudança (feita durante ela), grava de
// novo: quem pede (Salvar, Voltar, fechar) só volta com o estado mais recente no arquivo.
async function commit({ auto = false } = {}) {
  flushStaged();
  if (!d) return true;
  const cur = d;
  for (;;) {
    if (cur.savingP) { if (!(await cur.savingP)) return false; continue; }
    if (!cur.draft.dirty) return true;
    const p = commitNow(cur, auto);
    cur.savingP = p;
    let ok;
    try { ok = await p; } finally { if (cur.savingP === p) cur.savingP = null; }
    if (!ok) return false;
  }
}

async function commitNow(cur, auto = false) {
  const { draft, file } = cur;
  const pinOn = hasPin(draft.task) && !cur.basePin;
  cur.saving = true; paintSaveState();
  try {
    await cur.ctx.org.commitDraft(file, { base: draft.base, final: draft.text, replay: (txt) => draft.replay(txt), pinOn });
    draft.saved(cur.ctx.org.boardText(file) ?? draft.text);
    cur.task = Object.assign(draft.task, cur.meta, { uid: `${cur.meta.board}|${draft.task.key}` });
    cur.basePin = hasPin(draft.task);
    cur.savedAt = hhmm(new Date());
    cur.error = null;
    return true;
  } catch (err) {
    cur.error = err.message;
    if (!cur.quiet) cur.ctx.api.ui.toast(`Não salvou o cartão: ${err.message}`, { type: 'error' });
    return false;
  } finally {
    cur.saving = false;
    // 0.19.1: o que o André fez durante a gravação entra agora, sobre o texto gravado (vira a próxima gravação).
    const queued = cur.queue.splice(0);
    let redraw = !auto;
    for (const q of queued) {
      try { cur.draft.apply(q.step); if (q.redraw) redraw = true; } catch (err) { cur.ctx.api.ui.toast(err.message, { type: 'error' }); }
    }
    if (queued.length) { cur.task = Object.assign(cur.draft.task, cur.meta, { uid: `${cur.meta.board}|${cur.draft.task.key}` }); cur.error = null; }
    if (d === cur) {
      // A automática não redesenha (menu ⋯, campo em edição e foco ficam onde estão), a não ser que uma mudança da fila peça.
      if (redraw) render(); else paintSaveState();
      if (queued.length) scheduleAuto();
    }
  }
}

// Posição: cobre a área da aba (panel-body), dentro do painel. 0.16.1: position absolute (bloco = .panel) e medidas de
// layout (offset*), que não sofrem o transform/scale da animação do painel. Antes era fixed + getBoundingClientRect: com o
// painel animando, o "fixed" contava a partir do painel e, parado, da janela; a camada abria deslocada (sobe ~64 px).
function place() {
  if (!d) return;
  const body = document.getElementById('panel-body') || d.ctx.el;
  const cb = d.el.offsetParent; // .panel
  if (!cb) return; // aba escondida (display: none): mede de novo no module:show
  let x = 0;
  let y = 0;
  for (let n = body; n && n !== cb; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
  const s = d.el.style;
  s.left = `${x}px`; s.top = `${y}px`;
  s.width = `${body.offsetWidth}px`; s.height = `${body.offsetHeight}px`;
}

export function isDetailOpen() { return !!d; }

// Texto digitado (título, descrição, notas, nome de subtarefa) fica "em espera" a cada tecla e entra no rascunho antes
// de qualquer outra ação, ao sair do campo e no Pronto. Não depende do blur: clicar num botão com o campo em foco
// (ou o blur não vir) não perde nada.
function stage(key, apply) {
  if (!d) return;
  d.staged.set(key, apply);
  paintSaveState();
  scheduleAuto();
}
function unstage(key) { if (d) d.staged.delete(key); }
function flushStaged() {
  if (!d || !d.staged.size) return;
  const all = [...d.staged.values()];
  d.staged.clear();
  for (const apply of all) apply();
  paintSaveState(); // 0.16.1: texto digitado e desfeito não fica como "Não salvo"
}
const commitActive = () => flushStaged();

// M103 (D12, decisão do André): comentário sem "Aplicar", subtarefa sem Enter e registro sem "Registrar" não viram nada no
// arquivo ao fechar (Esc, Voltar, clique fora, abrir outro cartão). Ficam guardados por cartão, em memória, e voltam ao campo
// quando ele reabre. Comentário leva o nome da subtarefa: a posição pode mudar por fora.
const digitados = new Map(); // `${arquivo}|${título}` -> { comentarios: [{ sub, texto, orig }], addsub, log, logType }
const chaveDigitado = (file, title) => `${file}|${title}`;
const comentarioMudou = (f) => f.value !== f.dataset.orig;
const comentariosAbertos = () => [...d.el.querySelectorAll('.tk-d-com-edit')];
function lerDigitado() {
  const valor = (f) => { const el = d.el.querySelector(`[data-f="${f}"]`); return el && el.value.trim() ? el.value : ''; };
  const comentarios = comentariosAbertos().filter(comentarioMudou)
    .map((f) => ({ sub: (d.task.subtasks[Number(f.dataset.f.slice(4))] || {}).title, texto: f.value, orig: f.dataset.orig }));
  const r = { comentarios: [...comentarios, ...d.semLugar], addsub: valor('addsub'), log: valor('log'), logType: d.logType };
  return r.comentarios.length || r.addsub || r.log ? r : null;
}
function guardarDigitado() {
  flushStaged(); // o título pode ter mudado agora
  if (!d) return;
  const r = lerDigitado();
  const chave = chaveDigitado(d.file, d.task.title);
  if (r) digitados.set(chave, r); else digitados.delete(chave);
}
// Devolve aos campos o que ficou guardado. Comentário que entrou no arquivo nesse meio-tempo vai junto no campo, para o
// "Aplicar" não apagá-lo.
function devolverDigitado() {
  const chave = chaveDigitado(d.file, d.task.title);
  const r = digitados.get(chave);
  if (!r) return;
  digitados.delete(chave);
  d.logType = r.logType;
  const onde = r.comentarios.map((c) => ({ ...c, i: d.task.subtasks.findIndex((s) => s.title === c.sub) }));
  d.semLugar = r.comentarios.filter((_, k) => onde[k].i < 0); // subtarefa que saiu ou mudou de nome: continua guardado
  for (const c of onde) if (c.i >= 0) d.openComments.add(c.i);
  render();
  const por = (f, texto) => { const el = d.el.querySelector(`[data-f="${f}"]`); if (el && texto) el.value = texto; };
  for (const c of onde) {
    if (c.i < 0) continue;
    const ja = new Set([...c.orig.split('\n'), ...c.texto.split('\n')]);
    const novos = (d.task.subtasks[c.i].comments || []).filter((x) => !ja.has(x));
    const el = d.el.querySelector(`[data-f="com-${c.i}"]`);
    if (el) el.value = [c.texto, ...novos].join('\n');
  }
  por('addsub', r.addsub);
  por('log', r.log);
}

// kept = rascunho guardado de um fechamento que não gravou (closeDetail → "Reabrir").
export function openDetail(ctx, task, { draft: kept = null } = {}) {
  closeDetail();
  const file = task.board || ctx.org.board.file;
  let draft = kept;
  if (!draft) {
    try {
      draft = createDraft(ctx.org.boardText(file) ?? '', task);
    } catch (err) {
      ctx.api.ui.toast(err.message, { type: 'error' });
      return;
    }
  }
  const el = h('div', { class: 'tk-detail-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Cartão: ${taskName(task)}` });
  el.addEventListener('mousedown', (e) => {
    if (d && d.menu && !d.menu.contains(e.target) && !e.target.closest('.tk-d-more')) closeMenu();
    if (e.target === el) requestClose(); // 0.14.2
  });
  const onKey = (e) => {
    if (!d || document.querySelector('.lk-layer') || !document.getElementById('confirm-layer').hidden) return;
    if (ctx.el.offsetParent === null) return; // aba escondida
    if (!document.body.classList.contains('is-open')) return; // 0.16.1: painel fechado (visibility) não age no cartão
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); commitActive(); commit(); return; }
    if (e.key !== 'Escape') return;
    e.preventDefault(); // o shell vê defaultPrevented e não fecha o painel junto
    if (d.menu) { closeMenu(true); return; }
    const tg = e.target; // Esc no nome de uma subtarefa editado desfaz a edição; o próximo Esc fecha o cartão.
    if (tg instanceof Element && tg.matches('.tk-d-sub-title') && tg.value !== tg.dataset.orig) return;
    requestClose(); // 0.14.2
  };
  document.addEventListener('keydown', onKey, true); // captura: roda antes do Esc do shell
  // Painel escondido ou app minimizado: grava o que estiver pendente (não perde nada se o IRON fechar).
  const onHide = () => { if (document.visibilityState === 'hidden' && d) { commitActive(); commit(); } };
  document.addEventListener('visibilitychange', onHide);
  const ro = new ResizeObserver(() => place());
  ro.observe(document.getElementById('panel-body') || ctx.el);
  window.addEventListener('resize', place);
  ctx.el.addEventListener('module:show', place); // 0.16.1: aba escondida não mede; mede ao voltar
  d = {
    ctx, el, file, draft,
    meta: { board: file, boardName: task.boardName, boardCategory: task.boardCategory, numeracao: task.numeracao },
    openComments: new Set(), logType: LOG_TYPES[0], dragFrom: null, menu: null, staged: new Map(), queue: [], semLugar: [],
    saving: false, savedAt: null, error: null, author: 'André',
    off: () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onHide);
      ro.disconnect(); window.removeEventListener('resize', place);
      ctx.el.removeEventListener('module:show', place);
    },
  };
  d.task = decorate(draft.task);
  d.basePin = hasPin(draft.task);
  ctx.api.config.get('userName').then((n) => { if (d && n) d.author = n; }).catch(() => {});
  ctx.el.append(el);
  place();
  render();
  devolverDigitado(); // M103 (D12)
}

// 0.14.2 · Fechar pelo André (Esc, ×, clique fora): com rascunho alterado, ESPERA a gravação, como o Pronto. Se não
// gravar (cartão mudou por fora, erro de disco), a camada fica aberta com o erro e o rascunho não se perde.
let closing = false;
async function requestClose() {
  if (!d || closing) return;
  closing = true;
  try {
    flushStaged();
    const cur = d;
    if ((cur.draft.dirty || cur.savingP) && !(await commit())) {
      // Não gravou (o aviso já apareceu). Pergunta em vez de prender o André no cartão: ficar e tentar de novo, ou fechar
      // descartando o rascunho (o arquivo fica como está).
      if (d !== cur) return;
      const yes = await cur.ctx.api.ui.confirm({
        title: 'Fechar sem salvar?',
        message: `O cartão não gravou (${cur.error || 'erro ao gravar'}). Fechar descarta as mudanças feitas agora neste cartão; o arquivo fica como está.`,
        confirmLabel: 'Fechar sem salvar', danger: true,
      });
      if (yes && d === cur) discardDetail();
      return;
    }
    if (d === cur) closeDetail();
  } finally { closing = false; }
}

// Fecha sem gravar (só depois de o André confirmar que a gravação falhou).
function discardDetail() {
  if (!d) return;
  closeMenu();
  d.off();
  d.el.remove();
  d = null;
}

// Fechar pelo programa (trocar de quadro/aba, abrir outro cartão, desmontar): grava o que estiver pendente e fecha na
// hora. 0.16.2 (revisão da pmo.dev): se a gravação falhar, o rascunho não se perde: fica guardado e o aviso tem
// "Reabrir", que volta ao cartão com as mudanças (gravadas de novo sobre o arquivo atual no Salvar/Voltar).
export function closeDetail() {
  if (!d) return;
  guardarDigitado(); // M103 (D12)
  const cur = d;
  cur.quiet = true; // o aviso com "Reabrir" substitui o aviso de erro simples
  const pending = commit().then((ok) => { if (!ok) offerReopen(cur); return ok; }); // usa o `d` atual; a camada sai já
  closeMenu();
  d.off();
  d.el.remove();
  d = null;
  return pending;
}

function offerReopen(cur) {
  const name = taskName(cur.draft.task);
  const why = String(cur.error || 'erro ao gravar')
    .replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '').replace(/^\[[A-Z_]+\]\s*/, '')
    .replace(/^EPERM\b.*/, 'o arquivo do quadro está bloqueado').replace(/^EBUSY\b.*/, 'o arquivo do quadro está em uso');
  cur.ctx.api.ui.toast(`O cartão "${name}" não gravou (${why}). As mudanças continuam guardadas.`, {
    type: 'error',
    timeout: 10 * 60 * 1000,
    action: {
      label: 'Reabrir',
      onClick: async () => {
        await cur.ctx.api.ui.openTab('tarefas');
        openDetail(cur.ctx, cur.task, { draft: cur.draft });
      },
    },
  });
}

// Store mudou (gravação nossa ou de fora). Sem mudanças no rascunho, acompanha o arquivo; com mudanças, mantém o
// rascunho (no Pronto as mudanças são reaplicadas sobre o arquivo novo).
export function refreshDetail() {
  if (!d || d.saving || d.queue.length || d.draft.dirty || d.staged.size) return;
  const text = d.ctx.org.boardText(d.file);
  if (text == null || text === d.draft.base) return;
  if (comentariosAbertos().some(comentarioMudou)) return; // M103: comentário em digitação conta como mudança do rascunho
  if (!d.draft.rebase(text)) { guardarDigitado(); d.ctx.api.ui.toast('Esse cartão saiu do arquivo (mudou por fora).'); d.off(); d.el.remove(); d = null; return; }
  d.task = decorate(d.draft.task);
  render();
}

// Partes -------------------------------------------------------------------------------------------
const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

function textWithLinks(text) {
  return linkParts(text).map((p) => (p.link !== undefined
    ? h('button', { class: 'tk-inline-link', type: 'button', title: `Abrir ${p.link}`, text: p.text, onClick: () => openLink(d.ctx.api, p.link) })
    : p.text));
}

const grow = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };

function header(t) {
  const { ctx } = d;
  const title = h('textarea', {
    class: 'tk-d-title', rows: '1', 'data-f': 'title', 'aria-label': 'Título do cartão', spellcheck: 'true',
    onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
    onInput: (e) => {
      grow(e.target);
      const el = e.target;
      stage('title', () => {
        const v = el.value.replace(/\s+/g, ' ').trim();
        if (v && v !== d.task.title) edit(op('update', { title: v }, today()), { render: false });
      });
    },
    onBlur: (e) => { flushStaged(); if (!e.target.value.trim()) e.target.value = d.task.title; },
  });
  title.value = t.title;
  requestAnimationFrame(() => grow(title));

  const status = h('select', {
    class: 'input tk-d-status', 'aria-label': 'Status (coluna)', 'data-f': 'status',
    onChange: (e) => moveTo(e.target.value),
  }, COLUMNS.map((c) => h('option', { value: c.id, selected: c.id === t.column ? true : null, text: c.id === 'feito' && t.cancelled ? 'Feito (não feito)' : c.title })));

  const check = h('button', {
    class: `tk-check tk-d-check${t.cancelled ? ' is-cancel' : t.done ? ' is-done' : ''}`, type: 'button',
    title: t.done ? 'Reabrir (volta para Para fazer)' : 'Marcar como concluída',
    'aria-label': t.done ? 'Reabrir cartão' : 'Concluir cartão',
    onClick: () => (d.task.done ? moveTo('para-fazer') : closeWithTrava(ctx.api, d.task, (opts) => concluirComDesfazer(op('complete', today(), opts && opts.closeMode)))),
  });
  const pin = t.done ? null : h('button', {
    class: `btn btn-ghost${t.pin ? ' is-on' : ''} tk-d-pin`, type: 'button', 'aria-pressed': String(!!t.pin),
    title: t.pin ? 'Tirar da pílula' : 'Mostrar este cartão na pílula (aparecem as 2 de prazo mais próximo)', text: t.pin ? '📌 Na pílula' : '📌 Pílula',
    onClick: () => edit(op('setPin', null, !d.task.pin)),
  });
  const [stText, stTone] = saveText();
  // 0.16.1: Salvar grava e continua no cartão (como Ctrl+S); Voltar fecha gravando o que mudou (como clicar fora ou Esc).
  const done = h('button', {
    class: 'btn btn-primary tk-d-done', type: 'button', text: 'Salvar',
    disabled: !(d.draft.dirty || d.staged.size) || d.saving ? true : null,
    title: 'Grava as mudanças e continua no cartão (Ctrl+S)', onClick: saveNow,
  });
  const back = h('button', {
    class: 'btn btn-ghost tk-d-back', type: 'button', text: 'Voltar',
    title: 'Volta para o quadro, gravando o que mudou (Esc ou clique fora fazem o mesmo)', onClick: () => requestClose(),
  });

  return h('header', { class: 'tk-d-head' },
    // 0.16.1 (pedido do André): sem o × no canto; fechar = Voltar, Esc ou clique fora (gravam o que mudou).
    h('div', { class: 'tk-d-headrow' },
      h('span', { class: 'tk-eyebrow' }, `${t.boardName || ctx.org.board.nome} · ${colTitle(t.column)}`, t.cancelled ? ' · não feito' : t.done ? ' · concluído' : '')),
    h('div', { class: 'tk-d-titlerow' }, check, title),
    h('div', { class: 'tk-d-actions' },
      h('label', { class: 'tk-d-status-wrap' }, h('span', { class: 'small muted', text: 'Status' }), status),
      pin,
      h('span', { class: 'tk-d-spacer' }),
      h('span', { class: 'tk-d-saved small', 'aria-live': 'polite', dataset: { tone: stTone }, text: stText }),
      back, done));
}

// "Salvar" (0.16.1): passa o campo em edição para o rascunho e grava tudo de uma vez, sem fechar. O cartão continua aberto
// com "✓ Salvo às HH:MM"; se a gravação falhar, o aviso aparece e o rascunho fica.
async function saveNow() {
  commitActive();
  await commit();
  if (d) paintSaveState();
}

// Concluir no cartão aberto: grava o que estava pendente, conclui, grava e só então oferece voltar.
async function concluirComDesfazer(step) {
  if (!(await commit()) || !d) return;
  const { ctx, file } = d;
  const before = ctx.org.boardText(file);
  if (!edit(step) || !(await commit())) return;
  oferecerDesfazer(ctx.api, ctx.org, { file, before, after: ctx.org.boardText(file) }, 'Tarefa concluída.');
}

async function moveTo(column) {
  const { ctx } = d;
  const t = d.task;
  if (column === t.column) return;
  if (column === 'feito') {
    if (!(await closeWithTrava(ctx.api, t, (opts) => concluirComDesfazer(op('move', 'feito', 0, today(), opts))))) render();
    return;
  }
  if (edit(op('move', column, 0, today())) && t.done) warnReopened(ctx.api, ctx.org, t);
}

async function cancelCard() {
  const r = await askCancel(d.ctx.api, { task: d.task });
  if (r && d) edit(op('cancel', today(), r.reason));
}

function fields(t) {
  const { ctx } = d;
  const org = ctx.org;
  const now = today();
  const date = (key, label, f) => h('label', { class: 'tk-d-field' }, h('span', { text: label }),
    h('input', { class: 'input', type: 'date', value: t[key] || '', 'data-f': f, onChange: (e) => edit(op('update', { [key]: e.target.value || null }, today())) }));
  const due = dueLabel(t.due, now);
  const prio = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Prioridade' },
    [['alta', '⏫ Alta'], ['media', 'Média'], ['baixa', '🔽 Baixa']].map(([v, label]) => h('button', {
      class: `seg-btn${t.prio === v ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(t.prio === v), text: label,
      onClick: () => { if (d.task.prio !== v) edit(op('update', { prio: v }, today())); },
    })));
  const starCb = h('input', {
    type: 'checkbox', checked: t.star === now ? true : null,
    onChange: (e) => {
      // as outras prioridades vêm do store; a deste cartão, do rascunho
      if (e.target.checked && starredOn(org.tasks.filter((x) => x.uid !== d.task.uid), now).length >= MAX_STARS) {
        e.target.checked = false;
        ctx.api.ui.toast(`Já há ${MAX_STARS} prioridades hoje. Tire uma antes.`, { type: 'error' });
        return;
      }
      edit(op('update', { star: e.target.checked ? now : null }, now));
    },
  });
  const cat = h('select', {
    class: 'input', 'aria-label': 'Categoria',
    onChange: (e) => edit(op('update', { category: e.target.value || null }, today())),
  }, [['', 'Sem categoria'], ...CATEGORIES.map((c) => [c.id, c.label])].map(([v, label]) => h('option', { value: v, selected: (t.category || '') === v ? true : null, text: label })));

  // M77: "Conta: timenow / PMO" (só em tarefa corporativa). PMO grava #pmo; timenow tira #pmo e o #pdca/<movimento>.
  const isPmo = taskPmoMark(t);
  const setPmo = (on) => {
    if (on === taskPmoMark(d.task)) return;
    const keep = (d.task.tags || []).filter((g) => { const f = g.toLowerCase(); return f !== PMO_TAG && !(f.startsWith('pdca/') && f !== 'pdca/fora'); });
    edit(op('update', { tags: on ? [...keep.filter((g) => g.toLowerCase() !== 'pdca/fora'), PMO_TAG] : keep }, today()));
  };
  const conta = taskScope(t) === 'corporativo' ? h('div', { class: 'tk-d-field' }, h('span', { text: 'Conta' }),
    h('div', { class: 'seg tk-d-conta', role: 'radiogroup', 'aria-label': 'Conta da tarefa' },
      [[false, 'timenow', 'Só na timenow'], [true, 'PMO', 'Vai para a pmo.dev (grava #pmo); continua na timenow com o selo PMO']].map(([v, label, tip]) => h('button', {
        class: `seg-btn${isPmo === v ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(isPmo === v), text: label, title: tip,
        onClick: () => setPmo(v),
      })))) : null;

  return h('section', { class: 'tk-d-sec tk-d-fields' },
    h('div', { class: 'tk-d-grid' },
      h('div', { class: 'tk-d-field' }, h('span', {}, 'Prazo ', due && !t.done ? h('span', { class: `tk-chip tk-due is-${due.tone}`, text: due.text }) : null),
        h('input', { class: 'input', type: 'date', value: t.due || '', 'data-f': 'due', onChange: (e) => edit(op('update', { due: e.target.value || null }, today())) })),
      date('startDate', 'Início (opcional)', 'start'),
      h('label', { class: 'tk-d-field' }, h('span', { text: 'Categoria' }), cat)),
    h('div', { class: 'tk-d-row' },
      h('div', { class: 'tk-d-field' }, h('span', { text: 'Prioridade' }), prio),
      conta,
      h('label', { class: 'switch tk-d-star' }, starCb, h('span', { class: 'track' }), h('span', { text: '⭐ Hoje' }))),
    h('div', { class: 'tk-d-field' },
      h('span', { text: '🔗 Vínculos' }),
      h('div', { class: 'tk-d-links' },
        t.links.map((l) => h('span', { class: 'tk-link-pill' },
          h('button', { class: 'tk-link-open', type: 'button', title: `Abrir ${l}`, text: linkLabel(l), onClick: () => openLink(ctx.api, l) }),
          h('button', { class: 'tk-link-x', type: 'button', title: 'Tirar o vínculo', 'aria-label': `Tirar o vínculo ${l}`, text: '×', onClick: () => edit(op('removeLink', l)) }))),
        h('button', {
          class: 'btn btn-ghost tk-d-addlink', type: 'button', text: '+ Vincular',
          onClick: async () => {
            const link = await pickLink(ctx.api, d.el, { existing: d.task.links });
            if (link && d) edit(op('addLink', link));
          },
        }))));
}

function description(t) {
  const desc = t.notes.length ? String(t.notes[0]).trim() : '';
  const ta = h('textarea', {
    class: 'input tk-d-desc', rows: '2', 'data-f': 'desc', placeholder: 'Descrição em 1 frase (aceita [[links]])',
    onInput: (e) => {
      const el = e.target;
      stage('desc', () => {
        const v = el.value.replace(/\s+/g, ' ').trim();
        const cur = d.task.notes.length ? String(d.task.notes[0]).trim() : '';
        if (v !== cur) edit(op('setDescription', v), { render: false });
      });
    },
    onBlur: () => flushStaged(),
    onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
  });
  ta.value = desc;
  return h('section', { class: 'tk-d-sec' }, h('h3', { class: 'tk-d-h', text: 'Descrição' }), ta);
}

// Menu "⋯" da subtarefa (comentar, prazo, pílula, não vou fazer, apagar). Fica fora do texto: nada cobre o nome.
function closeMenu(focusBack = false) {
  if (!d || !d.menu) return;
  const back = d.menu.__from;
  d.menu.remove();
  d.menu = null;
  if (focusBack && back && back.isConnected) back.focus();
}
function openMenu(btn, items) {
  closeMenu();
  const menu = h('div', { class: 'tk-d-menu', role: 'menu' },
    items.filter(Boolean).map((it) => h('button', {
      class: `tk-d-menu-item${it.danger ? ' is-danger' : ''}`, type: 'button', role: 'menuitem',
      onClick: () => { closeMenu(); it.run(); },
    }, h('span', { class: 'tk-d-menu-ico', 'aria-hidden': 'true', text: it.icon }), h('span', { text: it.label }))));
  menu.__from = btn;
  d.el.append(menu);
  d.menu = menu;
  const lr = d.el.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  const mh = menu.offsetHeight;
  const below = br.bottom + 4 + mh <= lr.bottom;
  menu.style.top = `${(below ? br.bottom + 4 : br.top - 4 - mh) - lr.top}px`;
  menu.style.left = `${Math.max(8, br.right - menu.offsetWidth - lr.left)}px`;
  const first = menu.querySelector('button');
  if (first) first.focus();
  menu.addEventListener('keydown', (e) => {
    const all = [...menu.querySelectorAll('button')];
    const k = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(k + 1) % all.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); all[(k - 1 + all.length) % all.length].focus(); }
    if (e.key === 'Tab') closeMenu();
  });
}

function subtasks(t) {
  const { ctx } = d;
  const mode = t.numeracao || ctx.org.board.numeracao; // R3: numeração do quadro do cartão
  const closed = t.subtasks.filter((s) => s.status !== 'open').length;
  const list = h('ol', { class: 'tk-d-subs' });
  const clearMarks = () => { for (const m of list.querySelectorAll('.is-drop-before, .is-drop-after')) m.classList.remove('is-drop-before', 'is-drop-after'); };
  const sub = (i) => d.task.subtasks[i];
  t.subtasks.forEach((s, i) => {
    const comments = s.comments || [];
    const openC = d.openComments.has(i);
    const row = h('li', { class: `tk-d-sub is-${s.status}${s.pin ? ' is-pinned' : ''}`, dataset: { i: String(i) } });
    const handle = h('span', { class: 'tk-d-grip', title: 'Arraste para reordenar', 'aria-hidden': 'true', text: '⋮⋮' });
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      if (/INPUT|TEXTAREA|BUTTON/.test(e.target.tagName) && e.target !== row) { e.preventDefault(); return; }
      d.dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', `sub:${i}`);
      requestAnimationFrame(() => row.classList.add('is-dragging'));
    });
    row.addEventListener('dragend', () => { if (d) d.dragFrom = null; row.classList.remove('is-dragging'); clearMarks(); });
    row.addEventListener('dragover', (e) => {
      if (!d || d.dragFrom === null) return;
      e.preventDefault();
      clearMarks();
      const r = row.getBoundingClientRect();
      row.classList.add(e.clientY < r.top + r.height / 2 ? 'is-drop-before' : 'is-drop-after');
    });
    row.addEventListener('drop', (e) => {
      if (!d || d.dragFrom === null) return;
      e.preventDefault();
      const from = d.dragFrom;
      const r = row.getBoundingClientRect();
      let to = i + (e.clientY < r.top + r.height / 2 ? 0 : 1);
      if (to > from) to -= 1;
      d.dragFrom = null;
      clearMarks();
      if (to !== from) { commitActive(); d.openComments.clear(); edit(moveSubStep((text, ref, a, b) => tasksOps.moveSubtask(text, ref, a, b), from, to, d.task.subtasks[from])); }
    });

    // Caixa com 3 estados: vazia (aberta) · ✓ verde (feita) · ✕ vermelho (não vou fazer). Clicar: aberta ↔ feita;
    // na cancelada, reabre.
    const stateLabel = { open: 'aberta', done: 'feita', cancelled: 'cancelada (não vou fazer)' }[s.status];
    const box = h('button', {
      class: `tk-d-box is-${s.status}`, type: 'button', role: 'checkbox',
      'aria-checked': s.status === 'done' ? 'true' : s.status === 'cancelled' ? 'mixed' : 'false',
      'aria-label': `Subtarefa ${stateLabel}: ${s.title}`,
      title: s.status === 'open' ? 'Marcar como feita' : s.status === 'done' ? 'Reabrir' : 'Cancelada — clique para reabrir',
      onClick: () => { const st = sub(i).status; edit(subOp('setSubtaskStatus', i, st === 'open' ? 'done' : 'open', today())); },
    });

    const label = numberLabel(i, mode);
    const name = h('textarea', {
      class: 'tk-d-sub-title', rows: '1', value: s.title, 'data-f': `sub-${i}`, 'data-orig': s.title, 'aria-label': `Nome da subtarefa ${i + 1}`, spellcheck: 'true',
      onKeydown: (e) => {
        if (e.key === 'Enter') { e.preventDefault(); flushStaged(); e.target.blur(); }
        if (e.key === 'Escape') { unstage(`sub-${i}`); e.target.value = sub(i).title; grow(e.target); paintSaveState(); e.target.blur(); }
      },
      onInput: (e) => {
        grow(e.target);
        const el = e.target;
        // \s (espaço), não "s": o /s+/ antigo apagava toda letra "s" do nome ao salvar.
        stage(`sub-${i}`, () => {
          const v = el.value.replace(/\s+/g, ' ').trim();
          const cur = sub(i) ? sub(i).title : null;
          if (v && cur !== null && v !== cur && edit(subOp('renameSubtask', i, v), { render: false })) el.dataset.orig = v;
        });
      },
      onBlur: (e) => {
        flushStaged();
        const cur = sub(i) ? sub(i).title : null;
        if (!e.target.value.trim() && cur !== null) { e.target.value = cur; grow(e.target); }
      },
    });
    requestAnimationFrame(() => grow(name));

    // Prazo: input escondido, aberto pelo chip ou pelo menu (showPicker).
    const dateInput = h('input', {
      class: 'tk-d-subdate-input', type: 'date', value: s.due || '', tabindex: '-1', 'aria-hidden': 'true',
      onChange: (e) => edit(subOp('setSubtaskDue', i, e.target.value || null)),
    });
    const pickDate = () => { try { dateInput.showPicker(); } catch { dateInput.focus(); } };
    const now = today();
    const lbl = s.due && s.status === 'open' ? dueLabel(s.due, now) : null;
    const when = s.status === 'done' ? s.doneDate : s.status === 'cancelled' ? s.cancelDate : null;
    const chips = h('span', { class: 'tk-d-subchips' },
      lbl ? h('button', { class: `tk-d-subdate has is-${lbl.tone}`, type: 'button', title: `Prazo: ${fmtDate(s.due)} (clique para mudar)`, text: `📅 ${fmtDate(s.due).slice(0, 5)}`, onClick: pickDate }) : null,
      when ? h('span', { class: 'tk-d-subdate is-closed', title: `${s.status === 'done' ? 'Feita' : 'Cancelada'} em ${fmtDate(when)}`, text: `${s.status === 'done' ? '✓' : '✕'} ${fmtDate(when).slice(0, 5)}` }) : null,
      comments.length ? h('button', {
        class: `tk-d-subchip${openC ? ' is-on' : ''}`, type: 'button', title: `${comments.length} comentário(s)`, 'aria-expanded': String(openC), text: `💬 ${comments.length}`,
        onClick: () => { if (openC) d.openComments.delete(i); else d.openComments.add(i); render(); },
      }) : null,
      s.pin ? h('button', { class: 'tk-d-subchip is-on', type: 'button', title: 'Na pílula — clique para tirar', text: '📌', onClick: () => edit(subOp('setPin', i, false)) }) : null,
      dateInput);

    const more = h('button', {
      class: 'icon-btn tk-d-more', type: 'button', title: 'Mais ações', 'aria-label': `Ações da subtarefa ${i + 1}`, 'aria-haspopup': 'menu', text: '⋯',
      onClick: (e) => {
        if (d.menu && d.menu.__from === e.currentTarget) { closeMenu(); return; }
        const cur = sub(i);
        const nc = (cur.comments || []).length;
        openMenu(e.currentTarget, [
          { icon: '💬', label: nc ? `Comentários (${nc})` : 'Comentar', run: () => { d.openComments.add(i); render(); const f = d.el.querySelector(`[data-f="com-${i}"]`); if (f) f.focus(); } },
          cur.status === 'open' ? { icon: '📅', label: cur.due ? 'Mudar prazo' : 'Pôr prazo', run: pickDate } : null,
          cur.status === 'open' && cur.due ? { icon: '✕', label: 'Tirar prazo', run: () => edit(subOp('setSubtaskDue', i, null)) } : null,
          cur.status === 'open' ? { icon: '📌', label: cur.pin ? 'Tirar da pílula' : 'Mostrar na pílula', run: () => edit(subOp('setPin', i, !cur.pin)) } : null,
          cur.status === 'cancelled'
            ? { icon: '↺', label: 'Reabrir', run: () => edit(subOp('setSubtaskStatus', i, 'open', today())) }
            : { icon: '⊘', label: 'Não vou fazer', run: async () => { const c0 = sub(i); const r = await askCancel(ctx.api, { sub: c0 }); if (r && d) edit(subOpAt(c0, 'cancelSubtask', i, today(), r.reason)); } },
          { icon: '🗑', label: 'Apagar', danger: true, run: async () => {
            const c = sub(i);
            const yes = await ctx.api.ui.confirm({ title: 'Apagar a subtarefa?', message: `"${c.title}" sai do cartão${(c.comments || []).length ? ', junto com os comentários' : ''}.`, confirmLabel: 'Apagar', danger: true });
            if (yes && d) { d.openComments.clear(); edit(subOpAt(c, 'removeSubtask', i)); }
          } },
        ]);
      },
    });

    row.append(...[handle, label ? h('span', { class: 'tk-d-num', text: label }) : null, box, name, chips, more].filter(Boolean));
    if (s.status === 'cancelled' && s.cancelDate) row.title = `Cancelada em ${fmtDate(s.cancelDate)}`;
    else if (s.status === 'done' && s.doneDate) row.title = `Feita em ${fmtDate(s.doneDate)}`;
    const wrap = h('div', { class: 'tk-d-sub-wrap' }, row);
    if (openC) {
      const ta = h('textarea', { class: 'input tk-d-com-edit', rows: String(Math.max(2, comments.length + 1)), 'data-f': `com-${i}`, placeholder: 'Um comentário por linha' });
      ta.value = comments.join('\n');
      ta.dataset.orig = ta.value; // M103
      const save = () => { const v = ta.value.split('\n'); d.openComments.delete(i); edit(subOp('setSubtaskComments', i, v)); };
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); save(); } });
      wrap.append(h('div', { class: 'tk-d-comments' }, ta,
        h('div', { class: 'tk-d-com-actions' },
          h('button', { class: 'btn btn-ghost', type: 'button', text: 'Fechar', onClick: () => { d.openComments.delete(i); render(); } }),
          h('button', { class: 'btn btn-primary', type: 'button', text: 'Aplicar', title: 'Ctrl+Enter', onClick: save }))));
    } else if (comments.length) {
      wrap.append(h('ul', { class: 'tk-d-com-list' }, comments.map((c) => h('li', {}, textWithLinks(c)))));
    }
    list.append(wrap);
  });
  const add = h('input', {
    class: 'input tk-d-addsub', type: 'text', placeholder: '+ Adicionar subtarefa (Enter)', 'data-f': 'addsub', 'aria-label': 'Nova subtarefa',
    onKeydown: (e) => {
      if (e.key !== 'Enter' || !e.target.value.trim()) return;
      const v = e.target.value; e.target.value = '';
      if (edit(op('addSubtask', v))) { const f = d.el.querySelector('[data-f="addsub"]'); if (f) f.focus(); }
    },
  });
  return h('section', { class: 'tk-d-sec' },
    h('h3', { class: 'tk-d-h' }, 'Subtarefas', t.subtasks.length ? h('span', { class: 'tk-chip', text: `${closed}/${t.subtasks.length}` }) : null,
      t.subtasks.length ? h('span', { class: 'tk-d-progress', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.round((closed / t.subtasks.length) * 100)}%` })) : null),
    t.subtasks.length ? list : null,
    add);
}

const registro = (text) => { const now = new Date(); return { date: d.ctx.api.dates.toISO(now), time: hhmm(now), author: d.author, type: d.logType, text }; };

function timeline(t) {
  const types = h('div', { class: 'seg tk-d-logtypes', role: 'radiogroup', 'aria-label': 'Tipo do registro' },
    LOG_TYPES.map((ty) => h('button', {
      class: `seg-btn${d.logType === ty ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(d.logType === ty), text: ty,
      onClick: () => { d.logType = ty; for (const b of types.children) { const on = b.textContent === ty; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); } },
    })));
  const input = h('textarea', { class: 'input tk-d-logtext', rows: '2', 'data-f': 'log', placeholder: 'O que foi combinado, decidido ou acompanhado?' });
  const send = () => {
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    if (edit(op('addLog', registro(text)))) { const f = d.el.querySelector('[data-f="log"]'); if (f) { f.value = ''; f.focus(); } }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); send(); } });
  const logs = [...t.logs].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`) || b.line - a.line);
  return h('section', { class: 'tk-d-sec tk-d-follow' },
    h('h3', { class: 'tk-d-h' }, 'Acompanhamento', logs.length ? h('span', { class: 'tk-chip', text: `💬 ${logs.length}` }) : null),
    h('div', { class: 'tk-d-logform' }, types, input,
      h('div', { class: 'tk-d-logsend' },
        h('span', { class: 'small muted', text: 'Data e hora de agora. Enter registra; Shift+Enter quebra a linha.' }),
        h('button', { class: 'btn btn-primary', type: 'button', text: 'Registrar', onClick: send }))),
    logs.length
      ? h('ol', { class: 'tk-tl' }, logs.map((g) => h('li', { class: `tk-tl-item is-${g.type.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}` },
        h('span', { class: 'tk-tl-dot', 'aria-hidden': 'true' }),
        h('div', { class: 'tk-tl-body' },
          h('div', { class: 'tk-tl-meta' },
            h('span', { class: 'tk-tl-type', text: g.type }),
            h('span', { class: 'mono', text: `${fmtDate(g.date)} ${g.time}` }),
            h('span', { text: `· ${g.author}` })),
          h('p', { class: 'tk-tl-text' }, textWithLinks(g.text))))))
      : h('p', { class: 'small muted tk-d-empty', text: 'Nenhum registro ainda. Use para Daily, alinhamentos, acompanhamento e decisões.' }));
}

// A pergunta antes de trocar o cartão de quadro (aqui e ao soltar noutra caixa dos Quadros, 0.29).
export const confirmarQuadro = (api, task, to) => api.ui.confirm({
  title: `Mover para "${to.nome}"?`,
  message: `"${taskName(task)}" sai de ${task.boardName || 'Geral'} e entra no topo de ${colTitle(task.column)} em ${to.nome} (${to.file}), com subtarefas, vínculos e registros.`,
  confirmLabel: 'Mover',
});

// R3: "Mover para quadro…": grava o rascunho, tira o cartão do arquivo de origem e põe no topo da mesma coluna do destino.
function moveBoard(t) {
  const { ctx } = d;
  const others = ctx.org.boards.filter((b) => b.file !== d.file && b.exists);
  // M81 (pedido de 17/12/2026): a lista mostra o quadro atual já escolhido e, abaixo, os outros para mover.
  const cur = ctx.org.boards.find((b) => b.file === d.file);
  const curName = (cur && cur.nome) || d.task.boardName || 'Geral';
  const sel = h('select', {
    class: 'input tk-d-moveboard', 'aria-label': `Quadro do cartão: ${curName}. Escolha outro para mover`, 'data-f': 'moveboard',
    disabled: !others.length, title: others.length ? 'Escolha outro quadro para mover o cartão' : 'Crie outro quadro para poder mover este cartão',
    onChange: async (e) => {
      const to = ctx.org.boards.find((b) => b.file === e.target.value);
      e.target.value = d.file; // volta a mostrar o atual até confirmar
      if (!to || to.file === d.file || !d) return;
      if (!(await confirmarQuadro(ctx.api, d.task, to)) || !d) return;
      if (!(await commit()) || !d) return;
      try {
        const { file: de, task: { title } } = d;
        const digitado = lerDigitado();
        await ctx.org.moveTaskToBoard(d.task, to.file);
        ctx.api.ui.toast(`Movido para ${to.nome}.`, { type: 'ok' });
        closeDetail();
        digitados.delete(chaveDigitado(de, title));
        if (digitado) digitados.set(chaveDigitado(to.file, title), digitado); // M103 (D12): o que estava só digitado vai com o cartão
      } catch (err) { ctx.api.ui.toast(err.message, { type: 'error' }); }
    },
  }, h('option', { value: d.file, text: curName, selected: true }),
  others.length ? h('optgroup', { label: 'Mover para' }, others.map((b) => h('option', { value: b.file, text: b.nome }))) : null);
  sel.value = d.file;
  return h('label', { class: 'tk-d-field' }, h('span', { text: 'Quadro' }), sel);
}

// M69: "Integrar a…": grava o rascunho, escolhe o destino (com prévia) e junta. O aviso oferece Desfazer.
async function integrateCard() {
  const cur = d;
  const { ctx } = cur;
  commitActive();
  if (!(await commit()) || d !== cur) return;
  const chosen = await pickIntegration(ctx.api, cur.el, ctx.org, cur.task);
  if (!chosen || d !== cur) return;
  if (!(await commit()) || d !== cur) return;
  const name = taskName(cur.task);
  // M103 (D12): o que estava só digitado fica guardado com o cartão; se a integração for desfeita, volta ao campo
  const sobrou = lerDigitado() ? ' O texto que estava só digitado não foi junto; Desfazer traz de volta.' : '';
  await closeDetail();
  try {
    const done = await ctx.org.integrate(chosen.plan);
    ctx.api.ui.toast(`"${name}" virou subtarefa de "${taskName(chosen.target)}".${sobrou}`, {
      type: 'ok',
      action: {
        label: 'Desfazer',
        onClick: async () => {
          const ok = await ctx.org.undoIntegration(done);
          ctx.api.ui.toast(ok ? 'Integração desfeita.' : 'Não deu para desfazer: o quadro mudou depois da integração.', { type: ok ? 'ok' : 'error' });
        },
      },
    });
  } catch (err) { ctx.api.ui.toast(err.message, { type: 'error' }); }
}

function side(t) {
  const { ctx } = d;
  const refs = cardReferences(t, ctx.org.boardOf(d.file).projeto);
  const notes = t.notes.slice(1).map((n) => String(n).trim());
  const ta = h('textarea', {
    class: 'input tk-d-notes', rows: String(Math.max(4, notes.length + 1)), 'data-f': 'notes', placeholder: 'Outras observações (uma por linha)',
    onInput: (e) => {
      const el = e.target;
      stage('notes', () => {
        const want = el.value.split('\n').map((x) => x.trim()).filter(Boolean);
        const cur = d.task.notes.slice(1).map((n) => String(n).trim());
        if (want.length === cur.length && want.every((x, i) => x === cur[i])) return;
        edit(op('setNotes', want), { render: false });
      });
    },
    onBlur: () => flushStaged(),
  });
  ta.value = notes.join('\n');
  const remove = async () => {
    const yes = await ctx.api.ui.confirm({ title: 'Apagar este cartão?', message: `"${taskName(d.task)}" sai do arquivo, junto com subtarefas, registros e observações.`, confirmLabel: 'Apagar', danger: true });
    if (!yes || !d) return;
    commitActive();
    if (!(await commit()) || !d) return;
    try {
      const foto = await ctx.org.removeTask(d.task);
      oferecerDesfazer(ctx.api, ctx.org, foto, 'Cartão apagado.');
      discardDetail(); // M103: já gravou antes de apagar; o que estava só digitado sai com o cartão
    } catch (err) { ctx.api.ui.toast(err.message, { type: 'error' }); }
  };
  // 0.29.1: grava o que estava pendente, fecha o cartão e deixa o rascunho na aba Claude (não envia).
  const ajuda = async () => {
    commitActive();
    if (!(await commit()) || !d) return;
    const texto = rascunhoAjuda(d.task);
    closeDetail();
    await abrirRascunho(ctx.api, texto);
  };
  return h('aside', { class: 'tk-d-side' },
    h('section', { class: 'tk-d-card' },
      h('h3', { class: 'tk-d-h', text: 'Referências' }),
      refs.length
        ? h('ul', { class: 'tk-d-refs' }, refs.map((r) => h('li', {},
          h('button', { class: 'tk-ref', type: 'button', title: `Abrir ${r.link}`, onClick: () => openLink(ctx.api, r.link) },
            h('span', { class: 'tk-ref-name', text: r.note }), r.section ? h('span', { class: 'tk-ref-sec', text: `› ${r.section}` }) : null),
          h('span', { class: 'tk-ref-from', text: r.from }))))
        : h('p', { class: 'small muted', text: 'Sem [[links]] neste cartão.' })),
    h('section', { class: 'tk-d-card' },
      h('h3', { class: 'tk-d-h', text: 'Notas' }), ta),
    h('section', { class: 'tk-d-card tk-d-meta' },
      t.done ? h('p', { class: 'small' }, t.cancelled ? `⊘ Não feito em ${fmtDate(t.cancelDate)}` : `✅ Concluído em ${fmtDate(t.doneDate)}`) : null,
      moveBoard(t),
      t.done ? null : h('button', { class: 'btn btn-ghost tk-d-ajuda', type: 'button', text: 'Pedir ajuda ao Claude', title: 'Abre a aba Claude com um rascunho sobre esta tarefa. Nada é enviado sozinho.', onClick: ajuda }),
      h('p', { class: 'small muted mono', text: d.file }),
      t.done ? null : h('button', { class: 'btn btn-ghost tk-d-integrate', type: 'button', text: '⤵ Integrar a…', title: 'Este cartão vira subtarefa de outro', onClick: integrateCard }),
      h('div', { class: 'tk-d-danger' },
        t.done ? null : h('button', { class: 'btn btn-ghost', type: 'button', text: '⊘ Não vou fazer', title: 'Cancelar o cartão (vai para Feito, riscado; subtarefas abertas também)', onClick: cancelCard }),
        h('button', { class: 'btn btn-ghost btn-danger', type: 'button', text: 'Apagar cartão', onClick: remove }))));
}

// Redesenha o detalhe a partir do rascunho, sem perder rascunhos de digitação nem o foco.
function render() {
  if (!d) return;
  flushStaged();
  closeMenu();
  const t = d.task;
  const old = d.el.querySelector('.tk-detail');
  const scroll = old ? old.scrollTop : 0;
  const act = document.activeElement;
  const focused = act && d.el.contains(act) && act.dataset && act.dataset.f ? act.dataset.f : null;
  const keep = new Map();
  for (const f of d.el.querySelectorAll('[data-f]')) {
    const k = f.dataset.f;
    if (k === 'log' || k === 'addsub' || (k.startsWith('com-') && comentarioMudou(f))) keep.set(k, f.value);
  }
  const sheet = h('div', { class: `tk-detail is-col-${t.column}${t.cancelled ? ' is-cancelled' : t.done ? ' is-done' : ''}` },
    header(t),
    h('div', { class: 'tk-d-body' },
      h('div', { class: 'tk-d-main' }, fields(t), description(t), subtasks(t), timeline(t)),
      side(t)));
  if (t.category) sheet.style.setProperty('--cat', `var(--cat-${t.category})`);
  const lk = d.el.querySelector('.lk-layer');
  d.el.replaceChildren(sheet);
  if (lk) d.el.append(lk); // seletor de vínculos aberto continua aberto
  for (const [k, v] of keep) { const f = d.el.querySelector(`[data-f="${k}"]`); if (f && v) f.value = v; }
  sheet.scrollTop = scroll;
  if (focused) { const f = d.el.querySelector(`[data-f="${focused}"]`); if (f) f.focus(); }
}
