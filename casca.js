// IRON no celular, versão fiel: as MESMAS abas do computador (src/renderer/modules) numa casca de celular.
// A casca só fornece o que o shell.js fornece no computador: cofre, avisos, confirmações, datas e a troca de aba.
// Finanças é um resumo só para consulta (web/financas.js) e só aparece se ele ligar no computador. Claude, Agentes e Mapa não entram.
import * as dates from './r/lib/dates.js';
import { h } from './r/lib/dom.js';
import { entrarNaAba } from './r/lib/fluido.js';
import { infoButton, showInfo, closeInfo } from './r/lib/popups.js';
import { criarTroca } from './troca.js';
import { API, lerRepo, repoDoEndereco } from './dados.js';
import hoje from './hoje.js';
import financas from './financas.js';
import { organizar, visiveisDe } from './r/lib/abas.js';
import { paletaValida, cantosValidos } from './r/lib/aparencia.js';
import { cronometro } from './r/lib/cronometro.js';
import { tempoDoAviso, tempoDeLeitura, textoCurto } from './r/lib/avisos-ajustes.js';
import { organizer } from './r/lib/organizador.js';

const ABAS = ['hoje', 'agenda', 'tarefas', 'financas', 'dieta-treino', 'cronometro', 'ideias'];
const CABEM = 5; // com mais abas que isso, a última posição vira "Mais"
const PASTA_PESSOAL = { dieta: 'wiki/areas/Dieta e treino', quarto: 'wiki/areas/Quarto' };
const MAIS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';
const $ = (id) => document.getElementById(id);
const semCodigo = (e) => String(e?.message || e).replace(/^\[[A-Z_]+\]\s*/, '');

const troca = criarTroca({ guarda: localStorage, api: API });
const { cofre } = troca;
const PROPRIAS = { hoje, financas }; // aba redesenhada para o celular; as outras são as do computador
const modulos = new Map();
let ativa = null;
let ajustes = {}; // as configurações do notebook (src/main/espelho-ajustes.js); mandam nas deste aparelho

function toast(texto, { type = 'info', action = null, title = null } = {}) {
  const sair = () => { t.classList.add('is-leaving'); setTimeout(() => t.remove(), 250); };
  const t = h('div', { class: `toast toast-${type}${action ? ' has-action' : ''}`, role: type === 'error' ? 'alert' : null },
    h('span', { class: 'toast-msg', text: title ? `${title}: ${semCodigo(texto)}` : semCodigo(texto) }),
    action?.label ? h('button', { class: 'toast-action', type: 'button', text: action.label, onClick: () => { sair(); action.onClick?.(); } }) : null);
  const protegido = type === 'error' || !!action;
  if (ajustes.avisoTexto === 'curto' && type !== 'error') t.querySelector('.toast-msg').textContent = textoCurto(t.querySelector('.toast-msg').textContent);
  $('toasts').replaceChildren(t);
  const ms = tempoDoAviso({ padraoMs: tempoDeLeitura(texto, { folga: protegido }), protegido, tempo: ajustes.avisoTempo, tudo: ajustes.avisoTempoTudo });
  if (ms === null) t.append(h('button', { class: 'toast-x', type: 'button', 'aria-label': 'Fechar', text: '×', onClick: sair }));
  else setTimeout(sair, ms);
  return sair;
}

let responder = null;
function choose({ title = 'Escolha', message = '', options = [], input = null } = {}) {
  responder?.(null);
  return new Promise((resolve) => {
    const campo = input ? h('input', { class: 'input confirm-input', type: 'text', placeholder: input.placeholder || '', 'aria-label': input.label || input.placeholder || 'Texto' }) : null;
    if (campo && input.value) campo.value = String(input.value);
    responder = (v) => { responder = null; $('confirm-layer').hidden = true; $('confirm-layer').replaceChildren(); resolve(v); };
    $('confirm-layer').replaceChildren(h('div', { class: 'confirm', role: 'alertdialog', 'aria-modal': 'true' },
      h('h2', { text: title }), message ? h('p', { text: message }) : null, campo,
      h('div', { class: 'confirm-actions' }, options.map((o) => h('button', {
        type: 'button', class: `btn ${o.primary ? 'btn-primary' : 'btn-ghost'}${o.danger ? ' btn-danger' : ''}`, text: o.label,
        onClick: () => responder(o.cancel ? null : { id: o.id, value: campo ? campo.value.trim() : '' }),
      })))));
    $('confirm-layer').hidden = false;
  });
}
const confirm = async ({ title = 'Confirmar', message = '', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false } = {}) => !!(await choose({
  title, message, options: [{ id: 'nao', label: cancelLabel, cancel: true }, { id: 'sim', label: confirmLabel, primary: true, danger }],
}));

