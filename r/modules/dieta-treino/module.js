// 0.29.1 · Aba Dieta e treino: ele preenche pela tela (refeições, treino da semana, metas) e escolhe os blocos que
// aparecem. Notas em wiki/areas/Dieta e treino/ (lib/dieta-treino.js), criadas só quando algo é gravado. O chat refaz a
// dieta só de hoje, mostra a proposta e grava quando ele aceita. Só na conta pessoal (o main confere).
import { h } from '../../lib/dom.js';
import { organizer } from '../../lib/organizador.js';
import * as D from '../../lib/dieta-treino.js';

const VIEWS = [['hoje', 'Hoje'], ['treino', 'Treino'], ['dieta', 'Dieta']];
const VIEW_KEY = 'iron-dieta-view';
const DIA_LONGO = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const IDEIAS = ['Pulei o café da manhã', 'Vou almoçar fora hoje', 'Quero outra coisa na janta'];
const ENVIAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
const num = (n) => n.toLocaleString('pt-BR');
let ctx = null;

const hojeIso = () => ctx.api.dates.toISO(ctx.api.dates.today());
const horaAgora = () => new Date().toTimeString().slice(0, 5);
const limpaErro = (err) => String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^\[[A-Z_]+\] /, '');
const falhou = (err) => ctx && ctx.api.ui.toast(limpaErro(err), { type: 'error' });
const btn = (texto, onClick, cls = '', extra = {}) => h('button', { class: `btn ${cls}`.trim(), type: 'button', onClick, ...extra }, texto);
const card = (titulo, acao, ...kids) => h('section', { class: 'card dt-card' },
  titulo ? h('header', { class: 'dt-card-head' }, h('h2', { class: 'card-title', text: titulo }), acao) : null, ...kids);
const vazio = (titulo, texto, ...acoes) => h('div', { class: 'empty dt-vazio' }, h('strong', { text: titulo }), h('span', { text: texto }),
  acoes.length ? h('div', { class: 'dt-actions' }, acoes) : null);

// Dados ----------------------------------------------------------------------------------------------
const nomes = () => [D.ARQUIVOS.refeicoes, D.ARQUIVOS.treino, D.ARQUIVOS.metas, D.nomeDoDia(hojeIso())];

async function load() {
  const meu = ctx;
  const lidas = await Promise.all(nomes().map((n) => meu.api.pessoal.ler('dieta', n)));
  if (ctx !== meu) return;
  const [r, t, m, dia] = lidas.map((x) => x.text);
  const chave = JSON.stringify([hojeIso(), r, t, m, dia]);
  if (chave === ctx.lido) return;
  ctx.lido = chave;
  ctx.refeicoes = D.lerRefeicoes(r);
  ctx.jantas = D.lerJantas(r);
  ctx.app = D.lerApp(t);
  ctx.tem = [r && 'Refeicoes', t && 'Treino', m && 'Metas'].filter(Boolean);
  ctx.treino = D.lerTreino(t);
  ctx.metas = D.lerMetas(m);
  ctx.dia = D.lerDia(dia);
  render();
}

// Lê, muda e grava; se a nota mudou por fora no meio, relê e reaplica.
async function mudar(nome, titulo, fn) {
  const { api } = ctx;
  for (let i = 0; ; i++) {
    const atual = await api.pessoal.ler('dieta', nome);
    const antes = atual.text ?? D.notaNova(titulo, hojeIso());
    try { await api.pessoal.gravar('dieta', nome, fn(antes), atual.hash); break; } catch (err) { if (i >= 2 || !/CONFLITO|EXISTE/.test(err.message)) throw err; }
  }
  if (ctx) await load();
}
const mudarRefeicoes = (fn) => mudar(D.ARQUIVOS.refeicoes, 'Refeições', (t) => D.comRefeicoes(t, fn(D.lerRefeicoes(t))));
const mudarDia = (dow, fn) => mudar(D.ARQUIVOS.treino, 'Treino', (t) => D.comDia(t, dow, fn(D.lerTreino(t)[dow])));
const mudarJantas = (j) => mudar(D.ARQUIVOS.refeicoes, 'Refeições', (t) => D.comJantas(t, j));
const mudarApp = (url) => mudar(D.ARQUIVOS.treino, 'Treino', (t) => D.comApp(t, url));
const mudarMetas = (m) => mudar(D.ARQUIVOS.metas, 'Metas de dieta', (t) => D.comMetas(t, m));
// Acha o item pelo conteúdo (a nota pode ter mudado no Obsidian).
const achar = (lista, item) => {
  const i = lista.findIndex((x) => JSON.stringify(x) === JSON.stringify(item));
  if (i < 0) throw new Error('Este item mudou na nota. Confira a lista e tente de novo.');
  return i;
};
const trocar = (lista, i, j) => { const l = [...lista]; [l[i], l[j]] = [l[j], l[i]]; return l; };

