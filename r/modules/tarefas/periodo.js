// M34: filtro de período do Kanban (substitui a aba Daily da 0.6.0).
// Seletor "Tudo · Hoje · Ontem · Semana" (+ ‹ › e "Esta semana") e, com um período escolhido, o resumo do período:
// concluídas, compromissos (✓ Fui / Não fui), em andamento/atrasadas, impedimentos e, em "Ontem", o que tem hoje.
// Em "Ontem" ficam as ações da antiga Daily: copiar a pauta, gerar a nota wiki/diario/Daily - AAAA-MM-DD.md e /daily.
// A lógica pura está em lib/periodo.js (testes: node scripts/test-periodo.mjs).
import { h } from '../../lib/dom.js';
import { organizer, taskName, starredOn, MAX_STARS, dueLabel, categoryLabel } from '../../lib/organizador.js';
import {
  PERIODS, periodRange, periodLabel, periodSummary, blockedTag, pautaText, dailyNoteText, dailyPath, DAILY_DIR, dailyBadgeCount,
} from '../../lib/periodo.js';
import { presenceButtons, presenceMark } from '../../lib/presenca.js';
import { warnReopened } from '../../lib/acoes-tarefa.js';

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const catVar = (el, cat) => { if (cat) el.style.setProperty('--cat', `var(--cat-${cat})`); return el; };

// A nota da daily de hoje existe? Consulta a lista da pasta (índice em memória do vault.js) em vez de ler a nota:
// ler uma nota que não existe grava "[erro] ENOENT" no log a cada abertura (ruído herdado da Daily 0.6.0).
export async function dailySaved(api, iso) {
  try { return (await api.vault.list(DAILY_DIR)).some((e) => e.type === 'file' && e.path === dailyPath(iso)); } catch { return false; }
}

// Intervalo atual do Kanban (null = Tudo).
export const currentRange = (ctx) => periodRange(ctx.period, ctx.api.dates.today(), ctx.weekOffset);

