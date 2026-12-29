// Rotina: tabela do que se repete toda semana (aulas, estágio…). Lê os mesmos eventos de wiki/Agenda/ (repete:
// semanal, dias_uteis ou diario). M42 (0.13): a Rotina virou uma visão da aba Agenda (Mês · Semana · Rotina);
// routineView() é usada por ela. O módulo continua aqui para quem ligar a aba antiga no modules.json.
import { h } from '../../lib/dom.js';
import { organizer, categoryLabel, routineWeekdays } from '../../lib/organizador.js';
import { fromISO, parseTime } from '../../lib/dates.js';
import { timeGrid } from '../../lib/grade-ui.js';
import { isExternal, canChangeDay, scrollStartMin, DEFAULT_HOUR_PX } from '../../lib/grade.js';
import { REPETE_LABEL } from '../../lib/recorrencia.js';
import { eventEditor } from '../../lib/evento-editor.js';

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // segunda primeiro, como grade de aulas
const DAY_NAME = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const catVar = (el, cat) => { if (cat) el.style.setProperty('--cat', `var(--cat-${cat})`); return el; };
export const slotOf = (ev) => (ev.dia_todo ? 'dia todo' : `${ev.inicio}${ev.fim ? `–${ev.fim}` : ''}`);
const bySlot = (a, b) => (a === b ? 0 : a === 'dia todo' ? -1 : b === 'dia todo' ? 1 : a.localeCompare(b));

// M44 (0.14): a tabela por faixa de horário virou grade de horários (seg–dom), maior e com zoom, como a Semana da Agenda.
// Com onMove/onCreate (Agenda), arrastar muda dia e hora da atividade, puxar a borda muda a duração e arrastar num
// espaço vazio cria uma atividade semanal. Sem eles (aba antiga), a grade só mostra e abre o editor.
function routineGrid({ api, active, todayIso, onEdit, hourPx = DEFAULT_HOUR_PX, scrollMin = null, onScroll, onMove, onCreate, corner }) {
  const D = api.dates;
  const todayDow = D.fromISO(todayIso).getDay();
  // 0.14.2: a grade vai de seg a dom, então a semana começa na SEGUNDA e domingo é o do fim (+6). Antes o domingo era o
  // do início da semana (dom–sáb) e arrastar sáb→dom recuava a data 6 dias. Hoje domingo = a segunda é 6 dias atrás.
  const monday = D.addDays(D.startOfWeek(D.fromISO(todayIso)), todayDow === 0 ? -6 : 1);
  const isoOf = (dow) => D.toISO(D.addDays(monday, dow === 0 ? 6 : dow - 1));
  // Seg a sex sempre; sábado e domingo só se houver algo neles.
  const dows = DAY_ORDER.filter((dow) => (dow >= 1 && dow <= 5) || active.some((ev) => routineWeekdays(ev).includes(dow)));
  const isos = dows.map(isoOf);
  const items = [];
  const allDay = dows.map(() => []);
  for (const ev of active) {
    const start = parseTime(ev.inicio);
    let end = parseTime(ev.fim);
    if (start !== null && (end === null || end <= start)) end = Math.min(start + 60, 24 * 60);
    routineWeekdays(ev).forEach((dow) => {
      const i = dows.indexOf(dow);
      if (i < 0) return;
      const o = { ev, date: isos[i], start, end, key: `${ev.path}@${dow}` };
      if (ev.dia_todo || start === null) {
        allDay[i].push(catVar(h('button', { class: 'ag-chip is-allday', type: 'button', title: ev.titulo, text: ev.titulo, onClick: () => onEdit(ev) }), ev.categoria));
        return;
      }
      items.push({
        id: o.key, dayIdx: i, start, end, o, title: ev.titulo, cat: ev.categoria,
        label: `${ev.titulo}${ev.local ? ` · ${ev.local}` : ''} · ${when(ev)}`,
        cls: `rt-ev${ev.data > todayIso ? ' is-future' : ''}`, readOnly: isExternal(ev), canDay: canChangeDay(ev),
      });
    });
  }
  const first = items.length ? Math.min(...items.map((it) => it.start)) : null;
  const top = scrollMin != null ? scrollMin : scrollStartMin({ firstMin: first });
  if (onScroll && scrollMin == null) onScroll(top);
  const grid = timeGrid({
    days: dows.map((dow, i) => ({
      today: dow === todayDow, allDay: allDay[i],
      head: h('span', { class: `ag-wk-day rt-gday${dow === todayDow ? ' is-today' : ''}${dow === 0 ? ' is-red' : ''}`, text: D.WEEKDAYS_SHORT[dow] }),
    })),
    items, hourPx, scrollMin: top, onScroll, corner,
    nowLine: dows.includes(todayDow) ? { dayIdx: dows.indexOf(todayDow), min: D.nowMinutes() } : null,
    onOpen: (it) => onEdit(it.o.ev),
    onMove: onMove ? (it, res, how) => onMove(it.o, res, isos[it.dayIdx + (res.dDays || 0)] || it.o.date, how) : null,
    onCreate: onCreate ? (i, s, e) => onCreate(isos[i], s, e) : null,
  });
  grid.classList.add('rt-grid');
  return h('section', { class: 'card rt-card' }, grid);
}
const when = (ev) => (ev.repete === 'semanal' ? `toda ${DAY_NAME[fromISO(ev.data).getDay()]}` : REPETE_LABEL[ev.repete].toLowerCase());

