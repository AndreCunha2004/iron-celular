// Aba Hoje do celular: a folhinha é a tela. A folha do dia ocupa o topo, na cor da paleta (vermelha em domingo e feriado);
// arrastar para o lado arranca a folha e mostra outro dia. Embaixo, as tarefas e os compromissos daquele dia.
// Regras (prioridade, atrasada, agora/em seguida, noite mostra amanhã) são as mesmas da aba do computador.
import { h } from './r/lib/dom.js';
import { organizer, categoryLabel, starredOn, dueLabel, nowAndNext, msToNextChange, MAX_STARS, taskName } from './r/lib/organizador.js';
import { holidaysOn, nextHoliday } from './r/lib/feriados.js';
import { moonPhase, moonSvg } from './r/lib/lua.js';
import { closeWithTrava } from './r/lib/acoes-tarefa.js';
import { oferecerDesfazer } from './r/lib/desfazer.js';
import { concluir, deslizar } from './r/lib/fluido.js';
import { presenceButtons, presenceMark } from './r/lib/presenca.js';

let ctx = null;
const MAIS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const n = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;
const catVar = (el, cat) => { if (cat) el.style.setProperty('--cat', `var(--cat-${cat})`); return el; };
const parado = () => document.body.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;

const abertas = () => ctx.org.tasks.filter((t) => !t.done && ctx.org.inScope(t));
const doDia = (iso) => ctx.org.occurrences(iso, iso).filter((o) => ctx.org.inScope(o.ev));

function grupos(iso, hoje) {
  const lista = abertas();
  const estrelas = starredOn(lista, iso).slice(0, MAX_STARS);
  const usadas = new Set(estrelas);
  const resto = (quem) => lista.filter((t) => !usadas.has(t) && quem(t));
  const g = [['Prioridades', 'estrela', estrelas]];
  if (iso === hoje) g.push(['Atrasadas', 'atraso', resto((t) => t.due && t.due < hoje)]);
  g.push([iso === hoje ? 'Para hoje' : 'Com prazo neste dia', '', resto((t) => t.due === iso)]);
  if (iso === hoje) g.push(['Em andamento', 'fazendo', resto((t) => t.column === 'fazendo' && !(t.due && t.due <= hoje))]);
  return g.filter(([, , l]) => l.length);
}

// A folha ----------------------------------------------------------------------------------------
function folha(iso, hoje, { enfeite = false } = {}) {
  const D = ctx.api.dates;
  const d = D.fromISO(iso);
  const feriados = holidaysOn(iso);
  const nacional = feriados.find((x) => x.type === 'nacional');
  const vermelho = d.getDay() === 0 || !!nacional;
  const lua = moonPhase(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12));
  const icone = h('span', { class: 'dia-lua', 'aria-hidden': 'true' });
  icone.innerHTML = moonSvg(lua); // SVG calculado aqui, sem dado dele
  const prox = nextHoliday(D.toISO(D.addDays(d, 1)));
  const faltam = prox ? D.daysBetween(iso, prox.date) : 0;
  const delta = D.daysBetween(hoje, iso);
  const quando = { 0: 'Hoje', 1: 'Amanhã', [-1]: 'Ontem' }[delta] || (delta > 0 ? `Em ${delta} dias` : `Há ${-delta} dias`);
  return h('div', { class: `dia-folha${vermelho ? ' is-vermelha' : ''}`, 'data-dia': iso, 'aria-hidden': enfeite ? 'true' : null },
    h('div', { class: 'dia-cab' },
      h(enfeite ? 'span' : 'h1', { class: 'dia-semana', text: D.WEEKDAYS[d.getDay()] }),
      h('span', { class: 'dia-mes', text: D.MONTHS[d.getMonth()] })),
    h('div', { class: 'dia-corpo' },
      h('span', { class: 'dia-num', text: String(d.getDate()) }),
      h('div', { class: 'dia-lado' },
        h('strong', { text: quando }),
        h('span', { class: 'dia-fase' }, icone, lua.name),
        nacional ? h('span', { text: nacional.name }) : prox ? h('span', { text: `${prox.name} em ${n(faltam, 'dia', 'dias')}` }) : null)));
}

