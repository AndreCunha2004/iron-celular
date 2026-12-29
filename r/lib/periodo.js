// M34: filtro de período do Kanban (substitui a aba Daily). Funções puras: datas dos períodos, regra de quais cartões
// entram, resumo do período (o conteúdo da antiga Daily) e o texto da pauta/nota da daily.
//
// Períodos: tudo (sem filtro) · hoje · ontem (dia útil anterior: pula sábado, domingo e feriado nacional) ·
// semana (segunda a domingo; weekOffset anda semana a semana, 0 = esta semana).
import { toISO, fromISO, addDays, WEEKDAYS_SHORT } from './dates.js';
import { holidaysOn } from './feriados.js';
import { taskName } from './tarefas-formato.js';

export const PERIODS = [['tudo', 'Tudo'], ['hoje', 'Hoje'], ['ontem', 'Ontem'], ['semana', 'Semana']];
export const isPeriod = (v) => PERIODS.some(([id]) => id === v);

const pad = (n) => String(n).padStart(2, '0');

// Dia útil = seg a sex e não é feriado nacional.
export function isWorkday(d) {
  return d.getDay() !== 0 && d.getDay() !== 6 && !holidaysOn(toISO(d)).some((x) => x.type === 'nacional');
}

// Dia útil anterior (mesma regra da antiga Daily): na segunda, a sexta; depois de feriado, o último dia útil antes dele.
export function previousWorkday(fromDate) {
  let d = addDays(fromDate, -1);
  for (let i = 0; i < 15; i++) {
    if (isWorkday(d)) return d;
    d = addDays(d, -1);
  }
  return d;
}

// Segunda-feira da semana de d (semana de segunda a domingo).
export const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));

// Intervalo do período: { period, from, to, weekOffset } (ISO, inclusivo). 'tudo' (ou inválido) = null (sem filtro).
export function periodRange(period, todayDate, weekOffset = 0) {
  const todayIso = toISO(todayDate);
  if (period === 'hoje') return { period, from: todayIso, to: todayIso, weekOffset: 0 };
  if (period === 'ontem') { const p = toISO(previousWorkday(todayDate)); return { period, from: p, to: p, weekOffset: 0 }; }
  if (period === 'semana') {
    const m = addDays(mondayOf(todayDate), 7 * (Number(weekOffset) || 0));
    return { period, from: toISO(m), to: toISO(addDays(m, 6)), weekOffset: Number(weekOffset) || 0 };
  }
  return null;
}