// Visão da rotina (grade + detalhes + encerradas). onEdit(ev|null) abre o editor de quem chamou.
export function routineView({ api, org, onEdit, hourPx, scrollMin, onScroll, onMove, onCreate, corner }) {
  const D = api.dates;
  const fmtDay = (iso) => { const d = D.fromISO(iso); return `${d.getDate()} ${D.MONTHS_SHORT[d.getMonth()]}`; };
  const period = (ev, todayIso) => {
    const from = ev.data > todayIso ? `começa ${fmtDay(ev.data)}` : `desde ${fmtDay(ev.data)}`;
    return ev.ate ? `${from} até ${fmtDay(ev.ate)}` : `${from}, sem fim`;
  };

  const details = (list, todayIso, titleText, extraClass = '') => h('section', { class: `card ${extraClass}`.trim() },
    h('h2', { class: 'card-title', text: titleText }),
    h('ul', { class: 'rt-list' }, list.map((ev) => h('li', {},
      catVar(h('button', { class: 'rt-row', type: 'button', onClick: () => onEdit(ev) },
        h('span', { class: 'rt-row-main' },
          h('span', { class: 'rt-row-title', text: ev.titulo }),
          h('span', { class: 'small muted', text: [when(ev), slotOf(ev), period(ev, todayIso), ev.pular_feriados ? 'pula feriados' : null].filter(Boolean).join(' · ') }),
          ev.obs ? h('span', { class: 'small rt-row-obs', text: ev.obs }) : null),
        ev.categoria ? h('span', { class: 'rt-cat', text: categoryLabel(ev.categoria) }) : null), ev.categoria)))));

  const todayIso = D.toISO(D.today());
  const dayRank = (ev) => Math.min(...routineWeekdays(ev).map((dow) => DAY_ORDER.indexOf(dow)), 99);
  const all = org.routine.filter(org.inScope).sort((a, b) => dayRank(a) - dayRank(b) || bySlot(slotOf(a), slotOf(b)) || a.titulo.localeCompare(b.titulo, 'pt-BR'));
  const active = all.filter((ev) => !ev.ate || ev.ate >= todayIso);
  const ended = all.filter((ev) => ev.ate && ev.ate < todayIso);
  return [
    active.length
      ? routineGrid({ api, active, todayIso, onEdit, hourPx, scrollMin, onScroll, onMove, onCreate, corner })
      : h('div', { class: 'empty' }, h('strong', { text: 'Nenhuma atividade semanal' }), h('span', { text: 'Crie uma com "Nova atividade" (aula, treino, estágio…).' })),
    active.length ? details(active, todayIso, 'Detalhes') : null,
    ended.length ? details(ended, todayIso, `Encerradas · ${ended.length}`, 'rt-ended') : null,
  ].filter(Boolean);
}

// Aba antiga (fora do modules.json desde a 0.13) -----------------------------------------------------
let ctx = null;
function render() {
  if (!ctx) return;
  if (ctx.editing) {
    ctx.el.replaceChildren(eventEditor({
      api: ctx.api, org: ctx.org, ev: ctx.editing.ev, date: ctx.api.dates.toISO(ctx.api.dates.today()), repete: 'semanal',
      onDone: () => { ctx.editing = null; render(); },
    }));
    return;
  }
  const onEdit = (ev) => { ctx.editing = { ev }; render(); };
  ctx.el.replaceChildren(
    h('header', { class: 'rt-head' },
      h('div', {},
        h('h1', { class: 'display', text: 'Rotina' }),
        h('span', { class: 'small muted', text: 'O que se repete toda semana.' })),
      h('button', { class: 'btn btn-primary', type: 'button', text: 'Nova atividade', onClick: () => onEdit(null) })),
    ...routineView({ api: ctx.api, org: ctx.org, onEdit }));
}

export default {
  id: 'rotina',
  title: 'Rotina',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 4v16M15 4v16M3 14.5h18"/></svg>',

  async mount(el, api) {
    const org = organizer(api);
    ctx = { api, el, org, editing: null, offs: [] };
    el.replaceChildren(h('p', { class: 'muted', text: 'Lendo a rotina…' }));
    await org.ready();
    ctx.offs.push(org.subscribe(() => { if (ctx && !ctx.editing) render(); }));
    ctx.offs.push(api.dates.onDayChange(() => { if (ctx && !ctx.editing) render(); }));
    render();
  },

  unmount() {
    if (!ctx) return;
    for (const off of ctx.offs) off();
    ctx = null;
  },
};
