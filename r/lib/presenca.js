// M34: presença num compromisso (uma ocorrência): sem marcação · Fui · Não fui (M50: + A confirmar). Usado por Agenda,
// Hoje e Kanban (período). Os botões são liga/desliga e exclusivos; gravam no frontmatter da nota (fui: / nao_vou: /
// a_confirmar:) via org.setPresence. "Fui" só aparece a partir do horário de início (compromisso futuro oferece
// "A confirmar" e "Não vou").
import { h } from './dom.js';
import { canMarkWent } from './organizador.js';

export function presenceButtons({ api, org, o, cls = '' }) {
  const D = api.dates;
  const started = canMarkWent(o, D.toISO(D.today()), D.nowMinutes());
  const set = async (state) => {
    try { await org.setPresence(o.ev, o.date, state); } catch (err) { api.ui.toast(err.message, { type: 'error' }); }
  };
  const extra = cls ? ` ${cls}` : '';
  const went = started ? h('button', {
    class: `btn btn-ghost pr-btn pr-went${o.went ? ' is-on' : ''}${extra}`, type: 'button', 'aria-pressed': String(!!o.went),
    title: o.went ? 'Tirar a marca "fui" (fica sem marcação)' : 'Marcar que você foi (só nesta data)',
    text: '✓ Fui', onClick: (e) => { e.stopPropagation(); set(o.went ? null : 'fui'); },
  }) : null;
  // M50 (0.16): "A confirmar" = ainda não sei se vou. Aparece antes do início; depois do início, só enquanto estiver
  // marcado (o compromisso que passou "a confirmar" pede Fui/Não fui, e marcar um deles tira o "a confirmar").
  const maybe = !started || o.tentative ? h('button', {
    class: `btn btn-ghost pr-btn pr-maybe${o.tentative ? ' is-on' : ''}${extra}`, type: 'button', 'aria-pressed': String(!!o.tentative),
    title: o.tentative ? 'Tirar o "a confirmar" (passa a contar como certo)' : 'Ainda não sei se vou (só nesta data; continua contando nos conflitos)',
    text: 'A confirmar', onClick: (e) => { e.stopPropagation(); set(o.tentative ? null : 'confirmar'); },
  }) : null;
  const noLabel = started ? 'Não fui' : 'Não vou';
  const skip = h('button', {
    class: `btn btn-ghost pr-btn pr-skip${o.skip ? ' is-on' : ''}${extra}`, type: 'button', 'aria-pressed': String(!!o.skip),
    title: o.skip ? `Tirar o "${noLabel.toLowerCase()}" (volta a contar com este compromisso)` : 'Manter na agenda, riscado (só nesta data; não conta em conflitos)',
    text: noLabel, onClick: (e) => { e.stopPropagation(); set(o.skip ? null : 'nao'); },
  });
  return h('span', { class: 'pr-btns' }, went, maybe, skip);
}

// Marca discreta ao lado do título: "✓" quando a ocorrência está como "fui"; bolinha amarela quando está "a confirmar"
// (M50). Com api, ocorrência que já começou e segue "a confirmar" fica com a bolinha vermelha (conferir: Fui ou Não fui).
export const isDue = (api, o) => !!(api && o && o.tentative && canMarkWent(o, api.dates.toISO(api.dates.today()), api.dates.nowMinutes()));
export function presenceMark(o, { api = null } = {}) {
  const past = isDue(api, o);
  if (o.went) return h('span', { class: 'pr-mark', role: 'img', title: 'Fui', 'aria-label': 'Fui', text: '✓' });
  if (o.tentative) {
    const label = past ? 'A conferir: marque Fui ou Não fui' : 'A confirmar';
    return h('span', { class: `pr-mark pr-mark-maybe${past ? ' is-due' : ''}`, role: 'img', title: label, 'aria-label': label });
  }
  return null;
}
