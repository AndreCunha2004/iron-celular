// M44 (0.14): grade de horários interativa, usada pela Semana da Agenda e pela visão Rotina.
// Como nos apps de agenda: arrastar o bloco muda a hora (e o dia, se puder), puxar a borda de baixo muda a duração,
// arrastar num espaço vazio cria (clique simples = 1 h). Encaixe de 15 min.
// Durante o arraste só o próprio bloco se mexe (nada é gravado nem redesenhado); ao soltar chama onMove/onCreate UMA vez.
// Esc cancela o arraste. Teclado: com o bloco em foco, Alt+↑/↓ move 15 min, Alt+Shift+↑/↓ muda a duração, Alt+←/→ troca o dia.
//
// timeGrid({
//   days: [{ head: Node, allDay: Node[] , today: bool }],
//   items: [{ id, dayIdx, start, end, title, cls, cat, readOnly, canDay, label }],
//   hourPx, scrollMin, onScroll(min), nowLine: { dayIdx, min } | null, corner: Node (canto de cima, ex.: zoom),
//   onOpen(item), onMove(item, { start, end, dDays, resized }), onCreate(dayIdx, start, end),
// }) -> elemento .gr
import { h } from './dom.js';
import { hhmm, minToY, yToMin, dragResult, lanes, SNAP } from './grade.js';

const DRAG_PX = 4;
const EDGE_PX = 28; // perto da borda da área com rolagem, a grade rola sozinha durante o arraste
const LOCK = '<svg viewBox="0 0 12 12" aria-hidden="true"><path fill="currentColor" d="M3 5V3.6a3 3 0 0 1 6 0V5h.6c.5 0 .9.4.9.9v4.2c0 .5-.4.9-.9.9H2.4a.9.9 0 0 1-.9-.9V5.9c0-.5.4-.9.9-.9zm1.3 0h3.4V3.6a1.7 1.7 0 0 0-3.4 0z"/></svg>';

const timeText = (s, e) => `${hhmm(s)}–${hhmm(e)}`;

function lockIcon() { // SVG fixo do app (não é dado do usuário)
  const s = document.createElement('span');
  s.className = 'gr-lock';
  s.innerHTML = LOCK;
  return s;
}

