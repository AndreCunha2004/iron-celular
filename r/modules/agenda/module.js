// Aba Agenda: mês e semana, painel do dia, criar e editar evento (uma nota por evento em wiki/Agenda/).
// M42 (0.13): Agenda e Rotina numa aba só: visões Mês · Semana · Rotina. Na Semana, o botão "Rotina" sobrepõe as
// atividades fixas (tracejadas) aos compromissos; no Mês só aparecem os compromissos avulsos.
import { h } from '../../lib/dom.js';
import { parseTime } from '../../lib/dates.js';
import { organizer, categoryLabel, isRoutine, msToNextChange, AGENDA_DIR } from '../../lib/organizador.js';
import { holidaysOn } from '../../lib/feriados.js';
import { REPETE_LABEL } from '../../lib/recorrencia.js';
import { eventEditor } from '../../lib/evento-editor.js';
import { presenceButtons, presenceMark } from '../../lib/presenca.js';
import { routineView } from '../rotina/module.js';
import { trocar } from '../../lib/fluido.js'; // 0.29
import { timeGrid } from '../../lib/grade-ui.js';
import { isExternal, canChangeDay, movedDate, zoomStep, scrollStartMin, endText, DEFAULT_HOUR_PX, HOUR_PX_STEPS } from '../../lib/grade.js';

const WEEK_HEAD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

let ctx = null;

const D = () => ctx.api.dates;
const iso = (d) => D().toISO(d);
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const isRed = (isoDate) => D().fromISO(isoDate).getDay() === 0 || holidaysOn(isoDate).some((x) => x.type === 'nacional');
const catVar = (el, cat) => { if (cat) el.style.setProperty('--cat', `var(--cat-${cat})`); return el; };

function timeLabel(o) {
  if (o.allDay) return 'dia todo';
  return o.ev.fim ? `${hhmm(o.start)}–${hhmm(o.end)}` : hhmm(o.start);
}

function byDate(occs) {
  const map = new Map();
  for (const o of occs) {
    if (!map.has(o.date)) map.set(o.date, []);
    map.get(o.date).push(o);
  }
  return map;
}

// M18: o filtro agora é global (barra lateral); a Agenda só aplica. ---------------------------------------
const keep = (ev) => ctx.org.inScope(ev);
const CAL_LABEL = { pessoal: 'Pessoal', corporativo: 'Corporativo', ambos: 'Ambos' };
const appts = (from, to) => ctx.org.appointments(from, to).filter((o) => keep(o.ev));
// Semana e painel do dia com a rotina ligada: compromissos + rotina (marcada is-routine).
const withRoutine = (from, to) => (ctx.showRoutine
  ? ctx.org.occurrences(from, to).filter((o) => keep(o.ev)).map((o) => Object.assign(o, { routine: isRoutine(o.ev) }))
  : appts(from, to));

// M6: conflitos do período visível ---------------------------------------------------------------
function visibleRange() {
  const { startOfWeek, addDays } = D();
  if (ctx.view === 'semana') { const a = startOfWeek(ctx.cursor); return [iso(a), iso(addDays(a, 6))]; }
  const first = ctx.cursor;
  const weeks = Math.ceil((first.getDay() + new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) / 7);
  const a = startOfWeek(first);
  return [iso(a), iso(addDays(a, weeks * 7 - 1))];
}
const visibleConflicts = () => ctx.org.scopedConflicts(...visibleRange());