function semana(iso, hoje) {
  const D = ctx.api.dates;
  const base = D.fromISO(iso < hoje ? iso : hoje);
  const ini = D.daysBetween(D.toISO(base), iso) > 6 ? D.addDays(D.fromISO(iso), -6) : base;
  return h('div', { class: 'dia-dias', role: 'group', 'aria-label': 'Escolher o dia' }, Array.from({ length: 7 }, (_, i) => {
    const d = D.addDays(ini, i);
    const di = D.toISO(d);
    const carga = abertas().filter((t) => t.due === di).length + doDia(di).filter((o) => !o.skip).length;
    return h('button', {
      type: 'button', class: `dia-dia${d.getDay() === 0 || holidaysOn(di).some((x) => x.type === 'nacional') ? ' is-vermelho' : ''}`,
      'aria-pressed': String(di === iso), 'aria-label': `${D.WEEKDAYS[d.getDay()]}, dia ${d.getDate()}, ${carga ? n(carga, 'item', 'itens') : 'livre'}`,
      onClick: () => irPara(di),
    }, h('span', { text: D.WEEKDAYS_SHORT[d.getDay()] }), h('b', { text: String(d.getDate()) }), h('i', { class: carga ? 'tem' : '', 'aria-hidden': 'true' }));
  }));
}

function irPara(iso) {
  if (!ctx || iso === ctx.dia) return;
  const sentido = iso > ctx.dia ? -1 : 1;
  if (parado() || !ctx.topo) { ctx.dia = iso; ctx.escolhido = true; render(); return; }
  porBaixo(iso);
  soltar(sentido, iso);
}