export function timeGrid(opts) {
  const { days, items, hourPx, nowLine = null } = opts;
  const n = days.length;
  const cols = `46px repeat(${n}, minmax(0, 1fr))`;
  const height = 24 * hourPx;
  const byId = new Map(items.map((it) => [String(it.id), it]));

  const head = h('div', { class: 'gr-head' }, h('div', { class: 'gr-corner' }, opts.corner || null), days.map((d) => d.head));
  const allDay = h('div', { class: 'gr-allday' }, h('span', { class: 'small muted gr-allday-label', text: 'dia' }),
    days.map((d) => h('div', { class: 'gr-allday-cell' }, d.allDay || [])));
  head.style.gridTemplateColumns = cols;
  allDay.style.gridTemplateColumns = cols;

  const hours = h('div', { class: 'gr-hours', 'aria-hidden': 'true' },
    Array.from({ length: 24 }, (_, i) => h('span', { class: 'mono', text: `${String(i).padStart(2, '0')}:00` })));
  const colEls = days.map((d, i) => h('div', { class: `gr-col${d.today ? ' is-today' : ''}`, 'data-day': String(i) }));
  const body = h('div', { class: 'gr-body' }, hours, colEls);
  body.style.gridTemplateColumns = cols;
  body.style.height = `${height}px`;
  const scroll = h('div', { class: 'gr-scroll' }, body);
  const root = h('div', { class: 'gr', role: 'group', 'aria-label': 'Grade de horários' }, head, allDay, scroll);
  root.style.setProperty('--hour', `${hourPx}px`);
  if (hourPx >= 60) root.classList.add('is-big');

  const place = (block, start, end, lane = 0, laneCount = 1) => {
    const top = minToY(start, hourPx);
    block.style.top = `${top}px`;
    block.style.height = `${Math.max(hourPx / 4, minToY(end, hourPx) - top) - 1}px`;
    block.style.left = `${(lane / laneCount) * 100}%`;
    block.style.width = `calc(${100 / laneCount}% - 2px)`;
  };

  const perDay = days.map(() => []);
  for (const it of items) if (perDay[it.dayIdx]) perDay[it.dayIdx].push(it);
  perDay.forEach((list, i) => {
    for (const it of lanes(list)) {
      const tip = `${it.label || it.title} · ${timeText(it.start, it.end)}${it.readOnly ? ' · só leitura (veio de outra agenda)' : ' · arraste para mudar; puxe a borda de baixo para mudar a duração; Alt+setas pelo teclado'}`;
      const block = h('button', {
        class: `ag-wk-ev gr-ev${it.cls ? ` ${it.cls}` : ''}${it.readOnly ? ' is-readonly' : ''}`, type: 'button',
        'data-id': String(it.id), title: tip, 'aria-label': tip,
      },
      h('span', { class: 'mono gr-ev-time', text: timeText(it.start, it.end) }),
      h('span', { class: 'ag-wk-ev-title', text: it.title }),
      it.readOnly ? lockIcon() : h('span', { class: 'gr-resize', 'aria-hidden': 'true' }));
      if (it.readOnly) block.dataset.readonly = '1';
      if (it.cat) block.style.setProperty('--cat', `var(--cat-${it.cat})`);
      place(block, it.start, it.end, it.lane, it.lanes);
      colEls[i].append(block);
    }
  });
  if (nowLine && colEls[nowLine.dayIdx]) {
    const line = h('div', { class: 'ag-now' });
    line.style.top = `${minToY(nowLine.min, hourPx)}px`;
    colEls[nowLine.dayIdx].append(line);
  }

  // Rolagem: começa em scrollMin (minutos do topo) e avisa quem chamou para lembrar (o zoom mantém a mesma hora no topo).
  requestAnimationFrame(() => { scroll.scrollTop = minToY(opts.scrollMin || 0, hourPx); });
  scroll.addEventListener('scroll', () => { if (opts.onScroll) opts.onScroll(yToMin(scroll.scrollTop, hourPx)); }, { passive: true });

  // Arrastes ---------------------------------------------------------------------------------------
  let drag = null;
  let suppressClickUntil = 0;
  const colAt = (x) => {
    const rects = colEls.map((c) => c.getBoundingClientRect());
    let idx = rects.findIndex((r) => x >= r.left && x < r.right);
    if (idx < 0) idx = x < rects[0].left ? 0 : n - 1;
    return idx;
  };
  const minAt = (y) => yToMin(y - colEls[0].getBoundingClientRect().top, hourPx);
  const edgeScroll = (y) => {
    const r = scroll.getBoundingClientRect();
    if (y < r.top + EDGE_PX) scroll.scrollTop -= 10;
    else if (y > r.bottom - EDGE_PX) scroll.scrollTop += 10;
  };

  function finish(commit) {
    const d = drag;
    drag = null;
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointercancel', onCancel, true); // 0.14.2
    window.removeEventListener('blur', onCancel);
    document.body.classList.remove('gr-dragging');
    if (!d) return;
    if (d.moved) suppressClickUntil = Date.now() + 400;
    if (d.kind === 'block') {
      d.block.classList.remove('is-dragging');
      const changed = d.res && (d.res.start !== d.it.start || d.res.end !== d.it.end || d.res.dDays);
      if (!commit || !d.moved || !changed) { // volta para onde estava
        d.parent.append(d.block);
        Object.assign(d.block.style, d.style);
        d.block.querySelector('.gr-ev-time').textContent = timeText(d.it.start, d.it.end);
        return;
      }
      d.block.setAttribute('aria-busy', 'true');
      opts.onMove(d.it, { ...d.res, resized: d.mode === 'resize' });
    } else {
      if (d.ghost) d.ghost.remove();
      if (!commit) return;
      const res = dragResult({ mode: 'create', anchor: d.anchor, cur: d.moved ? d.cur : null });
      opts.onCreate(d.dayIdx, res.start, res.end);
    }
  }
  function onPointerMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_PX) return;
      drag.moved = true;
      document.body.classList.add('gr-dragging');
      if (drag.kind === 'block') { drag.block.classList.add('is-dragging'); drag.block.style.left = '0'; drag.block.style.width = 'calc(100% - 2px)'; }
    }
    edgeScroll(e.clientY);
    if (drag.kind === 'block') {
      const dMin = ((dy + (scroll.scrollTop - drag.scroll0)) / hourPx) * 60;
      const dayIdx = drag.mode === 'move' && drag.it.canDay ? colAt(e.clientX) : drag.it.dayIdx;
      const res = dragResult({ mode: drag.mode, start: drag.it.start, end: drag.it.end, dMin, dDays: dayIdx - drag.it.dayIdx });
      drag.res = res;
      if (drag.block.parentElement !== colEls[dayIdx]) colEls[dayIdx].append(drag.block);
      place(drag.block, res.start, res.end);
      drag.block.querySelector('.gr-ev-time').textContent = timeText(res.start, res.end);
    } else {
      drag.cur = minAt(e.clientY);
      const res = dragResult({ mode: 'create', anchor: drag.anchor, cur: drag.cur });
      if (!drag.ghost) { drag.ghost = h('div', { class: 'gr-ghost' }, h('span', { class: 'mono' })); colEls[drag.dayIdx].append(drag.ghost); }
      place(drag.ghost, res.start, res.end);
      drag.ghost.firstChild.textContent = timeText(res.start, res.end);
    }
  }
  function onPointerUp() { finish(true); }
  // 0.14.2: toque/caneta cancelado pelo sistema ou janela perdeu o foco no meio do arraste = cancela (antes, gr-dragging
  // ficava no body e a Agenda adiava o render para sempre).
  function onCancel() { if (drag) finish(false); }
  function onKey(e) {
    if (e.key !== 'Escape' || !drag) return;
    e.preventDefault();
    e.stopPropagation(); // Esc cancela o arraste, não fecha o painel
    finish(false);
  }

  scroll.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    const col = e.target.closest('.gr-col');
    if (!col) return;
    const block = e.target.closest('.gr-ev');
    const base = { x0: e.clientX, y0: e.clientY, scroll0: scroll.scrollTop, moved: false };
    if (block) {
      if (block.dataset.readonly || !opts.onMove) return;
      const it = byId.get(block.dataset.id);
      if (!it) return;
      drag = { ...base, kind: 'block', block, it, mode: e.target.closest('.gr-resize') ? 'resize' : 'move', parent: block.parentElement,
        style: { top: block.style.top, height: block.style.height, left: block.style.left, width: block.style.width } };
    } else {
      if (!opts.onCreate) return;
      const dayIdx = Number(col.dataset.day);
      drag = { ...base, kind: 'create', dayIdx, anchor: minAt(e.clientY), cur: null, ghost: null };
    }
    e.preventDefault(); // não seleciona texto nem tira o foco no meio do arraste
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointercancel', onCancel, true); // 0.14.2
    window.addEventListener('blur', onCancel);
  });

  scroll.addEventListener('click', (e) => {
    const block = e.target.closest('.gr-ev');
    if (!block) return;
    if (Date.now() < suppressClickUntil) { e.preventDefault(); return; }
    const it = byId.get(block.dataset.id);
    if (it && opts.onOpen) opts.onOpen(it);
  });

  // Teclado no bloco em foco (mesma gravação única por tecla).
  scroll.addEventListener('keydown', (e) => {
    const block = e.target.closest && e.target.closest('.gr-ev');
    if (!block || !e.altKey || block.dataset.readonly || !opts.onMove) return;
    const it = byId.get(block.dataset.id);
    if (!it) return;
    let res = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const dMin = e.key === 'ArrowUp' ? -SNAP : SNAP;
      res = e.shiftKey ? dragResult({ mode: 'resize', start: it.start, end: it.end, dMin }) : dragResult({ mode: 'move', start: it.start, end: it.end, dMin });
      res.resized = e.shiftKey;
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && it.canDay) {
      const dDays = e.key === 'ArrowLeft' ? -1 : 1;
      if (it.dayIdx + dDays < 0 || it.dayIdx + dDays >= n) return;
      res = { start: it.start, end: it.end, dDays, resized: false };
    }
    if (!res) return;
    e.preventDefault();
    if (res.start === it.start && res.end === it.end && !res.dDays) return;
    opts.onMove(it, res, { keyboard: true });
  });

  return root;
}