function conflictsPanel(list) {
  const { fromISO, formatLong, capitalize } = D();
  const byDay = new Map();
  for (const c of list) { if (!byDay.has(c.date)) byDay.set(c.date, []); byDay.get(c.date).push(c); }
  const evCard = (o, date) => catVar(h('button', { class: 'ag-cf-ev', type: 'button', title: 'Abrir evento', onClick: () => openEditor(o.ev, date) },
    h('span', { class: 'mono', text: timeLabel(o) }), h('span', { class: 'ag-day-ev', text: o.ev.titulo }),
    // M18: o choque pode ser com o outro calendário (fora do filtro); diz de qual é.
    h('span', { class: `small ag-cf-cal${keep(o.ev) ? '' : ' is-out'}`, text: CAL_LABEL[o.ev.calendario] || 'Pessoal' })), o.ev.categoria);
  return h('section', { class: 'card ag-day ag-cf' },
    h('header', { class: 'ag-day-head' },
      h('h2', { class: 'ag-day-title', text: 'Organizar disponibilidade' }),
      h('button', { class: 'btn btn-ghost', type: 'button', text: 'Fechar', onClick: () => { ctx.showConflicts = false; render(); } })),
    list.length ? [...byDay].map(([date, cs]) => h('div', { class: 'ag-cf-day' },
      h('header', { class: 'ag-cf-day-head' },
        h('strong', { text: capitalize(formatLong(fromISO(date))) }),
        h('button', { class: 'btn btn-ghost', type: 'button', text: 'Ver na semana', onClick: () => { ctx.view = 'semana'; ctx.cursor = fromISO(date); ctx.selected = date; render(); } })),
      cs.map((c) => h('div', { class: 'ag-cf-pair' }, evCard(c.a, date), h('span', { class: 'ag-cf-x', 'aria-hidden': 'true', text: '×' }), evCard(c.b, date)))))
      : h('p', { class: 'muted', text: 'Nenhum conflito no período visível.' }));
}

// Barra de ferramentas --------------------------------------------------------------------------
function title() {
  const { MONTHS, MONTHS_SHORT, startOfWeek, addDays } = D();
  if (ctx.view === 'mes') return `${MONTHS[ctx.cursor.getMonth()]} ${ctx.cursor.getFullYear()}`;
  const a = startOfWeek(ctx.cursor);
  const b = addDays(a, 6);
  const left = a.getMonth() === b.getMonth() ? `${a.getDate()}` : `${a.getDate()} ${MONTHS_SHORT[a.getMonth()]}`;
  return `${left} – ${b.getDate()} ${MONTHS_SHORT[b.getMonth()]} ${b.getFullYear()}`;
}

// 0.29: o período novo entra pelo lado para onde ele andou; outra visão só aparece.
const animar = (sentido) => { for (const el of [...ctx.el.children].slice(1)) trocar(el, sentido); }; // o 1º é a barra de cima

function move(step) {
  const { addMonths, addDays } = D();
  ctx.cursor = ctx.view === 'mes' ? addMonths(ctx.cursor, step) : addDays(ctx.cursor, 7 * step);
  render();
  trocar(ctx.el.querySelector('.ag-month, .ag-week'), Math.sign(step)); // o painel do dia não mudou
}

function goToday() {
  const t = D().today();
  const antes = title();
  ctx.selected = iso(t);
  ctx.scrollMin = null;
  ctx.cursor = ctx.view === 'mes' ? new Date(t.getFullYear(), t.getMonth(), 1) : t;
  render();
  if (title() !== antes) animar(0);
}

function setView(v) {
  if (ctx.view === v) return;
  ctx.view = v;
  ctx.showConflicts = false;
  ctx.scrollMin = null;
  ctx.api.config.set('agendaView', v).catch(() => {});
  if (v === 'rotina') { render(); animar(0); return; }
  const sel = D().fromISO(ctx.selected);
  ctx.cursor = v === 'mes' ? new Date(sel.getFullYear(), sel.getMonth(), 1) : sel;
  render();
  animar(0);
}

// M44: altura das horas (zoom) na Semana e na Rotina, no canto de cima da grade; a hora no topo continua a mesma.
const zoomControl = () => h('div', { class: 'ag-zoom', role: 'group', 'aria-label': 'Altura das horas na grade' },
  h('button', { class: 'icon-btn', type: 'button', title: 'Diminuir as horas', 'aria-label': 'Diminuir as horas', text: '−', disabled: ctx.hourPx === HOUR_PX_STEPS[0] ? true : null, onClick: () => setZoom(-1) }),
  h('button', { class: 'icon-btn', type: 'button', title: 'Aumentar as horas', 'aria-label': 'Aumentar as horas', text: '+', disabled: ctx.hourPx === HOUR_PX_STEPS[HOUR_PX_STEPS.length - 1] ? true : null, onClick: () => setZoom(1) }));