// A folha de baixo já é a do outro dia: o que se vê ao arrastar é o que vai ficar.
function porBaixo(iso) {
  if (ctx.baixo?.dataset.dia === iso) return;
  ctx.baixo?.remove();
  ctx.baixo = folha(iso, ctx.hoje, { enfeite: true });
  ctx.baixo.classList.add('is-baixo');
  ctx.topo.before(ctx.baixo);
}
const vergar = (x) => { ctx.topo.style.transform = `translate(${x}px, ${Math.abs(x) * 0.12}px) rotate(${x * 0.045}deg)`; };
function soltar(sentido, iso) {
  const topo = ctx.topo;
  ctx.topo = null; // um toque a mais não arranca duas vezes
  topo.classList.add('is-solta');
  const de = topo.style.transform || 'none';
  const anim = topo.animate([{ transform: de }, { transform: `translate(${sentido * 130}%, 46%) rotate(${sentido * 24}deg)` }], { duration: 380, easing: 'cubic-bezier(.3, .1, .3, 1)', fill: 'forwards' });
  const fim = () => { if (ctx && ctx.dia !== iso) { ctx.dia = iso; ctx.escolhido = true; render(); } };
  anim.finished.then(fim, fim);
}
function arrastar(topo) {
  let x0 = null;
  let dx = 0;
  const alvo = () => ctx.api.dates.toISO(ctx.api.dates.addDays(ctx.api.dates.fromISO(ctx.dia), dx < 0 ? 1 : -1));
  topo.addEventListener('pointerdown', (e) => { if (e.isPrimary && ctx.topo === topo) { x0 = e.clientX; dx = 0; } });
  topo.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    dx = e.clientX - x0;
    if (Math.abs(dx) < 8 && !topo.classList.contains('is-solta')) return;
    if (!topo.classList.contains('is-solta')) { topo.classList.add('is-solta'); topo.setPointerCapture(e.pointerId); }
    porBaixo(alvo());
    if (!parado()) vergar(dx);
  });
  const fim = (e) => {
    if (x0 === null) return;
    x0 = null;
    if (!topo.classList.contains('is-solta')) return;
    if (e.type === 'pointerup' && Math.abs(dx) > 70) {
      const iso = alvo();
      if (parado()) { ctx.dia = iso; ctx.escolhido = true; render(); } else soltar(dx < 0 ? -1 : 1, iso);
      return;
    }
    const volta = topo.animate([{ transform: topo.style.transform }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    topo.style.transform = '';
    volta.finished.then(() => topo.classList.remove('is-solta'), () => {});
  };
  topo.addEventListener('pointerup', fim);
  topo.addEventListener('pointercancel', fim);
}

// O dia --------------------------------------------------------------------------------------------
function concluirTarefa(t, el) {
  return closeWithTrava(ctx.api, t, (opts) => concluir(el, async () => {
    try { oferecerDesfazer(ctx.api, ctx.org, await ctx.org.toggleTask(t, opts), 'Tarefa concluída.'); return true; } catch (err) { ctx.api.ui.toast(err.message, { type: 'error' }); return false; }
  }));
}
function linhaTarefa(t, iso, hoje) {
  const prazo = t.due && t.due !== iso ? dueLabel(t.due, hoje) : null;
  const subs = t.subtasks.filter((s) => s.status === 'open').length;
  const extra = [t.category ? categoryLabel(t.category) : null, subs ? n(subs, 'subtarefa', 'subtarefas') : null].filter(Boolean).join(' · ');
  return catVar(h('li', { class: 'dia-tarefa', 'data-key': t.uid },
    h('button', { class: 'dia-ok', type: 'button', 'aria-label': `Concluir ${taskName(t)}`, onClick: (e) => concluirTarefa(t, e.currentTarget.closest('li')) }),
    h('button', { class: 'dia-abrir', type: 'button', onClick: () => { ctx.org.requestOpen(t); ctx.api.ui.openTab('tarefas'); } },
      h('span', { class: 'dia-nome', text: taskName(t) }), extra ? h('span', { class: 'dia-extra', text: extra }) : null),
    prazo ? h('span', { class: `dia-prazo is-${prazo.tone}`, text: prazo.text }) : null), t.category);
}
function linhaEvento(o, atual, seguinte, passou) {
  return catVar(h('li', { class: `dia-evento${atual ? ' is-agora' : ''}${passou ? ' is-passou' : ''}${o.skip ? ' is-nao' : ''}` },
    h('span', { class: 'dia-hora' }, h('b', { text: o.allDay ? 'dia' : hhmm(o.start) }), h('span', { text: o.allDay ? 'todo' : o.ev.fim ? hhmm(o.end) : '' })),
    h('span', { class: 'dia-que' }, h('span', { class: 'dia-nome' }, o.ev.titulo, presenceMark(o, { api: ctx.api })),
      atual || seguinte || o.ev.local ? h('span', { class: 'dia-extra', text: [atual ? 'Agora' : seguinte ? 'Em seguida' : null, o.ev.local].filter(Boolean).join(' · ') }) : null),
    presenceButtons({ api: ctx.api, org: ctx.org, o, cls: 'dia-presenca' })), o.ev.categoria);
}

function frase(iso, hoje, tarefas, compromissos, nome) {
  const partes = [tarefas ? n(tarefas, 'tarefa', 'tarefas') : null, compromissos ? n(compromissos, 'compromisso', 'compromissos') : null].filter(Boolean).join(' e ');
  const saud = `${ctx.api.dates.greeting()}, ${nome}.`;
  if (iso === hoje) return `${saud} ${partes ? `Hoje ainda tem ${partes}.` : 'O dia está livre.'}`;
  return partes ? `${partes[0].toUpperCase()}${partes.slice(1)} neste dia.` : 'Nada marcado para este dia.';
}

async function render() {
  if (!ctx) return;
  const meu = ctx;
  const D = ctx.api.dates;
  const [nome, hora] = [await ctx.api.config.get('userName'), await ctx.api.config.get('hojeNoiteHora')];
  if (ctx !== meu) return;
  const hoje = D.toISO(D.today());
  const min = D.nowMinutes();
  const corte = Number.isInteger(hora) ? hora : 18;
  ctx.hoje = hoje;
  if (!ctx.escolhido) ctx.dia = min >= corte * 60 ? D.toISO(D.addDays(D.today(), 1)) : hoje; // de noite, a folha já é a de amanhã
  const iso = ctx.dia;
  const listas = grupos(iso, hoje);
  const occs = doDia(iso);
  const { current, next } = iso === hoje ? nowAndNext(occs, min) : { current: [], next: null };
  const passou = (o) => iso < hoje || (iso === hoje && !o.allDay && o.end <= min);
  const tarefas = listas.filter(([, tom]) => tom !== 'fazendo').reduce((s, [, , l]) => s + l.length, 0);
  const sobrou = iso > hoje ? abertas().filter((t) => t.due && t.due <= hoje).length : 0;

  const nova = h('button', { class: 'dia-nova', type: 'button', 'aria-label': 'Nova tarefa', onClick: () => ctx.api.ui.novaTarefa(iso) });
  nova.innerHTML = MAIS;
  ctx.topo = folha(iso, hoje);
  ctx.baixo = null;
  arrastar(ctx.topo);
  ctx.el.replaceChildren(
    h('div', { class: 'dia-bloco' }, ctx.topo),
    semana(iso, hoje),
    h('div', { class: 'dia-linha' }, h('p', { class: 'dia-frase', text: frase(iso, hoje, tarefas, occs.filter((o) => !o.skip && !passou(o)).length, nome || 'você') }), nova),
    ...[
      sobrou ? h('button', { class: 'dia-sobrou', type: 'button', onClick: () => irPara(hoje), text: `${sobrou === 1 ? 'Ficou 1 tarefa' : `Ficaram ${sobrou} tarefas`} de hoje` }) : null,
      ...listas.map(([rotulo, tom, l]) => h('section', { class: `dia-grupo${tom ? ` is-${tom}` : ''}`, 'data-key': `g-${rotulo}` },
        h('h2', {}, rotulo, h('span', { text: String(l.length) })), h('ul', {}, l.map((t) => linhaTarefa(t, iso, hoje))))),
      occs.length ? h('section', { class: 'dia-grupo is-agenda', 'data-key': 'g-agenda' }, h('h2', {}, 'Agenda', h('span', { text: String(occs.length) })),
        h('ul', {}, occs.map((o) => linhaEvento(o, current.includes(o), o === next, passou(o))))) : null,
    ].filter(Boolean));
  clearTimeout(ctx.timer);
  const esperas = [msToNextChange(ctx.org.occurrences(hoje, hoje)), min < corte * 60 && corte < 24 ? (corte * 60 - min) * 60000 : null].filter((x) => x > 0);
  if (esperas.length) ctx.timer = setTimeout(render, Math.min(...esperas));
}

export default {
  id: 'hoje',
  title: 'Hoje',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><rect x="7.5" y="12.5" width="4.5" height="4.5" rx=".8"/></svg>',
  async mount(el, api) {
    const org = organizer(api);
    ctx = { api, el, org, offs: [], timer: null, dia: null, escolhido: false, topo: null, baixo: null };
    await org.ready();
    ctx.offs.push(deslizar(el), org.subscribe(() => render()), api.dates.onDayChange(() => { ctx.escolhido = false; render(); }));
    const ver = () => render();
    el.addEventListener('module:show', ver);
    ctx.offs.push(() => el.removeEventListener('module:show', ver));
    await render();
  },
  unmount() { if (!ctx) return; clearTimeout(ctx.timer); for (const off of ctx.offs) off(); ctx = null; },
};
