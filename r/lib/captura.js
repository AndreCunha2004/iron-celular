// 0.29.1: tarefa escrita em português. "pagar boleto sexta !" -> título, prazo e prioridade. Base: AMOR 1.29.0 (lib/captura.js).
// Entende, além dos sinais do arquivo (📅 ⏫ 🔽 ⭐ 📌 #tag): hoje · amanhã · depois de amanhã · segunda…domingo ·
// semana que vem · fim de semana · em N dias / daqui a N dias · dia 15 · 20/12 · 20/12/27 · ! (prioridade alta) · #Estágio.
// Para não comer palavras do título, as datas por extenso só contam no começo ou no fim; com barra, em qualquer lugar.
import { parseTaskText, CATEGORIES, fold } from './tarefas-formato.js';

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const CATS = new Map(CATEGORIES.flatMap((c) => [[fold(c.id), c.id], [fold(c.label), c.id]]));

// Dia da semana (0 = domingo) pelo nome, já sem acento.
const WEEKDAY = { domingo: 0, dom: 0, segunda: 1, seg: 1, terca: 2, ter: 2, quarta: 3, qua: 3, quinta: 4, qui: 4, sexta: 5, sex: 5, sabado: 6, sab: 6 };
const nextWeekday = (base, wd) => plus(base, (wd - base.getDay() + 7) % 7 || 7);

const PRE = '(?:(?:para|pra|at[eé]|na|no|nesta|neste|nessa|nesse|esta|este|essa|esse|daqui a|daqui)\\s+)?';
const WD = '(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|seg|ter|qua|qui|sex|s[áa]b|dom)(?:-feira)?';

// Frases de data: [miolo da regex, (match, base) -> Date | null].
const PHRASES = [
  ['depois de amanh[ãa]', (_m, b) => plus(b, 2)],
  ['amanh[ãa]', (_m, b) => plus(b, 1)],
  ['hoje', (_m, b) => b],
  ['(?:a\\s+)?(?:semana que vem|pr[óo]xima semana)', (_m, b) => nextWeekday(b, 1)],
  ['(?:o\\s+)?fim de semana', (_m, b) => (b.getDay() === 6 || b.getDay() === 0 ? b : nextWeekday(b, 6))],
  ['(?:em\\s+|daqui a\\s+)(\\d{1,3})\\s+dias?', (m, b) => (Number(m[1]) > 0 ? plus(b, Number(m[1])) : null)],
  [`(?:a\\s+|o\\s+)?(?:pr[óo]xim[ao]\\s+)?${WD}(?:\\s+que\\s+vem)?`, (m, b) => nextWeekday(b, WEEKDAY[fold(m[1])])],
  ['dia\\s+(\\d{1,2})', (m, b) => {
    const day = Number(m[1]);
    if (day < 1 || day > 31) return null;
    for (let k = 0; k < 13; k++) { // o primeiro mês, a partir deste, que tem o dia e ainda não passou
      const d = new Date(b.getFullYear(), b.getMonth() + k, day);
      if (d.getDate() === day && d >= b) return d;
    }
    return null;
  }],
];

// Data com barra em qualquer lugar: 20/12, 20/12/27 (sem ano e já passou = ano que vem).
const SLASH = /(^|\s)(?:(?:para|pra|at[eé]|em|dia|no dia)\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?=\s|$)/iu;
function slashDate(m, base) {
  const day = Number(m[2]), month = Number(m[3]) - 1;
  const vale = (ano) => { const d = new Date(ano, month, day); return d.getMonth() === month && d.getDate() === day ? d : null; };
  if (m[4]) return vale(Number(m[4].length === 2 ? `20${m[4]}` : m[4]));
  const d = vale(base.getFullYear());
  return d && d >= base ? d : vale(base.getFullYear() + 1);
}

// text -> { title, due, prio, star, pin, category, tags }
export function parseQuick(text, today = new Date()) {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const p = parseTaskText(String(text || ''));
  let { prio, due, category } = p;
  let s = ` ${p.title} `;

  const tags = [];
  for (const tag of p.tags) {
    const c = CATS.get(fold(tag));
    if (c && !category) category = c; else if (!c || c !== category) tags.push(tag);
  }
  if (category && !tags.includes(category) && p.category) tags.push(category);

  s = s.replace(/\s!{1,3}(?=\s)/g, () => { if (prio === 'media') prio = 'alta'; return ' '; });

  if (!due) {
    const m = SLASH.exec(s);
    const d = m && slashDate(m, base);
    if (d) { due = iso(d); s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; }
  }
  for (const [core, fn] of due ? [] : PHRASES) {
    for (const [re, noFim] of [[new RegExp(`\\s${PRE}${core}\\s*$`, 'iu'), true], [new RegExp(`^\\s*${PRE}${core}(?=\\s)`, 'iu'), false]]) {
      const m = re.exec(s);
      const d = m && fn(m, base);
      if (!d) continue;
      if (noFim && /\s(?:de|do|da|dos|das)\s*$/iu.test(s.slice(0, m.index + 1))) continue; // "conta de hoje": é título
      const rest = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
      if (!rest.trim()) continue; // só a data ("sexta"): fica como título
      due = iso(d);
      s = rest;
      break;
    }
    if (due) break;
  }

  return { title: s.replace(/\s+/g, ' ').trim(), due, prio, star: p.star, pin: p.pin, category, tags };
}