function setZoom(dir) {
  const next = zoomStep(ctx.hourPx, dir);
  if (next === ctx.hourPx) return;
  ctx.hourPx = next;
  ctx.api.config.set('agendaHourPx', next).catch(() => {});
  render();
  const btn = ctx.el.querySelector(`.ag-zoom .icon-btn:nth-child(${dir < 0 ? 1 : 2})`); // o foco fica no botão
  if (btn && !btn.disabled) btn.focus();
}

function toolbar() {
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Visão' },
    [['mes', 'Mês'], ['semana', 'Semana'], ['rotina', 'Rotina']].map(([v, label]) => h('button', {
      class: `seg-btn${ctx.view === v ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(ctx.view === v), text: label, onClick: () => setView(v),
    })));
  if (ctx.view === 'rotina') {
    return h('header', { class: 'ag-bar' },
      h('h1', { class: 'display ag-title', text: 'Rotina da semana' }),
      seg,
      h('button', { class: 'btn btn-primary', type: 'button', text: 'Nova atividade', onClick: () => openEditor(null, ctx.selected, null, 'semanal') }));
  }
  const routineBtn = ctx.view === 'semana' ? h('button', {
    class: `btn btn-ghost ag-rt-btn${ctx.showRoutine ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(ctx.showRoutine),
    title: ctx.showRoutine ? 'Esconder a rotina da semana' : 'Mostrar a rotina (aulas, estágio…) junto com os compromissos', text: '↻ Rotina',
    onClick: () => { ctx.showRoutine = !ctx.showRoutine; ctx.api.config.set('agendaRoutine', ctx.showRoutine).catch(() => {}); render(); },
  }) : null;
  return h('header', { class: 'ag-bar' },
    h('div', { class: 'ag-nav' },
      h('button', { class: 'icon-btn', type: 'button', title: 'Anterior', 'aria-label': 'Anterior', text: '‹', onClick: () => move(-1) }),
      h('button', { class: 'icon-btn', type: 'button', title: 'Próximo', 'aria-label': 'Próximo', text: '›', onClick: () => move(1) }),
      h('button', { class: 'btn btn-ghost', type: 'button', text: 'Hoje', onClick: goToday })),
    h('h1', { class: 'display ag-title', text: title() }),
    seg,
    routineBtn,
    (() => { const n = ctx.conflicts.length; return h('button', {
      class: `btn btn-ghost ag-cf-btn${n ? '' : ' is-quiet'}${ctx.showConflicts ? ' is-on' : ''}`, type: 'button',
      title: 'Organizar disponibilidade: compromissos que se sobrepõem no período visível',
      text: n ? `Conflitos · ${n}` : 'Conflitos', onClick: () => { ctx.showConflicts = !ctx.showConflicts; render(); },
    }); })(),
    h('button', { class: 'btn btn-primary', type: 'button', text: 'Novo evento', onClick: () => openEditor(null, ctx.selected) }));
}

// Mês ---------------------------------------------------------------------------------------------
function monthView() {
  const { startOfWeek, addDays, today } = D();
  const first = ctx.cursor;
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((first.getDay() + daysInMonth) / 7);
  const start = startOfWeek(first);
  const end = addDays(start, weeks * 7 - 1);
  const occs0 = appts(iso(start), iso(end));
  const map = byDate(occs0);
  ctx.monthOccs = new Map(occs0.map((o) => [o.key, o])); // M44: arrastar chip entre dias
  const todayIso = iso(today());

  const head = h('div', { class: 'ag-week-head' }, WEEK_HEAD.map((w, i) => h('span', { class: i === 0 ? 'is-red' : '', text: w })));
  const cells = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i);
    const di = iso(d);
    const occs = map.get(di) || [];
    const hol = holidaysOn(di)[0];
    const shown = occs.slice(0, 2);
    const cls = ['ag-cell'];
    if (d.getMonth() !== first.getMonth()) cls.push('is-out');
    if (di === todayIso) cls.push('is-today');
    if (di === ctx.selected) cls.push('is-selected');
    if (isRed(di)) cls.push('is-red');
    cells.push(h('button', {
      class: cls.join(' '), type: 'button', 'data-date': di, 'aria-label': `${d.getDate()}, ${occs.length} compromissos`,
      onClick: () => { if (Date.now() < (ctx.suppressCellClick || 0)) return; ctx.selected = di; render(); },
      onDblclick: () => openEditor(null, di),
    },
    h('span', { class: 'ag-num num', text: String(d.getDate()) }),
    hol ? h('span', { class: `ag-hol is-${hol.type}`, title: hol.name, text: hol.name }) : null,
    shown.map((o) => catVar(h('span', { class: `ag-chip${o.allDay ? ' is-allday' : ''}${o.skip ? ' is-skip' : ''}${o.went ? ' is-went' : ''}${o.tentative ? ' is-tentative' : ''}${isExternal(o.ev) ? ' is-readonly' : ''}`, 'data-key': o.key, title: `${timeLabel(o)} ${o.ev.titulo}${o.went ? " (fui)" : o.skip ? " (não fui)" : o.tentative ? " (a confirmar)" : ""}${isExternal(o.ev) ? ' · só leitura (outra agenda)' : ' · arraste para outro dia'}`, text: o.allDay ? o.ev.titulo : `${hhmm(o.start)} ${o.ev.titulo}` }), o.ev.categoria)),
    occs.length > 2 ? h('span', { class: 'ag-more', text: `+${occs.length - 2}` }) : null));
  }
  return h('div', { class: 'ag-month' }, head, h('div', { class: 'ag-grid', onPointerdown: onMonthPointerDown }, cells));
}