const config = {
  tudo: (() => { try { return JSON.parse(localStorage.getItem('iron-celular-config')) || {}; } catch { return {}; } })(),
  get: async (k) => ({ userName: 'você', claudeAccount: 'pessoal', ...config.tudo, ...ajustes })[k] ?? null,
  set: async (k, v) => {
    if (k in ajustes) { ajustes = { ...ajustes, [k]: v }; return v; } // vale até a próxima leitura do notebook
    config.tudo[k] = v; localStorage.setItem('iron-celular-config', JSON.stringify(config.tudo));
    return v;
  },
};
const noComputador = async () => { toast('Isto só funciona no computador.'); return false; };
const caminho = (area, nome) => `${PASTA_PESSOAL[area]}/${nome}.md`;

const api = Object.freeze({
  vault: Object.freeze({ ...cofre, openInObsidian: noComputador }),
  config: Object.freeze({ get: config.get, set: config.set, onChanged: () => () => {} }),
  claude: Object.freeze({ send: noComputador, focus: noComputador, switchAccount: noComputador, account: 'pessoal', session: null }),
  ui: Object.freeze({
    toast, confirm, choose, info: showInfo, infoButton, closeInfo, openTab: (id) => abrir(id),
    openUrl: async (url) => { if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener'); },
    badge: (id, n) => { const m = modulos.get(id); if (m) { m.selo = Math.max(0, Number(n) || 0); barra(); } },
    configCronometro: noComputador, novaTarefa: (dia) => novaTarefa(dia),
  }),
  financas: Object.freeze({ resumo: () => troca.financas }),
  dates: Object.freeze({ ...dates }),
  pessoal: Object.freeze({
    ler: async (area, nome) => { const p = caminho(area, nome); try { return await cofre.read(p); } catch { return { path: p, text: null, hash: null }; } },
    gravar: (area, nome, texto, hash) => cofre.write(caminho(area, nome), texto, hash ? { expectHash: hash } : { create: true }),
    ajustarDieta: () => Promise.reject(new Error('O chat da dieta usa o Claude e só funciona no computador.')),
  }),
});
cofre.onChange((paths) => { for (const m of modulos.values()) if (m.montada) m.mod.onVaultChange?.(paths); });

function botao(id) {
  const { mod, selo } = modulos.get(id);
  const ic = h('span', { class: 'tab-icon', 'aria-hidden': 'true' });
  ic.innerHTML = mod.icon; // SVG fixo do próprio módulo
  return h('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': String(id === ativa), onClick: () => abrir(id) },
    ic, h('span', { class: 'tab-label', text: mod.title }), selo ? h('span', { class: 'tab-badge num', text: selo > 99 ? '99+' : String(selo) }) : null);
}
const fecharMais = () => { $('mais').hidden = true; $('mais').replaceChildren(); };
const visiveis = () => visiveisDe(organizar(ABAS.filter((id) => modulos.has(id) && (id !== 'financas' || troca.financas)), ajustes.abas));
function barra() {
  const ids = visiveis();
  const naBarra = ids.length > CABEM ? ids.slice(0, CABEM - 1) : ids;
  const resto = ids.slice(naBarra.length);
  $('barra').style.setProperty('--n', naBarra.length + (resto.length ? 1 : 0));
  const ic = h('span', { class: 'tab-icon', 'aria-hidden': 'true' });
  ic.innerHTML = MAIS;
  $('barra').replaceChildren(...naBarra.map(botao), ...(resto.length ? [
    h('button', { class: 'tab', type: 'button', 'aria-haspopup': 'menu', 'aria-selected': String(resto.includes(ativa)), onClick: () => {
      if (!$('mais').hidden) { fecharMais(); return; }
      $('mais').replaceChildren(h('div', { class: 'cel-mais' }, resto.map(botao)));
      $('mais').hidden = false;
    } }, ic, h('span', { class: 'tab-label', text: 'Mais' }))] : []));
}