// Formulário: um aberto por vez; o rascunho fica no ctx e sobrevive a um redesenho.
function abrir(tipo, item = null) {
  ctx.form = { tipo, item, dados: item ? { ...item } : {}, erro: '' };
  render();
  ctx.el.querySelector('.dt-form input, .dt-form textarea')?.focus();
}
const fechar = () => { ctx.form = null; render(); };

function campo(f, chave, rotulo, { tipo = 'text', max = 80, area = false, cls = '' } = {}) {
  const el = h(area ? 'textarea' : 'input', { class: 'input', type: area ? null : tipo, maxlength: max, rows: area ? '3' : null, onInput: (e) => { f.dados[chave] = e.target.value; } });
  el.value = f.dados[chave] || '';
  return h('label', { class: `field ${cls}`.trim() }, h('span', { text: rotulo }), el);
}

function formulario(campos, salvar) {
  const f = ctx.form;
  const enviar = async (e) => {
    e.preventDefault();
    if (f.indo) return;
    f.indo = true;
    ctx.form = null; // antes de gravar: a leitura que vem depois já desenha sem o formulário
    try {
      await salvar(f);
      if (ctx) render();
    } catch (err) {
      f.indo = false;
      if (ctx) { ctx.form = f; f.erro = limpaErro(err); render(); }
    }
  };
  return h('form', { class: 'dt-form', onSubmit: enviar, onKeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); } } },
    ...campos,
    f.erro ? h('p', { class: 'dt-erro', role: 'alert', text: f.erro }) : null,
    h('div', { class: 'dt-actions' }, h('button', { class: 'btn btn-primary', type: 'submit', text: 'Salvar' }), btn('Cancelar', fechar, 'btn-ghost')));
}