// Semana ----------------------------------------------------------------------------------------
// M44: grade de horários com rolagem (0 h–24 h), zoom e arrastar/esticar/criar (lib/grade-ui.js). Grava ao soltar.
const occItem = (o, dayIdx) => ({
  id: o.key, dayIdx, start: o.start, end: o.end, title: o.ev.titulo, o,
  label: `${o.ev.titulo}${o.went ? ' (fui)' : o.skip ? ' (não fui)' : o.tentative ? ' (a confirmar)' : ''}${o.routine ? ' (rotina)' : ''}`,
  cls: [o.routine && 'is-routine', ctx.showConflicts && ctx.conflictKeys.has(o.key) && 'is-conflict', o.skip && 'is-skip', o.went && 'is-went', o.tentative && 'is-tentative'].filter(Boolean).join(' '),
  cat: o.ev.categoria, readOnly: isExternal(o.ev), canDay: canChangeDay(o.ev),
});

// Onde a grade abre: o que o André rolou por último; na 1ª vez, 1 h antes de agora (semana de hoje) ou o 1º compromisso.
function gridScroll(hasToday, items) {
  if (ctx.scrollMin == null) {
    const first = items.length ? Math.min(...items.map((it) => it.start)) : null;
    ctx.scrollMin = scrollStartMin({ nowMin: hasToday ? D().nowMinutes() : null, firstMin: first });
  }
  return ctx.scrollMin;
}
const gridOptions = () => ({ hourPx: ctx.hourPx, corner: zoomControl(), onScroll: (m) => { if (ctx) ctx.scrollMin = m; } });

