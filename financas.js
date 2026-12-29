// Aba Finanças do celular: o resumo que a Visão geral do computador calculou. Só leitura; nada é recalculado aqui.
import { h } from './r/lib/dom.js';

const REAIS = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (c) => (typeof c === 'number' ? REAIS.format(c / 100).replace(/^-/, '− ') : 'sem dado');
let raiz = null;
let api = null;

const linha = (nome, valor, cls = '') => h('div', { class: `cf-linha ${cls}`.trim() }, h('dt', { text: nome }), h('dd', { class: 'num', text: brl(valor) }));
const bloco = (titulo, itens) => (itens.length ? h('section', {}, h('h2', { text: titulo }), h('dl', {}, itens)) : null);
const menos = (v) => (v > 0 ? -v : v);

function render() {
  const r = api.financas.resumo();
  if (!r) { raiz.replaceChildren(h('p', { class: 'muted', text: 'O computador ainda não mandou o resumo. Abra a aba Finanças lá.' })); return; }
  const [ano, mes] = r.mes.split('-');
  const quando = new Date(r.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const rol = (l) => l.map((x) => linha(x.nome, x.valor));
  raiz.replaceChildren(...[
    h('header', { class: 'cf-topo' }, h('h1', { text: 'Patrimônio' }), h('p', { class: 'cf-total num', text: brl(r.patrimonio) }),
      h('p', { class: 'small muted', text: `Calculado no computador em ${quando}. Só para consulta.${r.fora ? ` ${r.fora} ${r.fora === 1 ? 'item sem valor ficou' : 'itens sem valor ficaram'} fora do total.` : ''}` })),
    bloco('Onde está', [linha('Contas', r.contas), linha('Investimentos', r.investimentos), linha('Cartões em aberto', menos(r.cartoes))]),
    bloco(`${api.dates.MONTHS[Number(mes) - 1]} de ${ano}`, [linha('Entrou', r.entrou, 'is-pos'), linha('Saiu', menos(r.saiu), 'is-neg')]),
    bloco('Saiu por categoria', rol(r.categorias)),
    bloco('Bancos e corretoras', rol(r.bancos)),
    bloco('Em que está investido', rol(r.classes)),
  ].filter(Boolean));
}

export default {
  id: 'financas',
  title: 'Finanças',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v3"/><path d="M4 7.5V17a2.5 2.5 0 0 0 2.5 2.5H20V8H4.5"/><path d="M16 13.7h.01"/></svg>',
  mount(el, a) { raiz = el; api = a; render(); },
  unmount() { raiz = null; },
  atualizar() { if (raiz) render(); },
};