// Seletor de período --------------------------------------------------------------------------------------------
// onChange(period, weekOffset) grava e redesenha (no module.js).
export function periodBar(ctx, onChange) {
  const seg = h('div', { class: 'seg tk-period', role: 'radiogroup', 'aria-label': 'Período' },
    PERIODS.map(([id, label]) => h('button', {
      class: `seg-btn${ctx.period === id ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(ctx.period === id), text: label,
      title: { tudo: 'Quadro inteiro, sem filtro de data', hoje: 'O que é de hoje', ontem: 'Dia útil anterior (pula fim de semana e feriado nacional): o resumo da daily', semana: 'Semana de segunda a domingo' }[id],
      onClick: () => { if (ctx.period !== id) onChange(id, 0); },
    })));
  const week = ctx.period === 'semana' ? h('div', { class: 'tk-period-week' },
    h('button', { class: 'icon-btn', type: 'button', title: 'Semana anterior', 'aria-label': 'Semana anterior', text: '‹', onClick: () => onChange('semana', ctx.weekOffset - 1) }),
    h('button', { class: 'icon-btn', type: 'button', title: 'Semana seguinte', 'aria-label': 'Semana seguinte', text: '›', onClick: () => onChange('semana', ctx.weekOffset + 1) }),
    ctx.weekOffset !== 0 ? h('button', { class: 'btn btn-ghost', type: 'button', text: 'Esta semana', onClick: () => onChange('semana', 0) }) : null) : null;
  const range = currentRange(ctx);
  return h('div', { class: 'tk-periodbar' }, seg, week,
    range ? h('span', { class: 'small muted tk-period-label', text: periodLabel(range) }) : null);
}

// Resumo do período -------------------------------------------------------------------------------------------
// acts: { run, completeCard, openDetail, shownTask } vindos do module.js (mesmas regras do quadro).
function collect(ctx, range, acts) {
  const { org, api } = ctx;
  const todayIso = api.dates.toISO(api.dates.today());
  // "Ontem" é a daily: como a antiga aba Daily (e a bolinha), lê TODOS os quadros (só o filtro global vale), para a pauta
  // e a nota não perderem cartões de outros quadros. Hoje e Semana seguem o quadro escolhido + filtro global.
  const tasks = range.period === 'ontem' ? org.tasks.filter((t) => org.inScope(t)) : org.tasks.filter(acts.shownTask);
  const appts = org.appointments(range.from, range.to).filter((o) => org.inScope(o.ev));
  const todayAppts = range.period === 'ontem' ? org.appointments(todayIso, todayIso).filter((o) => org.inScope(o.ev)) : [];
  return { todayIso, data: periodSummary({ tasks, appts, todayAppts }, range, todayIso, MAX_STARS) };
}

function section(title, count, ...body) {
  return h('section', { class: 'pd-sec' },
    h('h3', { class: 'pd-sec-title' }, title, count != null ? h('span', { class: 'pd-count num', text: String(count) }) : null),
    ...body);
}
const empty = (text) => h('p', { class: 'muted pd-empty', text });
const btn = (text, onClick, title) => h('button', { class: 'btn btn-ghost pd-btn', type: 'button', text, title, onClick });

function taskRow(ctx, t, todayIso, actions, acts) {
  const due = t.done ? null : dueLabel(t.due, todayIso);
  return catVar(h('li', { class: 'pd-row' },
    h('button', { class: 'pd-main', type: 'button', title: 'Abrir o cartão', onClick: () => acts.openDetail(t) },
      h('span', { class: 'pd-title', text: taskName(t) }),
      h('span', { class: 'small muted', text: [t.category ? categoryLabel(t.category) : null, due && due.text ? due.text : null, t.boardName && t.boardName !== 'Geral' ? t.boardName : null].filter(Boolean).join(' · ') })),
    h('span', { class: 'pd-actions' }, actions)), t.category);
}

function apptRow(ctx, o, showDay) {
  const D = ctx.api.dates;
  const d = D.fromISO(o.date);
  const day = showDay ? `${D.WEEKDAYS_SHORT[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)} · ` : '';
  return catVar(h('li', { class: `pd-row pd-appt${o.skip ? ' is-skip' : ''}${o.went ? ' is-went' : ''}${o.tentative ? ' is-tentative' : ''}` },
    h('span', { class: 'pd-time mono', text: `${day}${o.allDay ? 'dia todo' : `${hhmm(o.start)}${o.ev.fim ? `–${hhmm(o.end)}` : ''}`}` }),
    h('span', { class: 'pd-main' }, h('span', { class: 'pd-title' }, o.ev.titulo, presenceMark(o, { api: ctx.api }))),
    presenceButtons({ api: ctx.api, org: ctx.org, o, cls: 'pd-btn' })), o.ev.categoria);
}

function starToday(ctx, t, todayIso, acts) {
  const open = ctx.org.tasks.filter((x) => !x.done);
  if (starredOn(open, todayIso).length >= MAX_STARS) { ctx.api.ui.toast(`Já há ${MAX_STARS} prioridades para hoje.`, { type: 'error' }); return; }
  acts.run(() => ctx.org.updateTask(t, { star: todayIso }), 'Fica para hoje (prioridade).');
}

// Ações da daily (só em "Ontem") ---------------------------------------------------------------------------------
async function copyPauta(ctx, text) {
  try { await navigator.clipboard.writeText(text); ctx.api.ui.toast('Pauta copiada.', { type: 'ok' }); } catch { ctx.api.ui.toast('Não consegui copiar. Use "Gerar nota da daily" e copie da nota.', { type: 'error' }); }
}

async function saveDailyNote(ctx, text, todayIso, onSaved) {
  const { api } = ctx;
  const rel = dailyPath(todayIso);
  const note = dailyNoteText(text, todayIso);
  try {
    if (await dailySaved(api, todayIso)) {
      const ok = await api.ui.confirm({ title: 'Substituir a nota da daily de hoje?', message: `A nota "${rel.split('/').pop()}" já existe. O texto dela vai ser trocado pela pauta atual.`, confirmLabel: 'Substituir' });
      if (!ok) return;
      await api.vault.patch(rel, () => note);
      api.ui.toast('Nota da daily atualizada no BRAIN.', { type: 'ok' });
    } else {
      await api.vault.write(rel, note, { create: true });
      api.ui.toast('Nota da daily salva no BRAIN.', { type: 'ok' });
    }
    onSaved();
  } catch (err) {
    api.ui.toast(err.message, { type: 'error' });
  }
}

export function periodSummaryView(ctx, acts) {
  const range = currentRange(ctx);
  if (!range) return null;
  const { api, org } = ctx;
  const { todayIso, data } = collect(ctx, range, acts);
  const isOntem = range.period === 'ontem';
  const multiDay = range.from !== range.to;

  const tools = isOntem ? h('div', { class: 'pd-tools' },
    h('button', { class: 'btn', type: 'button', text: 'Copiar pauta', onClick: () => copyPauta(ctx, pautaText(data, range.from, todayIso)) }),
    h('button', {
      class: `btn${ctx.dailySaved ? '' : ' btn-primary'}`, type: 'button', text: ctx.dailySaved ? 'Nota da daily salva ✓' : 'Gerar nota da daily',
      title: `Grava ${dailyPath(todayIso)}`,
      onClick: () => saveDailyNote(ctx, pautaText(data, range.from, todayIso), todayIso, () => { ctx.dailySaved = true; acts.rerender(); }),
    }),
    h('button', {
      class: 'btn', type: 'button', text: 'Completar com Outlook e Teams',
      title: 'Manda /daily para a aba Claude: lê o dia anterior no Outlook e no Teams e traz para você validar',
      onClick: () => api.claude.send(`/daily ${range.from}`),
    })) : null;

  const done = section(multiDay ? 'Concluídas no período' : 'Feito', data.done.length,
    data.done.length ? h('ul', { class: 'pd-list' }, data.done.map((t) => taskRow(ctx, t, todayIso, [
      btn('Reabrir', () => acts.run(() => org.toggleTask(t)).then((ok) => { if (ok) warnReopened(api, org, t); }), 'Voltar a tarefa para aberta'),
    ], acts)))
      : empty('Nenhuma tarefa concluída no período. Concluiu algo e não marcou? Marque no quadro abaixo.'));

  const appts = section('Compromissos', data.appts.length,
    data.appts.length ? h('ul', { class: 'pd-list' }, data.appts.map((o) => apptRow(ctx, o, multiDay)))
      : empty('Nenhum compromisso no período.'));

  const validate = section('Em andamento e atrasadas', data.validate.length,
    data.validate.length ? h('ul', { class: 'pd-list' }, data.validate.map((t) => taskRow(ctx, t, todayIso, [
      btn('Concluir', () => acts.completeCard(t)),
      t.star === todayIso ? null : btn('Fica para hoje', () => starToday(ctx, t, todayIso, acts), 'Marca como prioridade de hoje (⭐)'),
      t.column === 'on-hold' ? null : btn('On hold', () => acts.comDesfazer(() => org.moveTask(t, 'on-hold', Infinity), 'Movida para On hold.'), 'Aguardando alguém ou algo: move para On hold'),
      t.column === 'em-espera' ? null : btn('Em espera', () => acts.comDesfazer(() => org.moveTask(t, 'em-espera', Infinity), 'Movida para Em espera.'), 'Adiado por você: move para Em espera'),
    ], acts))) : empty('Nada em andamento ou atrasado.'));

  const today = isOntem ? section('Hoje', data.stars.length + data.todayAppts.filter((o) => !o.skip).length,
    data.stars.length ? h('ul', { class: 'pd-list' }, data.stars.map((t) => taskRow(ctx, t, todayIso, [h('span', { class: 'pd-star', title: 'Prioridade de hoje', text: '★' })], acts))) : null,
    data.todayAppts.length ? h('ul', { class: 'pd-list' }, data.todayAppts.map((o) => apptRow(ctx, o, false))) : null,
    !data.stars.length && !data.todayAppts.length ? empty('Nada marcado para hoje.') : null) : null;

  const blocked = section('Impedimentos', data.blocked.length,
    data.blocked.length ? h('ul', { class: 'pd-list' }, data.blocked.map((t) => taskRow(ctx, t, todayIso, [
      h('span', { class: 'small muted', text: blockedTag(t) }),
      btn('Retomar', () => acts.run(() => org.moveTask(t, 'fazendo', Infinity), 'De volta para Fazendo.')),
    ], acts))) : empty('Nenhum impedimento (On hold e Em espera vazias).'));

  const box = h('details', { class: 'card pd', open: ctx.summaryOpen ? true : null },
    h('summary', { class: 'pd-head' },
      h('span', { class: 'pd-h', text: isOntem ? 'Resumo para a daily' : 'Resumo do período' }),
      h('span', { class: 'small muted', text: `${periodLabel(range)}${isOntem ? ' · todos os quadros' : ''}` })),
    tools,
    h('div', { class: 'pd-grid' }, done, appts, validate, today, blocked));
  box.addEventListener('toggle', () => { ctx.summaryOpen = box.open; });
  return box;
}

// Bolinha do Kanban (herdada da Daily) -------------------------------------------------------------------------
// Mesmo número da antiga Daily: cartões em andamento ou atrasados (todos os quadros, filtro global). Zera quando a nota
// wiki/diario/Daily - <hoje>.md existe (o "Gerar nota da daily" encerra o lembrete do dia).
export function watchBadge(api, setBadge) {
  const org = organizer(api);
  const update = async () => {
    try {
      const D = api.dates;
      const todayIso = D.toISO(D.today());
      const saved = await dailySaved(api, todayIso);
      setBadge(dailyBadgeCount(org.tasks.filter((t) => org.inScope(t)), todayIso, saved));
    } catch { /* sem cofre ainda */ }
  };
  org.ready().then(update);
  org.subscribe(update);
  api.dates.onDayChange(update);
  api.vault.onChange((paths) => { if (paths.some((p) => p.startsWith(DAILY_DIR))) update(); });
}