function weekView() {
  const { startOfWeek, addDays, today, WEEKDAYS_SHORT } = D();
  const start = startOfWeek(ctx.cursor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const isos = days.map(iso);
  const map = byDate(withRoutine(isos[0], isos[6]));
  const todayIso = iso(today());
  const items = [];
  isos.forEach((di, i) => { for (const o of (map.get(di) || []).filter((x) => !x.allDay)) items.push(occItem(o, i)); });
  const ti = isos.indexOf(todayIso);
  const head = (d, di) => h('button', {
    class: `ag-wk-day${isRed(di) ? ' is-red' : ''}${di === todayIso ? ' is-today' : ''}${di === ctx.selected ? ' is-selected' : ''}`,
    type: 'button', onClick: () => { ctx.selected = di; render(); },
  }, h('span', { class: 'small', text: WEEKDAYS_SHORT[d.getDay()] }), h('span', { class: 'num', text: String(d.getDate()) }));
  const allDay = (di) => {
    const hol = holidaysOn(di)[0];
    return [
      hol ? h('span', { class: `ag-hol is-${hol.type}`, title: hol.name, text: hol.name }) : null,
      ...(map.get(di) || []).filter((o) => o.allDay).map((o) => catVar(h('button', {
        class: `ag-chip is-allday${o.routine ? ' is-routine' : ''}${o.skip ? ' is-skip' : ''}${o.went ? ' is-went' : ''}${o.tentative ? ' is-tentative' : ''}`, type: 'button', title: `${o.ev.titulo}${o.tentative ? ' (a confirmar)' : ''}`, text: o.ev.titulo, onClick: () => openEditor(o.ev, di),
      }), o.ev.categoria)),
    ];
  };
  const grid = timeGrid({
    ...gridOptions(),
    days: days.map((d, i) => ({ today: isos[i] === todayIso, head: head(d, isos[i]), allDay: allDay(isos[i]) })),
    items,
    scrollMin: gridScroll(ti >= 0, items),
    nowLine: ti >= 0 ? { dayIdx: ti, min: D().nowMinutes() } : null,
    onOpen: (it) => openEditor(it.o.ev, it.o.date),
    onMove: (it, res, how) => moveOcc(it.o, res, isos[it.dayIdx + (res.dDays || 0)] || it.o.date, how),
    onCreate: (i, s, e) => openEditor(null, isos[i], hhmm(s), null, endText(e)),
  });
  return h('div', { class: 'ag-week' }, grid);
}

// Arrastar/esticar: grava só data/inicio/fim, uma vez. Série (semanal, mensal…) anda junto; o aviso diz isso e oferece Desfazer.
async function moveOcc(o, res, targetIso, how = {}) {
  if (!ctx) return;
  const { ev, date } = o;
  const change = {};
  const nd = movedDate(ev, date, targetIso);
  if (nd !== ev.data) change.data = nd;
  if (res.start != null) {
    change.inicio = hhmm(res.start);
    // Fim: muda ao esticar, ou ao mover quando ele é depois do início (fim "antes" do início = passa da meia-noite: fica).
    const s0 = parseTime(ev.inicio);
    const f0 = parseTime(ev.fim);
    if (res.resized || (f0 !== null && s0 !== null && f0 > s0)) change.fim = endText(res.end);
  }
  const { fromISO, WEEKDAYS_SHORT } = D();
  const t = fromISO(targetIso);
  const when = `${WEEKDAYS_SHORT[t.getDay()]} ${t.getDate()}${res.start != null ? ` · ${hhmm(res.start)}–${endText(res.end)}` : ''}`;
  const series = ev.repete && ev.repete !== 'nao';
  try {
    const u = await ctx.org.moveEvent(ev, change);
    if (!u || !ctx) return;
    ctx.undo = u;
    // M45: com o dia mudando, as marcas ✓ Fui / Não vou andaram junto (moveEventText).
    const marks = change.data && ((ev.fui && ev.fui.size) || (ev.naoVou && ev.naoVou.size)) ? 'as marcas ✓/✗ foram junto' : '';
    const note = [series ? 'vale para a série toda' : '', marks].filter(Boolean).join('; ');
    ctx.api.ui.toast(`${ev.titulo}: ${when}${note ? ` (${note})` : ''}. Ctrl+Z desfaz.`, { type: 'ok', action: { label: 'Desfazer', onClick: () => undoLast(u) } });
    if (how.keyboard) { ctx.refocus = { path: u.path, dateIso: targetIso, until: Date.now() + 2500 }; refocus(); } // o teclado continua no mesmo bloco (render() reaplica)
  } catch (err) {
    if (ctx) { ctx.api.ui.toast(err.message, { type: 'error' }); render(); }
  }
}

// Depois de mover pelo teclado (Alt+setas), devolve o foco ao bloco (o id muda se o arquivo foi renomeado ou o dia mudou).
function refocus() {
  if (!ctx || !ctx.refocus) return;
  if (Date.now() > ctx.refocus.until) { ctx.refocus = null; return; } // só logo depois da tecla (o watcher redesenha de novo)
  const a = document.activeElement;
  if (a && a !== document.body && !ctx.el.contains(a)) return; // não rouba o foco de outro lugar
  const { path, dateIso } = ctx.refocus;
  const blocks = [...ctx.el.querySelectorAll('.gr-ev')].filter((b) => b.dataset.id.startsWith(`${path}@`));
  const dow = String(D().fromISO(dateIso).getDay());
  const b = blocks.find((x) => x.dataset.id.endsWith(`@${dateIso}`) || x.dataset.id.endsWith(`@${dow}`)) || blocks[0];
  if (b) b.focus();
}

// Ctrl+Z (ou o Desfazer do aviso): desfaz o último movimento. O botão de um aviso antigo não desfaz um movimento mais novo.
async function undoLast(which = null) {
  const u = ctx && ctx.undo;
  if (!u) return;
  if (which && which !== u) { ctx.api.ui.toast('Só dá para desfazer o último movimento.', { type: 'info' }); return; }
  ctx.undo = null;
  try {
    const ok = await ctx.org.undoMove(u);
    if (ctx) ctx.api.ui.toast(ok ? 'Desfeito: voltou para onde estava.' : 'A nota mudou depois do arraste (Obsidian ou outra tela); não desfiz.', { type: ok ? 'ok' : 'info' });
  } catch (err) { if (ctx) ctx.api.ui.toast(err.message, { type: 'error' }); }
}
// M44: Mês — arrastar um compromisso de um dia para outro (a hora fica). Só a data muda; grava ao soltar; Esc cancela.
function onMonthPointerDown(e) {
  if (e.button !== 0) return;
  const chip = e.target.closest('.ag-chip[data-key]');
  if (!chip) return;
  const o = ctx.monthOccs.get(chip.dataset.key);
  if (!o || isExternal(o.ev)) return;
  const st = { x0: e.clientX, y0: e.clientY, moved: false, ghost: null, target: null };
  const setTarget = (cell) => {
    if (st.target === cell) return;
    if (st.target) st.target.classList.remove('is-drop');
    st.target = cell;
    if (cell) cell.classList.add('is-drop');
  };
  const done = (commit) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('pointercancel', cancel, true); // 0.14.2
    window.removeEventListener('blur', cancel);
    document.body.classList.remove('gr-dragging');
    if (st.ghost) st.ghost.remove();
    chip.classList.remove('is-dragging');
    const target = st.target;
    setTarget(null);
    if (!st.moved || !ctx) return; // 0.14.2: a aba pode ter sido fechada no meio do arraste
    ctx.suppressCellClick = Date.now() + 400;
    if (commit && target && target.dataset.date && target.dataset.date !== o.date) moveOcc(o, { start: null }, target.dataset.date);
  };
  const move = (ev) => {
    if (!st.moved) {
      if (Math.hypot(ev.clientX - st.x0, ev.clientY - st.y0) < 4) return;
      st.moved = true;
      document.body.classList.add('gr-dragging');
      chip.classList.add('is-dragging');
      st.ghost = chip.cloneNode(true);
      st.ghost.classList.add('ag-chip-ghost');
      st.ghost.style.width = `${chip.offsetWidth}px`;
      document.body.append(st.ghost);
    }
    st.ghost.style.left = `${ev.clientX + 8}px`;
    st.ghost.style.top = `${ev.clientY + 6}px`;
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    setTarget(under && under.closest('.ag-cell[data-date]'));
  };
  const up = () => done(true);
  const cancel = () => done(false); // 0.14.2: toque/caneta cancelado ou janela perdeu o foco
  const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); } };
  e.preventDefault();
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('pointercancel', cancel, true); // 0.14.2
  window.addEventListener('blur', cancel);
}
// Painel do dia -----------------------------------------------------------------------------------
// M25: "Não vou" deixa o compromisso visível, riscado (vale só para esta data).
// M34: presença em 3 estados (sem marcação · ✓ Fui · Não fui), exclusivos; "Fui" só depois do início.
const skipButton = (o) => presenceButtons({ api: ctx.api, org: ctx.org, o, cls: 'ag-skip-btn' });

