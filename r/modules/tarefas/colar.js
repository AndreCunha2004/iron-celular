// 0.29.1 · "Colar lista": o texto vira uma prévia editável; nada é gravado sem "Criar".
import { h } from '../../lib/dom.js';
import { parseQuick } from '../../lib/captura.js';
import { CATEGORIES } from '../../lib/tarefas-formato.js';

const MARCA = /^\s*(?:[-*•–]\s+(?:\[[ xX]?\]\s*)?|\[[ xX]?\]\s*|\d{1,2}[.)]\s+)/;

const FEITA = /^\s*(?:[-*•–]\s+)?\[[xX]\]/; // já marcada como feita no texto

// Sem IA: uma tarefa por linha; linha recuada vira subtarefa da anterior.
export function porLinha(texto, hoje = new Date()) {
  const out = [];
  for (const linha of String(texto || '').split(/\r?\n/)) {
    const recuada = /^(?:\t| {2,})\s*\S/.test(linha);
    const limpa = linha.replace(MARCA, '').trim();
    if (!limpa) continue;
    if (recuada && out.length) { out[out.length - 1].subtasks.push(limpa); continue; }
    const p = parseQuick(limpa, hoje);
    if (p.title) out.push({ title: p.title, due: p.due, prio: p.prio, category: p.category, tags: p.tags, star: p.star, subtasks: [], ...(FEITA.test(linha) ? { feita: true } : {}) });
  }
  return out;
}

// Item da prévia → dados do tasksOps.add
export const paraGravar = (itens) => itens.filter((x) => x.usar && x.title.trim()).map((x) => ({
  title: x.title.replace(/\s+/g, ' ').trim(), due: x.due || null, prio: x.prio || 'media', category: x.category || null,
  tags: x.tags || [], star: x.star || null, subtasks: (x.subtasks || []).map((title) => ({ title, status: 'open' })),
}));

// st = { texto, itens: null | [...], lendo, erro } · o: { api, desenhar, voltar, criar(dados), vivo() }
export function telaColar(st, o) {
  const { api } = o;
  const head = h('header', { class: 'tk-editor-head' }, h('h1', { class: 'display', text: 'Colar lista' }));
  const voltar = h('button', { class: 'btn btn-ghost', type: 'button', text: 'Voltar', onClick: o.voltar });
  const receber = (itens) => {
    if (!itens.length) { st.erro = 'Não achei tarefa nesse texto.'; st.itens = null; return; }
    st.erro = '';
    st.itens = itens.map((x) => ({ ...x, usar: !x.feita }));
  };

  if (!st.itens) {
    const campo = h('textarea', {
      class: 'input tk-colar-texto', rows: '10', maxlength: '12000', 'aria-label': 'Texto com as tarefas', 'data-novo': 'colar',
      placeholder: 'Cole aqui uma lista, uma mensagem ou a ata de uma reunião.', disabled: st.lendo,
      onInput: (e) => { st.texto = e.target.value; },
    });
    campo.value = st.texto;
    const vazio = () => { if (st.texto.trim()) return false; campo.focus(); return true; };
    const comClaude = async () => {
      if (vazio()) return;
      st.lendo = true; st.erro = ''; o.desenhar();
      let itens = null;
      try { itens = await (api.tarefas || window.central.tarefas).separar(st.texto); } catch (err) { st.erro = String(err.message || err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''); }
      st.lendo = false;
      if (!o.vivo()) return; // saiu da tela enquanto o Claude lia
      if (itens) receber(itens);
      o.desenhar();
    };
    return h('div', { class: 'tk-editor tk-colar' }, head, campo,
      st.erro ? h('p', { class: 'tk-colar-erro', role: 'alert', text: st.erro }) : null,
      h('p', { class: 'small muted', text: '"Separar com o Claude" envia este texto e a data de hoje para o Claude, na conta em uso.' }),
      h('footer', { class: 'tk-editor-foot' }, voltar,
        h('div', { class: 'tk-editor-actions' },
          h('button', { class: 'btn', type: 'button', text: 'Uma por linha', disabled: st.lendo, onClick: () => { if (vazio()) return; receber(porLinha(st.texto)); o.desenhar(); } }),
          h('button', { class: 'btn btn-primary', type: 'button', text: st.lendo ? 'Separando…' : 'Separar com o Claude', disabled: st.lendo, onClick: comClaude }))));
  }

  const conta = () => paraGravar(st.itens).length;
  const rotulo = () => (conta() === 1 ? 'Criar 1 tarefa' : `Criar ${conta()} tarefas`);
  const criar = h('button', { class: 'btn btn-primary', type: 'button', text: rotulo(), disabled: !conta(), onClick: (e) => { e.target.disabled = true; o.criar(paraGravar(st.itens)); } });
  const revisar = () => { criar.textContent = rotulo(); criar.disabled = !conta(); };
  const escolha = (rotuloCampo, opcoes, atual, mudar) => {
    const s = h('select', { class: 'input', 'aria-label': rotuloCampo, onChange: (e) => mudar(e.target.value) },
      opcoes.map(([v, t]) => h('option', { value: v, text: t })));
    s.value = atual;
    return s;
  };
  const item = (x) => {
    const usar = h('input', { type: 'checkbox', 'aria-label': `Incluir ${x.title}`, onChange: (e) => { x.usar = e.target.checked; revisar(); } });
    usar.checked = x.usar;
    const titulo = h('input', { class: 'input tk-colar-titulo', type: 'text', 'aria-label': 'Título', onInput: (e) => { x.title = e.target.value; revisar(); } });
    titulo.value = x.title;
    const prazo = h('input', { class: 'input', type: 'date', 'aria-label': 'Prazo', onInput: (e) => { x.due = e.target.value || null; } });
    prazo.value = x.due || '';
    return h('li', { class: 'tk-colar-item' }, usar, titulo, prazo,
      escolha('Prioridade', [['alta', 'Alta'], ['media', 'Média'], ['baixa', 'Baixa']], x.prio || 'media', (v) => { x.prio = v; }),
      escolha('Categoria', [['', 'Sem categoria'], ...CATEGORIES.map((c) => [c.id, c.label])], x.category || '', (v) => { x.category = v || null; }),
      x.subtasks.length ? h('p', { class: 'tk-colar-subs small muted', text: `Subtarefas: ${x.subtasks.join(' · ')}` }) : null);
  };
  return h('div', { class: 'tk-editor tk-colar' }, head,
    h('p', { class: 'small muted', text: 'Confira e ajuste. Só o que estiver marcado é criado, em Para fazer.' }),
    h('ul', { class: 'tk-colar-lista' }, st.itens.map(item)),
    h('footer', { class: 'tk-editor-foot' }, voltar,
      h('div', { class: 'tk-editor-actions' },
        h('button', { class: 'btn', type: 'button', text: 'Editar o texto', onClick: () => { st.itens = null; o.desenhar(); } }),
        criar)));
}