async function abrir(id) {
  if (id === 'rotina') id = 'agenda';
  const m = modulos.get(id);
  if (!m) { noComputador(); return; } // aba escondida abre por dentro (um atalho), como no notebook
  ativa = id;
  document.body.dataset.aba = id;
  pintarDia();
  fecharMais(); closeInfo(); barra();
  for (const [outro, x] of modulos) x.el.hidden = outro !== id;
  document.title = `${m.mod.title} · IRON`;
  $('panel-body').scrollTop = 0;
  config.set('lastTab', id);
  if (!m.montada) {
    m.montada = true;
    try { await m.mod.mount(m.el, api); } catch (err) {
      console.error(`[celular] ${id}:`, err);
      m.montada = false;
      m.el.replaceChildren(h('p', { class: 'module-error', text: `Não consegui abrir esta aba: ${semCodigo(err)}` }));
    }
  }
  if (ativa !== id) return;
  m.el.dispatchEvent(new CustomEvent('module:show'));
  entrarNaAba(m.el);
}

// O tema do IRON é prefers-color-scheme: no notebook o nativeTheme decide; aqui, com Claro ou Escuro fixo, as regras são trocadas.
const regrasDeTema = new Map();
function tema(escolha) {
  const varrer = (regras) => { for (const r of regras) {
    if (r instanceof CSSMediaRule) {
      const m = regrasDeTema.get(r) || (/prefers-color-scheme:\s*(dark|light)/.exec(r.conditionText) || [])[1];
      if (m) { regrasDeTema.set(r, m); r.media.mediaText = ['light', 'dark'].includes(escolha) ? (m === escolha ? 'all' : 'not all') : `(prefers-color-scheme: ${m})`; }
    }
    if (r.cssRules) varrer(r.cssRules);
  } };
  for (const folha of document.styleSheets) varrer(folha.cssRules);
}

// Chega a cada leitura do notebook: abas, cores, tempos. A aba aberta que foi escondida lá dá lugar à primeira visível.
export function aplicar(novos) {
  ajustes = { ...novos };
  const d = document.documentElement.dataset;
  d.palette = paletaValida(ajustes.paleta);
  d.cantos = cantosValidos(ajustes.cantos);
  document.body.dataset.motion = ajustes.motion === 'reduce' ? 'reduce' : 'system';
  tema(ajustes.theme);
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--strip').trim();
  if (ajustes.cronometro) cronometro().definirTempos(ajustes.cronometro);
  document.body.dataset.scope = troca.trabalho ? 'tudo' : 'pessoal';
  organizer(api).setScope(document.body.dataset.scope);
  if (!modulos.size) return;
  if (ativa && !visiveis().includes(ativa)) abrir(visiveis()[0]); else barra();
}

$('mais').addEventListener('click', (e) => { if (e.target === $('mais')) fecharMais(); });

// Folha que sobe de baixo: nova tarefa e situação da troca -----------------------------------------
let fecharFolha = () => {};
function subir(titulo, ...filhos) {
  fecharFolha();
  const antes = document.activeElement;
  const caixa = h('dialog', { class: 'cel-folha', 'aria-label': titulo }, h('h2', { text: titulo }), ...filhos.filter(Boolean));
  fecharFolha = () => { fecharFolha = () => {}; caixa.close(); caixa.remove(); antes?.focus?.({ preventScroll: true }); };
  caixa.addEventListener('click', (e) => { if (e.target === caixa) fecharFolha(); });
  caixa.addEventListener('cancel', (e) => { e.preventDefault(); fecharFolha(); });
  document.body.append(caixa);
  caixa.showModal();
  return caixa;
}
const botaoTexto = (text, onClick, cls = '') => h('button', { class: `btn ${cls}`.trim(), type: 'button', text, onClick });