function dayPanel() {
  const { fromISO, formatLong, capitalize } = D();
  const di = ctx.selected;
  const occs = ctx.view === 'semana' ? withRoutine(di, di) : appts(di, di);
  const hols = holidaysOn(di);
  return h('section', { class: 'card ag-day' },
    h('header', { class: 'ag-day-head' },
      h('h2', { class: `ag-day-title${isRed(di) ? ' is-red' : ''}`, text: capitalize(formatLong(fromISO(di))) }),
      h('button', { class: 'btn', type: 'button', text: '+ Evento neste dia', onClick: () => openEditor(null, di) })),
    hols.length ? h('p', { class: 'ag-day-hols' }, hols.map((x) => h('span', { class: `ag-hol is-${x.type}`, text: `${x.name}${x.type === 'facultativo' ? ' (ponto facultativo)' : ''}` }))) : null,
    occs.length
      ? h('ul', { class: 'ag-day-list' }, occs.map((o) => h('li', { class: `ag-day-item${o.routine ? ' is-routine' : ''}${o.skip ? ' is-skip' : ''}${o.went ? ' is-went' : ''}${o.tentative ? ' is-tentative' : ''}` },
        catVar(h('button', { class: 'ag-day-row', type: 'button', onClick: () => openEditor(o.ev, di) },
          h('span', { class: 'ag-day-time mono', text: timeLabel(o) }),
          h('span', { class: 'ag-day-main' },
            h('span', { class: 'ag-day-ev' }, o.ev.titulo, presenceMark(o, { api: ctx.api })),
            h('span', { class: 'small muted', text: [categoryLabel(o.ev.categoria), o.ev.local, o.ev.repete !== 'nao' ? `↻ ${REPETE_LABEL[o.ev.repete].toLowerCase()}` : null].filter(Boolean).join(' · ') }))), o.ev.categoria),
        skipButton(o))))
      : h('p', { class: 'muted', text: 'Nenhum compromisso. Dê dois cliques num dia para criar; a rotina fica na visão Rotina (ou ligue ↻ Rotina na Semana).' }));
}

