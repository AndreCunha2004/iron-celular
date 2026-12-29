// 0.29.1: aba Cronômetro: Pomodoro (foco, pausa curta, pausa longa) e tempo livre com voltas.
// O fim de cada etapa é conferido e avisado pelo shell.js; aqui só se desenha e se comanda.
import { h } from '../../lib/dom.js';
import { cronometro, FASES, formatar, formatarDescendo } from '../../lib/cronometro.js';

let ctx = null;

const seg = (itens, atual, escolher, rotulo) => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': rotulo },
  itens.map(([v, texto]) => h('button', {
    class: `seg-btn${atual === v ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(atual === v), text: texto,
    onClick: () => escolher(v),
  })));

const botao = (texto, onClick, cls = '', title = null) => h('button', { class: `btn ${cls}`.trim(), type: 'button', text: texto, title, onClick });

function pomodoro(c) {
  const fase = c.fase();
  const rodando = c.pomoRodando();
  const t = c.tempos();
  const tempo = h('div', { class: 'cr-tempo', role: 'timer' });
  const barra = h('div', { class: 'cr-barra-cheia' });
  ctx.tique = () => {
    tempo.textContent = formatarDescendo(c.resta());
    barra.style.width = `${Math.min(100, Math.max(0, 100 * (1 - c.resta() / c.duracao())))}%`;
  };
  ctx.tique();
  const feitos = c.feitosHoje();
  const recado = c.esperando() && !rodando ? (fase === 'foco' ? 'A pausa terminou.' : `Foco concluído. Hora da ${FASES[fase].toLowerCase()}.`) : null;
  return h('div', { class: `cr-corpo is-${fase === 'foco' ? 'foco' : 'pausa'}${rodando ? ' is-rodando' : ''}` },
    seg(Object.entries(FASES), fase, (v) => c.escolher(v), 'Etapa'),
    h('div', { class: 'card cr-mostrador' },
      recado ? h('p', { class: 'cr-recado', text: recado }) : null,
      tempo,
      h('div', { class: 'cr-barra' }, barra),
      h('div', { class: 'cr-acoes' },
        botao('Reiniciar', () => c.reiniciar(), 'btn-ghost', 'Volta ao primeiro foco do ciclo'),
        botao(rodando ? 'Pausar' : c.comecado() ? 'Continuar' : 'Começar', () => c.pomoAlternar(), 'btn-primary cr-principal'),
        botao('Pular', () => c.pular(), '', 'Vai para a próxima etapa')),
      h('div', { class: 'cr-ciclo' },
        h('div', { class: 'cr-pontos', role: 'img', 'aria-label': `${c.ciclo()} de ${t.cada} focos até a pausa longa` },
          Array.from({ length: t.cada }, (_, i) => h('span', { class: `cr-ponto${i < c.ciclo() ? ' is-feito' : ''}` }))),
        h('span', { class: 'small muted', text: feitos ? `Hoje: ${feitos} ${feitos === 1 ? 'foco' : 'focos'}` : 'Nenhum foco hoje' }))),
    h('div', { class: 'cr-tempos small muted' },
      h('span', { text: `Foco ${t.foco} · pausa ${t.curta} · longa ${t.longa} min a cada ${t.cada}` }),
      botao('Mudar os tempos', () => ctx.api.ui.configCronometro(), 'btn-sm btn-ghost')));
}

function livre(c) {
  const rodando = c.livreRodando();
  const ha = c.decorrido();
  const tempo = h('div', { class: 'cr-tempo', role: 'timer' });
  ctx.tique = () => { tempo.textContent = formatar(c.decorrido()); };
  ctx.tique();
  const voltas = c.voltas();
  return h('div', { class: `cr-corpo${rodando ? ' is-rodando' : ''}` },
    h('div', { class: 'card cr-mostrador' }, tempo,
      h('div', { class: 'cr-acoes' },
        !rodando && ha ? botao('Zerar', () => c.zerar(), 'btn-ghost') : null,
        botao(rodando ? 'Pausar' : ha ? 'Continuar' : 'Iniciar', () => c.livreAlternar(), 'btn-primary cr-principal'),
        rodando ? botao('Volta', () => c.volta()) : null)),
    voltas.length ? h('ol', { class: 'cr-voltas' }, voltas.map((total, i) => h('li', {},
      h('span', { class: 'muted', text: `Volta ${i + 1}` }),
      h('span', { class: 'cr-num', text: formatar(total - (i ? voltas[i - 1] : 0)) }),
      h('span', { class: 'cr-num muted', text: formatar(total) }))).reverse()) : null);
}

function desenhar() {
  if (!ctx) return;
  const c = cronometro();
  const modo = c.modo();
  const foco = ctx.el.contains(document.activeElement) ? document.activeElement.textContent : null;
  ctx.el.replaceChildren(h('div', { class: 'cr' },
    h('header', { class: 'cr-cab' },
      h('h1', { class: 'display', text: 'Cronômetro' }),
      seg([['pomodoro', 'Pomodoro'], ['livre', 'Tempo livre']], modo, (v) => c.mudarModo(v), 'Modo')),
    modo === 'pomodoro' ? pomodoro(c) : livre(c)));
  if (foco) [...ctx.el.querySelectorAll('button')].find((b) => b.textContent === foco)?.focus(); // o redesenho não perde o teclado
  clearInterval(ctx.relogio);
  const rodando = modo === 'pomodoro' ? c.pomoRodando() : c.livreRodando();
  ctx.relogio = rodando ? setInterval(() => ctx && ctx.tique(), 250) : null;
}

export default {
  id: 'cronometro',
  title: 'Cronômetro',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M10 2.5h4M12 2.5V6M18.5 6.5 20 5"/></svg>',

  mount(el, api) {
    ctx = { el, api, relogio: null, tique: () => {} };
    ctx.off = cronometro().assinar(desenhar);
    ctx.mostrou = () => { cronometro().ver(); desenhar(); };
    el.addEventListener('module:show', ctx.mostrou);
    desenhar();
    cronometro().ver();
  },

  unmount() {
    if (!ctx) return;
    clearInterval(ctx.relogio);
    ctx.off();
    ctx.el.removeEventListener('module:show', ctx.mostrou);
    ctx = null;
  },
};