// Já vem com o dia da folha que está aberta.
function novaTarefa(dia) {
  const D = dates;
  const hojeD = D.today();
  const daFolha = Math.max(0, D.daysBetween(D.toISO(hojeD), dia));
  const prazos = [['Hoje', 0], ['Amanhã', 1], ['Segunda', ((8 - hojeD.getDay()) % 7) || 7], ['Sem prazo', null]];
  if (!prazos.some(([, d]) => d === daFolha)) { const d = D.fromISO(dia); prazos[2] = [`${D.WEEKDAYS_SHORT[d.getDay()]} ${d.getDate()}`, daFolha]; }
  let prazo = daFolha;
  const nome = h('input', { class: 'input', type: 'text', maxlength: '300', placeholder: 'O que precisa ser feito?', 'aria-label': 'Nome da tarefa', enterkeyhint: 'done' });
  const opcoes = h('div', { class: 'cel-prazos', role: 'group', 'aria-label': 'Prazo' });
  const pintar = () => opcoes.replaceChildren(...prazos.map(([rotulo, dias]) => h('button', { type: 'button', 'aria-pressed': String(prazo === dias), text: rotulo, onClick: () => { prazo = dias; pintar(); nome.focus(); } })));
  pintar();
  const criar = async () => {
    const title = nome.value.trim();
    if (!title) { nome.focus(); return; }
    try {
      await organizer(api).addTask({ title, due: prazo === null ? null : D.toISO(D.addDays(hojeD, prazo)), category: 'pessoal' }, 'para-fazer', Infinity);
      fecharFolha();
      toast('Tarefa criada.', { type: 'ok' });
    } catch (err) { toast(err.message, { type: 'error' }); }
  };
  nome.addEventListener('keydown', (e) => { if (e.key === 'Enter') criar(); });
  subir('Nova tarefa', nome, opcoes, botaoTexto('Criar tarefa', criar, 'btn-primary'));
  nome.focus();
}

const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function verTroca() {
  const e = troca.estado;
  subir('Troca com o computador',
    h('p', { text: e.erro || (e.lidoEm ? `Última leitura: ${quando(e.lidoEm)}.` : 'Ainda não leu nada.') }),
    e.esperando ? h('p', { text: `${e.esperando === 1 ? '1 mudança espera' : `${e.esperando} mudanças esperam`} o IRON do computador. Ele aplica quando está aberto.` }) : null,
    e.conflitos.length ? h('ul', { class: 'cel-conflitos' }, e.conflitos.map((c) => h('li', {}, h('strong', { text: c.titulo || 'Sem nome' }), h('span', { text: c.motivo })))) : null,
    h('div', { class: 'cel-acoes' },
      e.conflitos.length ? botaoTexto('Entendi', () => { troca.entendi(); fecharFolha(); }, 'btn-primary') : null,
      botaoTexto('Atualizar agora', async () => { fecharFolha(); if (await troca.atualizar()) toast('Atualizado.', { type: 'ok' }); }, e.conflitos.length ? '' : 'btn-primary'),
      botaoTexto('Sair deste aparelho', async () => {
        fecharFolha();
        const sim = await confirm({ title: 'Sair deste aparelho?', message: e.esperando ? 'A chave e a cópia dos dados saem deste celular. O que ainda não foi aplicado no computador se perde.' : 'A chave e a cópia dos dados saem deste celular. No computador, nada muda.', confirmLabel: 'Sair', danger: true });
        if (sim) { troca.sair(); location.reload(); }
      }, 'btn-ghost')));
}
function pintarTroca() {
  const e = troca.estado;
  const aviso = e.erro ? 'erro' : e.conflitos.length ? 'conflito' : e.rodando ? 'rodando' : e.esperando ? 'espera' : 'ok';
  $('troca').dataset.estado = aviso;
  $('troca-texto').textContent = { erro: 'Sem troca', conflito: 'Confira', rodando: 'Lendo', espera: `${e.esperando} a enviar`, ok: 'Em dia' }[aviso];
  if (!troca.ligado && modulos.size) location.reload(); // foi desligado no computador
}