// Editor ----------------------------------------------------------------------------------------
function openEditor(ev, date, startTime, repete, endTime) {
  ctx.editing = { ev, date, startTime, repete, endTime };
  render();
}

function renderEditor() {
  const { ev, date, startTime, repete, endTime } = ctx.editing;
  ctx.el.replaceChildren(eventEditor({
    api: ctx.api, org: ctx.org, ev, date, startTime, endTime, repete: repete || 'nao',
    onDone: (saved) => {
      if (saved && !isRoutine(saved)) {
        ctx.selected = saved.data;
        const d = D().fromISO(saved.data);
        ctx.cursor = ctx.view === 'mes' ? new Date(d.getFullYear(), d.getMonth(), 1) : d;
      }
      ctx.editing = null;
      render();
    },
  }));
}

// ----------------------------------------------------------------------------------------------
function render() {
  if (!ctx) return;
  // M44: com um arraste em andamento, não redesenha (o bloco sumiria da mão); tenta de novo logo depois de soltar.
  // 0.14.2: trava de segurança: se a marca de arraste ficar presa 30 s de relógio (evento perdido), desenha assim mesmo.
  if (document.body.classList.contains('gr-dragging')) {
    ctx.deferSince = ctx.deferSince || Date.now();
    if (Date.now() - ctx.deferSince < 30000) { clearTimeout(ctx.deferT); ctx.deferT = setTimeout(render, 250); return; }
    document.body.classList.remove('gr-dragging');
  }
  ctx.deferSince = 0;
  if (ctx.editing) { renderEditor(); return; }
  if (ctx.view === 'rotina') {
    clearTimeout(ctx.timer);
    ctx.el.replaceChildren(toolbar(), ...routineView({
      api: ctx.api, org: ctx.org, onEdit: (ev) => openEditor(ev, ctx.selected, null, 'semanal'),
      ...gridOptions(), scrollMin: ctx.scrollMin,
      onMove: (o, res, targetIso, how) => moveOcc(o, res, targetIso, how),
      onCreate: (dateIso, s, e) => openEditor(null, dateIso, hhmm(s), 'semanal', endText(e)),
    }));
    refocus();
    return;
  }
  ctx.conflicts = visibleConflicts();
  ctx.conflictKeys = new Set(ctx.conflicts.flatMap((c) => [c.a.key, c.b.key]));
  ctx.el.replaceChildren(toolbar(), ctx.view === 'mes' ? monthView() : weekView(), ctx.showConflicts ? conflictsPanel(ctx.conflicts) : dayPanel());
  refocus(); // M44: Alt+setas mantém o foco no bloco
  // M34: "✓ Fui" só aparece depois do início: redesenha no próximo início/fim de hoje (timer até a hora, não é polling).
  clearTimeout(ctx.timer);
  const t = iso(D().today());
  const ms = msToNextChange(withRoutine(t, t));
  if (ms !== null) ctx.timer = setTimeout(() => { if (ctx && !ctx.editing) render(); }, ms);
}

