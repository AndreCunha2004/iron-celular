// M44 (0.14): lógica pura da grade de horários da Agenda (Semana) e da Rotina, sem DOM (testes: scripts/test-m44.mjs).
// - minutos <-> pixels, encaixe de 15 min;
// - resultado de arrastar (mover / esticar / criar), limitado ao dia;
// - data nova de um evento movido de um dia para outro (série semanal anda junto; dias úteis e todo dia só mudam a hora);
// - moveEventText: grava só as linhas data / inicio / fim da nota (o resto do arquivo fica intacto);
// - isExternal: compromisso que veio do Outlook (ou outra agenda) é só leitura na grade.
import { parseFrontmatter, dateListOf } from './organizador.js';
import { splitLines, joinLines } from './tarefas-formato.js';
import { fromISO, toISO, addDays } from './dates.js';

export const SNAP = 15; // minutos
export const DAY_MIN = 24 * 60;
export const HOUR_PX_STEPS = [30, 44, 60, 80]; // zoom da grade (altura de 1 hora)
export const DEFAULT_HOUR_PX = 44;

const pad = (n) => String(n).padStart(2, '0');
export const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
// Fim gravado na nota: 24:00 não é hora válida (parseTime), então o fim do dia vira 23:59.
export const endText = (min) => (min >= DAY_MIN ? '23:59' : hhmm(min));
export const snap = (min, step = SNAP) => Math.round(min / step) * step;
export const snapDown = (min, step = SNAP) => Math.floor(min / step) * step;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Zoom: próximo degrau (dir = +1 aumenta, -1 diminui). Valor fora da lista volta para o padrão.
export function zoomStep(cur, dir) {
  const i = HOUR_PX_STEPS.indexOf(cur);
  if (i < 0) return DEFAULT_HOUR_PX;
  return HOUR_PX_STEPS[clamp(i + dir, 0, HOUR_PX_STEPS.length - 1)];
}

export const minToY = (min, hourPx, fromHour = 0) => ((min - fromHour * 60) / 60) * hourPx;
export const yToMin = (y, hourPx, fromHour = 0) => fromHour * 60 + (y / hourPx) * 60;

// Onde a grade começa a mostrar: 1 h antes de agora (se a semana tem hoje) ou no primeiro compromisso; nunca antes das 0 h.
export function scrollStartMin({ nowMin = null, firstMin = null, fallback = 7 * 60 } = {}) {
  if (nowMin != null) return clamp(snapDown(nowMin - 60, 60), 0, DAY_MIN - 60);
  if (firstMin != null) return clamp(snapDown(firstMin - 30, 60), 0, DAY_MIN - 60);
  return fallback;
}

// Resultado de um arraste, em minutos do dia. Tudo encaixa em 15 min e fica dentro do dia (0:00–24:00).
//   move:   { start, end, dMin, dDays }      → mantém a duração
//   resize: { start, end, dMin }             → muda só o fim (mínimo 15 min)
//   create: { anchor, cur }                  → do ponto em que apertou até onde soltou (mínimo 15 min; clique = 1 h)
export function dragResult(g) {
  if (g.mode === 'move') {
    const dur = Math.max(SNAP, g.end - g.start);
    const start = clamp(snap(g.start + g.dMin), 0, DAY_MIN - dur);
    return { start, end: start + dur, dDays: g.dDays || 0 };
  }
  if (g.mode === 'resize') {
    const end = clamp(snap(g.end + g.dMin), g.start + SNAP, DAY_MIN);
    return { start: g.start, end, dDays: 0 };
  }
  if (g.mode === 'create') {
    const a = snapDown(g.anchor);
    if (g.cur == null || Math.abs(g.cur - g.anchor) < SNAP / 2) {
      const start = clamp(a, 0, DAY_MIN - 60);
      return { start, end: start + 60, dDays: 0 };
    }
    // para baixo: do quarto de hora em que apertou até o encaixe mais perto; para cima: do encaixe de cima até o fim desse quarto de hora
    let s = g.cur >= g.anchor ? a : snapDown(g.cur);
    let e = g.cur >= g.anchor ? Math.max(a + SNAP, snap(g.cur)) : a + SNAP;
    s = clamp(s, 0, DAY_MIN - SNAP);
    e = clamp(e, s + SNAP, DAY_MIN);
    return { start: s, end: e, dDays: 0 };
  }
  throw new Error(`Arraste desconhecido: ${g.mode}`);
}

// Diferença em dias entre duas datas ISO (b - a).
export function daysBetween(a, b) {
  const da = fromISO(a);
  const db = fromISO(b);
  return Math.round((Date.UTC(db.getFullYear(), db.getMonth(), db.getDate()) - Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())) / 86400000);
}
export const shiftISO = (iso, days) => toISO(addDays(fromISO(iso), days));

// Pode trocar de dia? Todo dia e dias úteis não têm "um dia" (só a hora muda).
export const canChangeDay = (ev) => !['diario', 'dias_uteis'].includes(ev.repete);