const dayShort = (iso) => { const d = fromISO(iso); return d ? `${WEEKDAYS_SHORT[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : iso; };
const ddmm = (iso) => { const d = fromISO(iso); return d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : iso; };

// Texto curto do período para o topo do resumo.
export function periodLabel(range) {
  if (!range) return 'Tudo';
  if (range.period === 'hoje') return `Hoje · ${dayShort(range.from)}`;
  if (range.period === 'ontem') return `Ontem (dia útil anterior) · ${dayShort(range.from)}`;
  const rel = range.weekOffset === 0 ? 'esta semana' : range.weekOffset === -1 ? 'semana passada' : range.weekOffset === 1 ? 'próxima semana'
    : range.weekOffset < 0 ? `${-range.weekOffset} semanas atrás` : `daqui a ${range.weekOffset} semanas`;
  return `Semana ${ddmm(range.from)} a ${ddmm(range.to)} · ${rel}`;
}

export const inRange = (iso, range) => !!iso && !!range && iso >= range.from && iso <= range.to;

// Em andamento (o "Para validar" da antiga Daily): aberto e na coluna Fazendo, ou aberto com prazo vencido.
export const isOngoing = (t, todayIso) => !t.done && (t.column === 'fazendo' || (!!t.due && t.due < todayIso));

// Regra do quadro filtrado: entra o cartão que tem, dentro do período,
//   1) prazo 📅 do cartão, ou prazo de uma subtarefa aberta;
//   2) conclusão ✅ ou cancelamento ❌;
//   3) registro 💬 (data do registro);
//   4) prioridade ⭐ marcada para um dia do período (cartão aberto);
// e, sempre, o que está em andamento (Fazendo ou atrasado), mesmo sem data no período.
export function cardInPeriod(t, range, todayIso) {
  if (!range) return true;
  const hit = (iso) => inRange(iso, range);
  if (hit(t.due)) return true;
  if (t.done && (hit(t.doneDate) || hit(t.cancelDate))) return true;
  if ((t.logs || []).some((g) => hit(g.date))) return true;
  if (!t.done && (t.subtasks || []).some((s) => s.status === 'open' && hit(s.due))) return true;
  if (!t.done && hit(t.star)) return true; // ⭐ prioridade marcada para um dia do período
  return isOngoing(t, todayIso);
}

// Impedimentos: On hold (aguardando alguém ou algo) + Em espera (adiado por mim).
export const BLOCKED = ['on-hold', 'em-espera'];
export const blockedTag = (t) => (t.column === 'on-hold' ? 'aguardando' : 'em espera');

// Resumo do período (conteúdo da antiga Daily). Recebe os cartões e compromissos JÁ filtrados (quadro + filtro global):
//   tasks: cartões; appts: compromissos do período; todayAppts: compromissos de hoje (usado em "Ontem").
export function periodSummary({ tasks, appts = [], todayAppts = [] }, range, todayIso, maxStars = 3) {
  const open = tasks.filter((t) => !t.done);
  return {
    done: tasks.filter((t) => t.done && !t.cancelled && inRange(t.doneDate, range)),
    appts,
    validate: open.filter((t) => isOngoing(t, todayIso)),
    todayAppts,
    stars: open.filter((t) => t.star === todayIso).slice(0, maxStars),
    blocked: BLOCKED.flatMap((c) => open.filter((t) => t.column === c)),
  };
}

// Bolinha do Kanban (herdada da Daily): quantos cartões estão para validar. Some quando a nota da daily de hoje existe.
export const dailyBadgeCount = (tasks, todayIso, noteSaved) => (noteSaved ? 0 : tasks.filter((t) => isOngoing(t, todayIso)).length);

// Nota da daily (mesmo caminho e formato da aba Daily da 0.6.0) ----------------------------------------------------
export const DAILY_DIR = 'wiki/diario';
export const dailyPath = (iso) => `${DAILY_DIR}/Daily - ${iso}.md`;

const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// Pauta em texto. refIso = dia relatado (Ontem); "fui" aparece como "(fui)"; "não fui" fica de fora.
export function pautaText(data, refIso, todayIso) {
  const time = (o) => (o.allDay ? 'dia todo' : hhmm(o.start));
  const lines = [`# Daily · ${dayShort(todayIso)}`, '', `**Ontem (${dayShort(refIso)})**`];
  const ontem = [
    ...data.done.map((t) => `- Feito: ${taskName(t)}`),
    ...data.appts.filter((o) => !o.skip).map((o) => `- ${time(o)} ${o.ev.titulo}${o.went ? ' (fui)' : o.tentative ? ' (a confirmar)' : ''}`),
  ];
  lines.push(...(ontem.length ? ontem : ['- (nada registrado)']), '');
  lines.push('**Em andamento**', ...(data.validate.length ? data.validate.map((t) => `- ${taskName(t)}${t.due && t.due < todayIso ? ` (atrasada, era ${dayShort(t.due)})` : ''}`) : ['- (nada)']), '');
  const hoje = [
    ...data.stars.map((t) => `- Prioridade: ${taskName(t)}`),
    ...data.todayAppts.filter((o) => !o.skip).map((o) => `- ${time(o)} ${o.ev.titulo}`),
  ];
  lines.push('**Hoje**', ...(hoje.length ? hoje : ['- (nada marcado)']), '');
  lines.push('**Impedimentos**', ...(data.blocked.length ? data.blocked.map((t) => `- ${taskName(t)} (${blockedTag(t)})`) : ['- Nenhum']), '');
  return lines.join('\n');
}

export function dailyNoteText(pauta, todayIso) {
  return ['---', 'tipo: daily', 'tags: [diario, daily]', `criado: ${todayIso}`, '---', '', pauta, ''].join('\n');
}