const limpos = (d, chaves) => Object.fromEntries(chaves.map((k) => [k, String(d[k] || '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim()]));

function formRefeicao() {
  const f = ctx.form;
  return formulario([
    h('div', { class: 'dt-row' }, campo(f, 'hora', 'Hora', { tipo: 'time', cls: 'is-curto' }), campo(f, 'nome', 'Nome', { max: 60 })),
    campo(f, 'oque', 'O que comer', { max: 300 }),
    h('div', { class: 'dt-row' }, campo(f, 'kcal', 'kcal (opcional)', { max: 12 }), campo(f, 'proteina', 'Proteína em g (opcional)', { max: 8 })),
  ], async () => {
    const r = limpos(f.dados, ['hora', 'nome', 'oque', 'kcal', 'proteina']);
    if (!r.nome) throw new Error('Dê um nome à refeição (por exemplo, Almoço).');
    await mudarRefeicoes((l) => {
      if (!f.item) return D.inserirPorHora(l, r);
      const i = achar(l, f.item);
      return l.map((x, k) => (k === i ? r : x));
    });
  });
}

function formExercicio(dow) {
  const f = ctx.form;
  return formulario([
    campo(f, 'nome', 'Exercício', { max: 80 }),
    h('div', { class: 'dt-row is-tres' }, campo(f, 'series', 'Séries', { max: 12 }), campo(f, 'reps', 'Repetições', { max: 20 }), campo(f, 'carga', 'Carga', { max: 20 })),
  ], async () => {
    const e = limpos(f.dados, ['nome', 'series', 'reps', 'carga']);
    if (!e.nome) throw new Error('Diga o nome do exercício.');
    await mudarDia(dow, (d) => {
      if (!f.item) return { ...d, exercicios: [...d.exercicios, e] };
      const i = achar(d.exercicios, f.item);
      return { ...d, exercicios: d.exercicios.map((x, k) => (k === i ? e : x)) };
    });
  });
}

function formNomeTreino(dow) {
  const f = ctx.form;
  return formulario([
    h('div', { class: 'dt-row' }, campo(f, 'nome', 'Nome do treino (ex.: Superior)', { max: 60 }), campo(f, 'foco', 'Foco (opcional)', { max: 60 })),
    h('div', { class: 'dt-row' }, campo(f, 'hora', 'Horário (opcional)', { tipo: 'time' })),
  ], async () => { await mudarDia(dow, (d) => ({ ...d, ...limpos(f.dados, ['nome', 'foco', 'hora']) })); });
}

function formApp() {
  const f = ctx.form;
  return formulario([campo(f, 'url', 'Endereço do app de treino (começa com https://; vazio tira)', { max: 300 })], async () => {
    const url = String(f.dados.url || '').trim();
    if (url && !/^https?:\/\/\S+$/i.test(url)) throw new Error('O endereço precisa começar com http:// ou https://.');
    await mudarApp(url);
  });
}

function formMetas() {
  const f = ctx.form;
  return formulario([
    h('div', { class: 'dt-row' }, campo(f, 'kcal', 'Calorias por dia', { max: 12 }), campo(f, 'proteina', 'Proteína por dia (g)', { max: 8 })),
    h('div', { class: 'dt-row' }, campo(f, 'carbo', 'Carboidrato por dia (g)', { max: 8 }), campo(f, 'gordura', 'Gordura por dia (g)', { max: 8 })),
    h('div', { class: 'dt-row' }, campo(f, 'pesoAtual', 'Peso atual (kg)', { max: 8 }), campo(f, 'pesoMeta', 'Peso que quer (kg)', { max: 8 })),
    campo(f, 'obs', 'Cuidados e observações (o chat lê)', { area: true, max: 1500 }),
  ], async () => { await mudarMetas({ ...limpos(f.dados, D.METAS.map(([k]) => k)), obs: f.dados.obs || '' }); });
}

function formJantas() {
  const f = ctx.form;
  return formulario(D.SEMANA.map((n) => h('div', { class: 'dt-row is-janta' },
    campo(f, `janta${n}`, `${D.DIAS[n]}: janta`, { max: 120 }), campo(f, `quem${n}`, 'Quem faz', { max: 40 }))),
  async () => { await mudarJantas(D.DIAS.map((_, n) => limpos({ janta: f.dados[`janta${n}`], quem: f.dados[`quem${n}`] }, ['janta', 'quem']))); });
}

async function apagar(nome, fazer) {
  const ok = await ctx.api.ui.confirm({ title: 'Apagar', message: `Apagar "${nome}"?`, confirmLabel: 'Apagar', danger: true });
  if (ok && ctx) await fazer().catch(falhou);
}

// Botões de linha (uma pílula): subir, descer, editar, apagar.
function acoes(nome, i, total, { mover, editar, remover }) {
  const b = (rotulo, sinal, onClick, off) => h('button', { class: 'dt-acao', type: 'button', title: rotulo, 'aria-label': `${rotulo}: ${nome}`, disabled: off, onClick }, sinal);
  return h('span', { class: 'dt-acoes' },
    b('Subir', '↑', () => mover(i - 1).catch(falhou), i === 0),
    b('Descer', '↓', () => mover(i + 1).catch(falhou), i === total - 1),
    b('Editar', '✎', editar),
    b('Apagar', '×', () => apagar(nome, remover)));
}

// Telas ----------------------------------------------------------------------------------------------
const deHoje = () => ctx.dia.refeicoes || ctx.refeicoes;
const editando = (tipo, item) => ctx.form && ctx.form.tipo === tipo && ctx.form.item && JSON.stringify(ctx.form.item) === JSON.stringify(item);

// hoje = linha do tempo (com o que o chat mudou); senão o plano. editar = pílula de ações em cada linha.
function listaRefeicoes(lista, { hoje = false, editar = false } = {}) {
  const now = new Date();
  const agora = now.getHours() * 60 + now.getMinutes();
  const dow = now.getDay();
  const { atual, proxima } = hoje ? D.refeicaoAgora(lista, agora) : { atual: null, proxima: null };
  return h('ol', { class: 'dt-meals' }, lista.map((r, i) => {
    if (editar && editando('refeicao', r)) return h('li', { class: 'dt-meal is-form' }, formRefeicao());
    const min = D.minutos(r.hora);
    const passou = hoje && min !== null && i !== atual && min < agora;
    const tag = r.situacao || (i === atual ? 'agora' : i === proxima ? 'próxima' : '');
    const nova = hoje && !!ctx.dia.refeicoes && r.situacao !== 'pulada' && D.mudou(r, ctx.refeicoes);
    const janta = hoje && ctx.blocos.jantas && !nova && /janta/i.test(r.nome) ? ctx.jantas[dow] : null;
    const macro = [r.kcal && `${r.kcal} kcal`.replace(/kcal kcal$/, 'kcal'), r.proteina && `${r.proteina} g prot.`].filter(Boolean).join(' · ');
    return h('li', { class: `dt-meal${i === atual ? ' is-now' : ''}${i === proxima ? ' is-next' : ''}${passou ? ' is-past' : ''}${r.situacao === 'pulada' ? ' is-skip' : ''}` },
      h('span', { class: 'dt-meal-hora mono', text: r.hora || '—' }),
      h('div', { class: 'dt-meal-main' },
        h('span', { class: 'dt-meal-nome' }, h('span', { class: 'dt-meal-txt', text: r.nome }),
          tag ? h('span', { class: `dt-meal-tag${r.situacao ? ' is-sit' : ''}`, text: tag }) : null,
          nova ? h('span', { class: 'dt-novo', text: 'mudou', title: 'Diferente do plano de sempre' }) : null),
        r.oque ? h('span', { class: 'dt-meal-oque', text: r.oque }) : null,
        janta && janta.janta ? h('span', { class: 'dt-meal-hoje', text: `Hoje: ${janta.janta}${janta.quem ? ` · ${janta.quem}` : ''}` }) : null),
      editar ? acoes(r.nome, i, lista.length, {
        mover: (j) => mudarRefeicoes((l) => trocar(l, achar(l, r), j)),
        editar: () => abrir('refeicao', r),
        remover: () => mudarRefeicoes((l) => { const k = achar(l, r); return l.filter((_, n) => n !== k); }),
      }) : h('span', { class: 'dt-meal-kcal small muted', text: macro }));
  }));
}

function listaExercicios(dow, { editar = false } = {}) {
  const lista = ctx.treino[dow].exercicios;
  return h('ol', { class: 'dt-ex' }, lista.map((e, i) => {
    if (editar && ctx.form?.dow === dow && editando('exercicio', e)) return h('li', { class: 'is-form' }, formExercicio(dow));
    const det = [e.series && e.reps ? `${e.series} × ${e.reps}` : e.series ? `${e.series} séries` : e.reps, e.carga].filter(Boolean).join(' · ');
    return h('li', { class: editar ? 'is-editar' : '' },
      h('span', { class: 'dt-ex-nome', text: e.nome }),
      det ? h('span', { class: 'dt-ex-det', text: det }) : null,
      editar ? acoes(e.nome, i, lista.length, {
        mover: (j) => mudarDia(dow, (d) => ({ ...d, exercicios: trocar(d.exercicios, achar(d.exercicios, e), j) })),
        editar: () => abrirNoDia(dow, 'exercicio', e),
        remover: () => mudarDia(dow, (d) => { const k = achar(d.exercicios, e); return { ...d, exercicios: d.exercicios.filter((_, n) => n !== k) }; }),
      }) : null);
  }));
}

// O formulário de treino pertence a um dia (há um cartão por dia na tela).
function abrirNoDia(dow, tipo, item) {
  abrir(tipo, item);
  ctx.form.dow = dow;
  render();
  ctx.el.querySelector('.dt-form input')?.focus();
}

function diaTitulo(dow, comDia = true) {
  const d = ctx.treino[dow];
  const sub = [comDia ? DIA_LONGO[dow] : null, d.foco, comDia ? d.hora : null].filter(Boolean).join(' · ');
  return h('div', { class: 'dt-dia-head' },
    h('span', { class: 'dt-letra num', 'aria-hidden': 'true', text: D.letras(ctx.treino)[dow] || '–' }),
    h('div', {}, h('strong', { class: 'dt-dia-nome', text: d.nome || D.DIAS[dow] }), sub ? h('span', { class: 'small muted', text: sub }) : null));
}

const botaoApp = () => (ctx.app ? btn('Abrir o app de treino', () => ctx.api.ui.openUrl(ctx.app).catch(falhou), '', { title: ctx.app }) : null);

function tiles() {
  const m = ctx.metas;
  const t = [
    ['Peso', m.pesoAtual && m.pesoMeta ? `${m.pesoAtual} → ${m.pesoMeta}` : m.pesoAtual || m.pesoMeta, m.pesoAtual && m.pesoMeta ? 'kg, atual → meta' : 'kg'],
    ['Por dia', m.kcal, 'kcal'], ['Proteína', m.proteina, 'g'], ['Carboidrato', m.carbo, 'g'], ['Gordura', m.gordura, 'g'],
  ].filter(([, v]) => v);
  if (!t.length) return null;
  return h('section', { class: 'dt-tiles' }, t.map(([rotulo, v, un]) => h('div', { class: 'dt-tile' },
    h('span', { class: 'dt-tile-label', text: rotulo }), h('span', { class: 'dt-tile-num num', text: v }), h('span', { class: 'small muted', text: un }))));
}

function cartaoHoje({ botao = false } = {}) {
  if (!ctx.blocos.refeicoes || !(ctx.refeicoes.length || ctx.dia.refeicoes)) return null;
  const lista = deHoje();
  const kcal = D.soma(lista, 'kcal');
  const prot = D.soma(lista, 'proteina');
  const m = ctx.metas;
  const ajustada = !!ctx.dia.refeicoes;
  const de = (v) => (v ? ` de ${v}` : '');
  const resumo = [kcal && `cerca de ${num(kcal)}${de(m.kcal)} kcal`, prot && `${num(prot)}${de(m.proteina)} g de proteína`].filter(Boolean).join(' · ');
  const mudarHoje = botao && ctx.blocos.chat;
  return card(`Comida de hoje${kcal && !ajustada ? ` · cerca de ${num(kcal)} kcal` : ''}`, null,
    ajustada ? h('p', { class: 'dt-ajuste small' }, h('strong', { text: 'Ajustada para hoje' }), resumo ? ` · ${resumo}` : '') : null,
    listaRefeicoes(lista, { hoje: true }),
    mudarHoje || ajustada ? h('div', { class: 'dt-actions' },
      mudarHoje ? btn('Mudar a dieta de hoje', () => { mudarView('dieta'); ctx.el.querySelector('.dt-chat-input')?.focus(); }) : null,
      ajustada ? btn('Voltar ao plano de sempre', voltarAoPlano, 'btn-ghost') : null) : null);
}

function cartaoTreinoHoje() {
  if (!ctx.blocos.treino || !D.temTreino(ctx.treino)) return null;
  const dow = new Date().getDay();
  const d = ctx.treino[dow];
  const titulo = `Treino de hoje · ${DIA_LONGO[dow]}${D.temDia(d) && d.hora ? `, ${d.hora}` : ''}`;
  const app = botaoApp();
  const rodape = app ? h('div', { class: 'dt-actions' }, app) : null;
  if (D.temDia(d)) return card(titulo, null, diaTitulo(dow, false), d.exercicios.length ? listaExercicios(dow) : null, rodape);
  const prox = D.proximoTreino(ctx.treino, dow);
  const p = prox === null ? null : ctx.treino[prox];
  return card(titulo, null,
    h('p', { class: 'dt-descanso' }, h('strong', { text: 'Descanso hoje.' }), p ? ` Próximo: ${D.letras(ctx.treino)[prox]}${p.nome ? ` · ${p.nome}` : ''}, ${DIA_LONGO[prox]}.` : ''),
    rodape);
}

// Um ao lado do outro quando cabe; um só ocupa a largura toda.
const par = (...kids) => {
  const l = kids.filter(Boolean);
  return l.length ? h('div', { class: `dt-today${l.length > 1 ? '' : ' is-uma'}` }, l) : null;
};

function viewHoje() {
  const hoje = par(cartaoTreinoHoje(), cartaoHoje({ botao: true }));
  const t = ctx.blocos.metas ? tiles() : null;
  return hoje || t ? [hoje, t] : [comeco()];
}

function comeco() {
  const b = ctx.blocos;
  if (!b.refeicoes && !b.treino && !b.metas && !b.jantas) return vazio('Nenhum bloco ligado', 'Ligue o que quer ver em "Blocos".');
  return vazio('Comece por aqui', 'Nada cadastrado ainda. Preencha o que quiser; o resto pode ficar para depois.',
    b.refeicoes ? btn('Cadastrar refeição', () => { ctx.view = 'dieta'; abrir('refeicao'); }, 'btn-primary') : null,
    b.treino ? btn('Montar treino', () => mudarView('treino')) : null,
    b.metas ? btn('Definir metas', () => { ctx.view = 'dieta'; abrir('metas', ctx.metas); }) : null);
}

function cartaoDia(dow) {
  const d = ctx.treino[dow];
  const edit = ctx.editDia === dow;
  const f = ctx.form && ctx.form.dow === dow ? ctx.form : null;
  const c = card(null, null,
    h('header', { class: 'dt-dia-topo' }, diaTitulo(dow),
      btn(edit ? 'Pronto' : 'Editar', () => { ctx.editDia = edit ? null : dow; ctx.form = null; render(); }, 'btn-ghost', { 'aria-label': `${edit ? 'Pronto' : 'Editar'}: ${DIA_LONGO[dow]}` })),
    f && f.tipo === 'treino-nome' ? formNomeTreino(dow) : null,
    d.exercicios.length ? listaExercicios(dow, { editar: edit }) : h('p', { class: 'muted small', text: 'Sem exercícios neste dia.' }),
    f && f.tipo === 'exercicio' && !f.item ? formExercicio(dow) : null,
    edit && !f ? h('div', { class: 'dt-actions' },
      btn('Adicionar exercício', () => abrirNoDia(dow, 'exercicio'), 'btn-primary'),
      btn('Nome, foco e horário', () => abrirNoDia(dow, 'treino-nome', { nome: d.nome, foco: d.foco, hora: d.hora }), 'btn-ghost')) : null);
  c.dataset.dow = String(dow);
  if (dow === new Date().getDay()) c.classList.add('is-today');
  return c;
}

function viewTreino() {
  const hoje = new Date().getDay();
  const tr = ctx.treino;
  const letra = D.letras(tr);
  const strip = h('div', { class: 'dt-week', role: 'group', 'aria-label': 'Semana' }, D.SEMANA.map((n) => {
    const tem = D.temDia(tr[n]);
    const nome = tem ? tr[n].nome || 'treino' : 'descanso';
    return h('button', {
      class: `dt-week-day${n === hoje ? ' is-today' : ''}${tem ? '' : ' is-rest'}`, type: 'button', title: `${D.DIAS[n]}: ${nome}`,
      onClick: () => {
        if (!tem) { ctx.editDia = n; ctx.form = null; render(); }
        const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
        ctx.el.querySelector(`[data-dow="${n}"]`)?.scrollIntoView({ behavior: calmo ? 'auto' : 'smooth', block: 'nearest' });
      },
    }, h('span', { class: 'dt-week-wd', text: DIA_LONGO[n].slice(0, 3) }), h('span', { class: 'dt-week-l num', text: letra[n] || '—' }), h('span', { class: 'dt-week-n', text: nome }));
  }));
  const dias = D.SEMANA.filter((n) => D.temDia(tr[n]) || ctx.editDia === n);
  const f = ctx.form;
  return [
    strip,
    dias.length ? h('div', { class: 'dt-days' }, dias.map(cartaoDia))
      : vazio('Sem treino ainda', 'Toque em um dia da semana para montar o treino dele.'),
    f && f.tipo === 'app' ? card('App de treino', null, formApp())
      : h('div', { class: 'dt-actions' }, botaoApp(), btn(ctx.app ? 'Trocar o link do app' : 'Ligar um app de treino', () => abrir('app', { url: ctx.app }), 'btn-ghost')),
  ];
}

function cartaoJantas() {
  const f = ctx.form;
  const aberto = f && f.tipo === 'jantas';
  const dow = new Date().getDay();
  const preencher = () => abrir('jantas', Object.fromEntries(ctx.jantas.flatMap((j, n) => [[`janta${n}`, j.janta], [`quem${n}`, j.quem]])));
  return card('Jantas da semana', aberto ? null : btn(D.temJantas(ctx.jantas) ? 'Editar' : 'Preencher', preencher, 'btn-ghost', { 'aria-label': 'Editar jantas da semana' }),
    aberto ? formJantas()
      : D.temJantas(ctx.jantas) ? h('div', { class: 'dt-jantas', role: 'table' }, D.SEMANA.map((n) => h('div', { class: `dt-janta${n === dow ? ' is-today' : ''}`, role: 'row' },
        h('span', { class: 'dt-janta-dia', role: 'cell', text: D.DIAS[n].slice(0, 3) }),
        h('span', { role: 'cell', text: ctx.jantas[n].janta || '—' }),
        h('span', { class: 'small muted', role: 'cell', text: ctx.jantas[n].quem }))))
        : h('p', { class: 'muted small', text: 'Opcional: o que jantar em cada dia e quem faz.' }));
}

function viewDieta() {
  const b = ctx.blocos;
  const f = ctx.form;
  const m = ctx.metas;
  const out = [par(b.chat && b.refeicoes && ctx.refeicoes.length ? chat() : null, cartaoHoje())];
  if (b.metas) {
    const aberto = f && f.tipo === 'metas';
    out.push(tiles(), card('Meta', aberto ? null : btn(D.temMetas(m) ? 'Editar' : 'Definir', () => abrir('metas', m), 'btn-ghost', { 'aria-label': 'Editar metas' }),
      aberto ? formMetas()
        : m.obs ? h('p', { class: 'dt-obs', text: m.obs })
          : h('p', { class: 'muted small', text: D.temMetas(m) ? 'Sem cuidados anotados.' : 'Sem metas. Calorias, proteína e peso são opcionais.' })));
  }
  if (b.refeicoes) {
    const tem = ctx.refeicoes.length > 0;
    const edit = ctx.editRef || !tem;
    out.push(card('Dia padrão', tem ? btn(ctx.editRef ? 'Pronto' : 'Editar', () => { ctx.editRef = !ctx.editRef; ctx.form = null; render(); }, 'btn-ghost', { 'aria-label': 'Editar refeições do plano' }) : null,
      tem ? listaRefeicoes(ctx.refeicoes, { editar: edit }) : h('p', { class: 'muted small', text: 'Nenhuma refeição ainda. Cadastre a hora, o nome e o que comer.' }),
      f && f.tipo === 'refeicao' && !f.item ? formRefeicao() : edit ? h('div', { class: 'dt-actions' }, btn('Adicionar refeição', () => abrir('refeicao'), 'btn-primary')) : null));
  }
  if (b.jantas) out.push(cartaoJantas());
  return out;
}

// Chat da dieta --------------------------------------------------------------------------------------
function chat() {
  const c = ctx.chat;
  const msgs = ctx.dia.conversa.slice(-12).map((m) => h('div', { class: `dt-msg${m.quem === 'Claude' ? ' is-claude' : ' is-eu'}`, title: `${m.quem}, ${m.hora}` }, m.texto));
  const input = h('textarea', {
    class: 'dt-chat-input', rows: '1', maxlength: '1500', placeholder: 'O que mudou hoje?', 'aria-label': 'O que mudou na dieta de hoje',
    onInput: (e) => { c.texto = e.target.value; },
    onKeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviar(); } },
  });
  input.value = c.texto;
  const send = h('button', { class: 'btn btn-primary dt-chat-send', type: 'button', title: 'Pedir proposta (Enter)', 'aria-label': 'Pedir proposta', disabled: !!c.pendente, onClick: enviar });
  send.innerHTML = ENVIAR;
  const p = c.proposta;
  const lista = h('div', { class: 'dt-chat-list', role: 'log', 'aria-live': 'polite' }, msgs,
    !msgs.length && !p && !c.pendente ? [
      h('p', { class: 'dt-chat-vazio muted', text: 'Conte o que mudou e o Claude refaz a dieta de hoje, olhando a hora, o treino e a agenda.' }),
      h('div', { class: 'dt-chat-ideias' }, IDEIAS.map((t) => btn(t, () => { c.texto = t; render(); ctx.el.querySelector('.dt-chat-input')?.focus(); }, 'dt-chat-ideia'))),
    ] : null,
    c.pendente ? [h('div', { class: 'dt-msg is-eu', text: c.pendente }), h('p', { class: 'small muted', role: 'status', text: 'Montando a proposta…' })] : null,
    p ? h('div', { class: 'dt-proposta' },
      h('div', { class: 'dt-msg is-eu', text: p.pedido }),
      h('div', { class: 'dt-msg is-claude', text: p.resposta }),
      p.refeicoes ? h('strong', { class: 'small', text: 'Proposta para hoje (ainda não gravada)' }) : null,
      p.refeicoes ? listaRefeicoes(p.refeicoes, { hoje: true }) : null,
      h('div', { class: 'dt-actions' },
        btn(p.refeicoes ? 'Usar hoje' : 'Guardar resposta', () => aceitar().catch(falhou), 'btn-primary'),
        btn('Descartar', () => { c.proposta = null; c.texto = p.pedido; render(); }, 'btn-ghost'))) : null,
    c.erro ? h('p', { class: 'dt-erro', role: 'alert', text: c.erro }) : null);
  const el = card('Chat da dieta', null, lista, p ? null : h('div', { class: 'dt-chat-box' }, input, send));
  el.classList.add('dt-chat');
  requestAnimationFrame(() => { lista.scrollTop = lista.scrollHeight; });
  return el;
}

async function agendaDeHoje(iso) {
  try {
    const org = organizer(ctx.api);
    await org.ready();
    return org.occurrences(iso, iso).filter((o) => !o.skip).map((o) => [o.allDay ? 'dia todo' : `${o.ev.inicio} às ${o.ev.fim || '?'}`, o.ev.titulo].filter(Boolean).join(' · '));
  } catch (err) { console.error('[dieta] agenda:', err); return []; }
}

async function enviar() {
  const meu = ctx;
  const c = meu.chat;
  const texto = c.texto.trim();
  if (!texto || c.pendente) return;
  const iso = hojeIso();
  const dow = new Date().getDay();
  const hora = horaAgora();
  c.pendente = texto;
  c.erro = '';
  c.texto = '';
  render();
  try {
    const d = meu.treino[dow];
    const agenda = await agendaDeHoje(iso);
    const r = await meu.api.pessoal.ajustarDieta({
      mensagem: texto, data: iso, diaSemana: D.DIAS[dow].toLowerCase(), hora,
      plano: D.planoEmTexto(meu.refeicoes, meu.metas), refeicoes: meu.dia.refeicoes || meu.refeicoes, ajustada: !!meu.dia.refeicoes,
      treino: d.exercicios.length ? `${d.nome || 'treino'}${d.hora ? ` às ${d.hora}` : ''} (${d.exercicios.map((e) => e.nome).join(', ')})` : 'sem treino cadastrado hoje',
      agenda, conversa: meu.dia.conversa.slice(-16),
    });
    c.proposta = { ...r, pedido: texto, hora, iso };
  } catch (err) {
    c.erro = limpaErro(err);
    c.texto = texto; // nada do que ele escreveu se perde
  }
  c.pendente = '';
  if (ctx === meu) render();
}

async function aceitar() {
  const c = ctx.chat;
  const p = c.proposta;
  if (!p) return;
  if (p.iso !== hojeIso()) { c.proposta = null; render(); throw new Error('O dia mudou. Peça a proposta de novo.'); }
  const antes = ctx.dia.refeicoes;
  const nome = (await ctx.api.config.get('userName')) || 'Você';
  c.proposta = null;
  const gravar = (fn) => mudar(D.nomeDoDia(p.iso), `Dieta de ${p.iso}`, fn);
  await gravar((t) => D.comConversa(p.refeicoes ? D.comDiaRefeicoes(t, p.refeicoes) : t,
    [{ quem: nome, hora: p.hora, texto: p.pedido }, { quem: 'Claude', hora: horaAgora(), texto: p.resposta }]));
  if (!ctx) return;
  render();
  if (p.refeicoes) ctx.api.ui.toast('Dieta de hoje ajustada.', { type: 'ok', action: { label: 'Desfazer', onClick: () => gravar((t) => D.comDiaRefeicoes(t, antes)) } });
}

async function voltarAoPlano() {
  const iso = hojeIso();
  const ok = await ctx.api.ui.confirm({ title: 'Voltar ao plano', message: 'Trocar a dieta ajustada de hoje pela do plano de sempre?', confirmLabel: 'Voltar ao plano' });
  if (ok && ctx) await mudar(D.nomeDoDia(iso), `Dieta de ${iso}`, (t) => D.comDiaRefeicoes(t, null)).catch(falhou);
}

// Blocos que aparecem --------------------------------------------------------------------------------
function painelBlocos() {
  const salvar = (v) => { ctx.blocos = v; ctx.api.config.set('dietaBlocos', v).catch(falhou); render(); };
  return h('section', { class: 'card dt-blocos', 'aria-label': 'Blocos que aparecem' },
    D.BLOCOS.map(([k, rotulo]) => {
      const marca = h('input', { type: 'checkbox', onChange: (e) => salvar({ ...ctx.blocos, [k]: e.target.checked }) });
      marca.checked = ctx.blocos[k];
      return h('label', { class: 'dt-check' }, marca, h('span', { text: rotulo }));
    }),
    btn('Voltar ao padrão', () => salvar({ ...D.BLOCOS_PADRAO }), 'btn-ghost'));
}

const rotuloNota = (n) => (n === 'Refeicoes' ? 'Refeições' : n);

// Desenho --------------------------------------------------------------------------------------------
function mudarView(id) {
  ctx.view = id;
  ctx.form = null;
  ctx.editDia = null;
  ctx.editRef = false;
  try { localStorage.setItem(VIEW_KEY, id); } catch { /* sem armazenamento */ }
  render();
}

function render() {
  if (!ctx || !ctx.refeicoes) return;
  clearTimeout(ctx.timer);
  const b = ctx.blocos;
  const vistas = VIEWS.filter(([id]) => id === 'hoje' || (id === 'treino' ? b.treino : b.refeicoes || b.metas || b.jantas));
  const view = vistas.some(([id]) => id === ctx.view) ? ctx.view : 'hoje';
  const noChat = document.activeElement && document.activeElement.classList.contains('dt-chat-input');
  const corpo = view === 'treino' ? viewTreino() : view === 'dieta' ? viewDieta() : viewHoje();
  ctx.el.replaceChildren(h('div', { class: 'dt-root' },
    h('header', { class: 'dt-head' },
      h('div', {},
        h('h1', { class: 'display', text: 'Dieta e treino' }),
        h('span', { class: 'small muted', text: ctx.tem.length ? `Do cofre: ${ctx.tem.map(rotuloNota).join(', ')}` : 'Só na conta pessoal' })),
      h('div', { class: 'dt-head-ctl' },
        vistas.length > 1 ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Ver' }, vistas.map(([id, rotulo]) => h('button', {
          class: `seg-btn${view === id ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(view === id), onClick: () => mudarView(id),
        }, rotulo))) : null,
        btn('Blocos', () => { ctx.ajustando = !ctx.ajustando; render(); }, 'btn-ghost', { 'aria-expanded': String(!!ctx.ajustando) }))),
    ctx.ajustando ? painelBlocos() : null,
    ...corpo.filter(Boolean),
    ctx.tem.length ? h('footer', { class: 'dt-foot' }, ctx.tem.map((n) => btn(`Abrir ${rotuloNota(n)} no Obsidian`,
      () => ctx.api.vault.openInObsidian(`wiki/areas/Dieta e treino/${n}.md`).catch(falhou), 'btn-ghost'))) : null));
  if (noChat) ctx.el.querySelector('.dt-chat-input')?.focus({ preventScroll: true });
  agendar(view);
}

// "agora"/"próxima" mudam na hora das refeições: um timer só, até a próxima troca.
function agendar(view) {
  if (view !== 'hoje' || ctx.form) return;
  const now = new Date();
  const agora = now.getHours() * 60 + now.getMinutes();
  let prox = Infinity;
  for (const r of deHoje()) {
    const m = D.minutos(r.hora);
    if (m === null) continue;
    if (m > agora) prox = Math.min(prox, m);
    else if (m + 90 > agora) prox = Math.min(prox, m + 90);
  }
  if (Number.isFinite(prox)) ctx.timer = setTimeout(() => { if (ctx) render(); }, Math.max(1000, (prox - agora) * 60000 - now.getSeconds() * 1000 + 500));
}

export default {
  id: 'dieta-treino',
  title: 'Dieta e treino',
  contas: ['pessoal'], // o shell esconde e desmonta a aba nas outras contas; o main recusa os dados
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>',

  async mount(el, api) {
    if (!api.pessoal) throw new Error('Dieta e treino não está disponível.');
    let view = 'hoje';
    try { view = localStorage.getItem(VIEW_KEY) || 'hoje'; } catch { /* padrão */ }
    ctx = { api, el, view, editDia: null, editRef: false, jantas: null, app: '', tem: [], blocos: { ...D.BLOCOS_PADRAO }, refeicoes: null, form: null, chat: { texto: '', pendente: '', proposta: null, erro: '' }, lido: '', timer: 0, ajustando: false, offs: [] };
    const meu = ctx;
    el.replaceChildren(h('p', { class: 'muted', text: 'Lendo…' }));
    meu.blocos = D.blocos(await api.config.get('dietaBlocos'));
    if (ctx !== meu) return;
    const onShow = () => { if (ctx) render(); };
    el.addEventListener('module:show', onShow);
    ctx.offs.push(() => el.removeEventListener('module:show', onShow));
    ctx.offs.push(api.dates.onDayChange(() => { if (ctx) load().catch(falhou); }));
    await load();
  },

  unmount() {
    if (!ctx) return;
    clearTimeout(ctx.timer);
    for (const off of ctx.offs) if (typeof off === 'function') off();
    ctx = null;
  },

  onVaultChange(paths) {
    if (ctx && (paths || []).some((p) => p.startsWith('wiki/areas/Dieta e treino'))) load().catch(falhou);
  },
};