// Data nova do evento quando a ocorrência de occDate vai para targetDate.
//   avulso → a data do destino; semanal/mensal/anual → a série anda o mesmo número de dias; todo dia/dias úteis → igual.
export function movedDate(ev, occDate, targetDate) {
  if (!canChangeDay(ev) || occDate === targetDate) return ev.data;
  if (!ev.repete || ev.repete === 'nao') return targetDate;
  return shiftISO(ev.data, daysBetween(occDate, targetDate));
}

// Só leitura: compromisso trazido de outra agenda. Frontmatter `origem: outlook` (ou teams, google, ics, externo…),
// `somente_leitura: true` ou um id do Outlook (`outlook_id`). O IRON não arrasta nem estica esses.
export const EXTERNAL_ORIGINS = new Set(['outlook', 'teams', 'google', 'gcal', 'ics', 'externo', 'externa', 'exchange', 'm365', 'microsoft']);
export function isExternal(ev) {
  if (!ev) return false;
  if (ev.somenteLeitura) return true;
  return !!ev.origem && EXTERNAL_ORIGINS.has(String(ev.origem).toLowerCase());
}

// Grava a mudança de horário/dia numa nota de evento mexendo SÓ nas linhas data, inicio e fim.
// change = { data?, inicio?, fim? } (undefined = não mexe; fim null = tira o fim). Chave que falta entra antes do "---".
// Sem frontmatter (não é evento): devolve o texto igual.
export function moveEventText(text, change) {
  const fm = parseFrontmatter(text || '');
  if (!fm) return text;
  const doc = splitLines(text);
  const { lines } = doc;
  const want = {
    data: change.data !== undefined ? `data: ${change.data}` : null,
    inicio: change.inicio !== undefined ? (change.inicio ? `inicio: "${change.inicio}"` : 'inicio:') : null,
    fim: change.fim !== undefined ? (change.fim ? `fim: "${change.fim}"` : 'fim:') : null,
  };
  const same = (key, line) => {
    const cur = fm.data[key];
    const curText = cur == null ? '' : typeof cur === 'number' ? hhmm(cur) : String(cur).slice(0, key === 'data' ? 10 : 5);
    const val = change[key] == null ? '' : String(change[key]);
    return curText === val || line === want[key];
  };
  let insertAt = fm.close;
  let changed = false;
  for (const key of ['data', 'inicio', 'fim']) {
    if (want[key] === null) continue;
    const at = fm.keyLine[key];
    if (at !== undefined) {
      if (!same(key, lines[at])) { lines[at] = want[key]; changed = true; }
    } else if (change[key]) {
      lines.splice(insertAt, 0, want[key]);
      insertAt++;
      changed = true;
    }
  }
  // M45 (0.15): o dia mudou → as marcas de presença (fui:, nao_vou:) andam o mesmo número de dias, na mesma gravação.
  // Antes ficavam nas datas antigas: o histórico de ✓ sumia da tela e um "não vou" futuro deixava de valer.
  // As listas ficam no frontmatter, antes do fecho; as linhas novas de data/inicio/fim entram no fecho, então os
  // números de linha das listas não mudam. De baixo para cima, para uma lista em bloco não deslocar a outra.
  const oldDay = /^\d{4}-\d{2}-\d{2}/.exec(String(fm.data.data || ''));
  const days = change.data && oldDay && change.data !== oldDay[0] ? daysBetween(oldDay[0], change.data) : 0;
  if (days) {
    // M50: "a confirmar" anda junto
    const lists = ['fui', 'nao_vou', 'a_confirmar'].map((key) => ({ key, ...dateListOf(text, key) })).filter((l) => l.line >= 0 && l.dates.length)
      .sort((a, b) => b.line - a.line);
    // "Fui" que cairia no futuro sai (não dá para ter ido a algo que ainda não aconteceu; o app só oferece "Fui" depois do início).
    const todayIso = change.today || toISO(new Date());
    for (const l of lists) {
      let moved = [...new Set(l.dates.map((d) => toISO(addDays(fromISO(d), days))))].sort();
      if (l.key === 'fui') moved = moved.filter((d) => d <= todayIso);
      lines.splice(l.line, l.count, ...(moved.length ? [`${l.key}: [${moved.join(', ')}]`] : []));
      changed = true;
    }
  }
  return changed ? joinLines(doc) : text;
}

// Colunas lado a lado quando os blocos se sobrepõem (mesma regra da Semana desde a 0.3).
export function lanes(list) {
  const sorted = [...list].sort((a, b) => a.start - b.start || b.end - a.end);
  const ends = [];
  for (const o of sorted) {
    let lane = ends.findIndex((e) => e <= o.start);
    if (lane < 0) { lane = ends.length; ends.push(0); }
    ends[lane] = o.end;
    o.lane = lane;
  }
  for (const o of sorted) o.lanes = ends.length;
  return sorted;
}