// M69: compromisso pedido por um vínculo de cartão: abre o editor dele.
function takeItem() {
  if (!ctx || !ctx.loaded) return;
  const path = ctx.org.takeItemRequest(AGENDA_DIR);
  const ev = path && ctx.org.events.find((e) => e.path === path);
  if (!ev) return;
  if (ctx.editing) { ctx.api.ui.toast('Termine a edição aberta para ver o compromisso.'); return; }
  openEditor(ev, ev.data);
}

export default {
  id: 'agenda',
  title: 'Agenda',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M7.5 13h.01M12 13h.01M16.5 13h.01M7.5 16.5h.01M12 16.5h.01"/></svg>',

  async mount(el, api) {
    const org = organizer(api);
    const t = api.dates.today();
    ctx = { api, el, org, view: 'mes', cursor: new Date(t.getFullYear(), t.getMonth(), 1), selected: api.dates.toISO(t), editing: null, offs: [], showConflicts: false, conflicts: [], conflictKeys: new Set(), showRoutine: false,
      hourPx: DEFAULT_HOUR_PX, scrollMin: null, undo: null, monthOccs: new Map(), suppressCellClick: 0 };
    el.replaceChildren(h('p', { class: 'muted', text: 'Lendo a agenda…' }));
    const [savedView, savedRoutine, savedPx] = await Promise.all([api.config.get('agendaView').catch(() => null), api.config.get('agendaRoutine').catch(() => false), api.config.get('agendaHourPx').catch(() => null)]);
    if (!ctx) return;
    if (HOUR_PX_STEPS.includes(savedPx)) ctx.hourPx = savedPx;
    // M44: Ctrl+Z desfaz o último arraste (fora de campos de texto e do editor).
    const onKey = (e) => {
      if (!ctx || ctx.editing || !ctx.undo || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.key !== 'z' && e.key !== 'Z')) return;
      if (!el.isConnected || el.offsetParent === null) return; // aba escondida
      const tg = e.target;
      if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
      e.preventDefault();
      undoLast();
    };
    document.addEventListener('keydown', onKey);
    ctx.offs.push(() => document.removeEventListener('keydown', onKey));
    if (['mes', 'semana', 'rotina'].includes(savedView)) ctx.view = savedView;
    if (ctx.view === 'semana') ctx.cursor = t;
    ctx.showRoutine = savedRoutine === true;
    // M42: "abre a rotina" (comando antigo, atalho) pede a visão Rotina.
    const takeRequest = () => { const v = org.takeAgendaView(); if (v && ctx && !ctx.editing && ctx.view !== v) { ctx.view = v; render(); } };
    const onShow = () => { takeRequest(); takeItem(); };
    el.addEventListener('module:show', onShow);
    ctx.offs.push(() => el.removeEventListener('module:show', onShow));
    { const v = org.takeAgendaView(); if (v) ctx.view = v; }
    await org.ready();
    ctx.offs.push(org.subscribe(() => { if (ctx && !ctx.editing) render(); }));
    ctx.offs.push(api.dates.onDayChange(() => { if (ctx && !ctx.editing) render(); }));
    render();
    ctx.loaded = true;
    takeItem();
  },

  unmount() {
    if (!ctx) return;
    clearTimeout(ctx.timer);
    for (const off of ctx.offs) off();
    ctx = null;
  },
};