// Ligar ---------------------------------------------------------------------------------------------
function telaDeLigar() {
  const repo = h('input', { class: 'input', type: 'text', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', placeholder: 'usuario/iron-celular-dados', 'aria-label': 'Repositório de dados' });
  repo.value = repoDoEndereco(location) || '';
  const chave = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'github_pat_…', 'aria-label': 'Chave do celular' });
  const erro = h('p', { class: 'cel-erro', role: 'alert' });
  const ir = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Ligar' });
  const forma = h('form', { class: 'cel-ligar', onSubmit: async (e) => {
    e.preventDefault();
    const r = lerRepo(repo.value);
    if (!r || !chave.value.trim()) { erro.textContent = r ? 'Cole a chave do celular.' : 'O repositório fica no formato usuario/iron-celular-dados.'; return; }
    ir.disabled = true; ir.textContent = 'Ligando'; erro.textContent = '';
    try { await troca.ligar(r, chave.value.trim()); location.reload(); } catch (err) { erro.textContent = semCodigo(err); ir.disabled = false; ir.textContent = 'Ligar'; }
  } },
    h('h1', { text: 'IRON' }),
    h('p', { text: 'Cole a chave que você criou no GitHub só para este celular. Ela fica guardada aqui e só abre o repositório de dados.' }),
    h('label', {}, 'Chave do celular', chave), h('label', {}, 'Repositório', repo), erro, ir);
  erro.textContent = troca.estado.erro || '';
  document.body.classList.add('is-ligar');
  $('panel-body').replaceChildren(forma);
}

// Na cinta, o dia de hoje leva de volta à folha; na própria folha, fica o nome.
function pintarDia() {
  const D = dates.today();
  $('dia').replaceChildren(...(ativa === 'hoje' ? [h('b', { text: 'IRON' })] : [h('b', { text: String(D.getDate()) }), dates.WEEKDAYS_SHORT[D.getDay()]]));
}

async function comecar() {
  $('dia').addEventListener('click', () => abrir('hoje'));
  $('troca').addEventListener('click', verTroca);
  for (const id of ABAS) {
    const estilo = h('link', { rel: 'stylesheet', href: `r/modules/${id}/style.css` });
    const pronto = PROPRIAS[id] ? null : new Promise((ok) => { estilo.onload = ok; estilo.onerror = ok; });
    if (pronto) document.head.insertBefore(estilo, document.querySelector('link[href="casca.css"]'));
    await pronto; // o tema é aplicado sobre as regras já lidas
    const mod = PROPRIAS[id] || (await import(`./r/modules/${id}/module.js`)).default;
    const el = h('section', { class: `module module-${id}`, role: 'tabpanel' });
    el.hidden = true;
    $('panel-body').append(el);
    modulos.set(id, { mod, el, montada: false, selo: 0 });
  }
  aplicar(troca.ajustes);
  const doPc = () => JSON.stringify([troca.ajustes, troca.trabalho, troca.financas]);
  let vistos = doPc();
  troca.onMudou(() => { pintarTroca(); const a = doPc(); if (a !== vistos) { vistos = a; aplicar(troca.ajustes); financas.atualizar(); } });
  pintarTroca();
  const pedida = new URLSearchParams(location.search).get('aba') || await config.get('lastTab');
  abrir(visiveis().includes(pedida) ? pedida : visiveis()[0]);
  const ler = () => { if (document.visibilityState === 'visible' || troca.estado.esperando) troca.atualizar(); }; // ao sair, manda o que ficou na fila
  document.addEventListener('visibilitychange', ler);
  window.addEventListener('online', ler);
  troca.atualizar();
}

if (troca.ligado && troca.temDados) comecar(); else telaDeLigar();
if ('serviceWorker' in navigator && !new URLSearchParams(location.search).has('semsw')) navigator.serviceWorker.register('sw.js').catch(() => {});
