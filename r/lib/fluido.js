// 0.29 · Movimento do IRON num lugar só. Ideia e base: AMOR 1.45.0, do Lucas (lib/fluido.js), adaptada: aqui vale também a
// preferência Configurações › Animações (semMovimento, de lib/transicao.js) e as cores ficam em theme.css.
// Nada anima parado: só quando algo muda ou o André mexe. Finanças tem o movimento próprio (lib/transicao.js).
//   entrarNaAba(el)     o conteúdo da aba sobe e aparece, um bloco depois do outro
//   deslizar(caixa)     item que muda de lugar num redesenho desliza até o lugar novo (FLIP)
//   concluir(el, acao)  o item é riscado e sai; só então a ação roda
//   trocar(el, sentido) mês ou semana nova entra pelo lado para onde ele andou
//   destaque(nav)       o fundo da aba ativa desliza pela barra lateral
//   revelar(el, mudar)  a troca de cores se abre num círculo a partir do botão
import { semMovimento } from './transicao.js';

export const CURVA = 'cubic-bezier(.16, 1, .3, 1)'; // sai rápido e assenta devagar
const MAX_FILA = 14;
const SOBEM = '.card, .folhinha, .tk-col, .tk-done, .tk-parte, .id-card, .ag-month, .ag-week, .fl-sobe';

// ---------- contas puras (testes em scripts/test-0290-fluido.mjs) ----------
// Quanto falta para um item em voo chegar, dado o progresso (0 a 1). null = já chegou.
export const restante = (voo, p) => (p === null || p === undefined || p >= 1 ? null : { x: voo.dx * (1 - p), y: voo.dy * (1 - p) });
// De onde o item parte no redesenho. null = não precisa animar.
export function partida(de, para, falta, alturaDaCaixa) {
  const dx = de.x + (falta ? falta.x : 0) - para.x;
  const dy = de.y + (falta ? falta.y : 0) - para.y;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null;
  if (Math.abs(dy) > alturaDaCaixa * 1.5 && Math.abs(dx) < 1) return null; // salto grande: a lista rolou ou foi trocada
  return { dx, dy };
}

// ---------- entrada de aba ----------
export function entrarNaAba(el) {
  if (!el || semMovimento()) return;
  limparEntrada(el);
  void el.offsetWidth; // reinicia
  el.classList.add('fl-entra');
  const inicio = performance.now();
  const marcar = () => {
    const passou = Math.round(performance.now() - inicio);
    let i = 0;
    for (const c of el.querySelectorAll(SOBEM)) {
      if (!c.getClientRects().length || c.parentElement.closest('.fl-subindo')) continue; // só o nível de fora sobe
      const n = Math.min(i++, MAX_FILA);
      if (c.classList.contains('fl-subindo')) continue;
      c.style.setProperty('--fl-i', String(n));
      c.style.setProperty('--fl-passou', `${passou}ms`);
      c.classList.add('fl-subindo');
    }
  };
  marcar();
  // Hoje e Torre se redesenham logo ao abrir: o bloco novo continua a entrada de onde o antigo estava
  el._flMo = new MutationObserver(marcar);
  el._flMo.observe(el, { childList: true, subtree: true });
  el._flTimer = setTimeout(() => limparEntrada(el), 1150); // 40 + 14 × 38 + 520, com folga
}
function limparEntrada(el) {
  clearTimeout(el._flTimer);
  if (el._flMo) { el._flMo.disconnect(); el._flMo = null; }
  el.classList.remove('fl-entra');
  for (const c of el.querySelectorAll('.fl-subindo')) { c.classList.remove('fl-subindo'); c.style.removeProperty('--fl-i'); c.style.removeProperty('--fl-passou'); }
}

// ---------- item que muda de lugar ----------
// `chave(el)` identifica o item entre um redesenho e outro. Devolve a função que desliga.
export function deslizar(caixa, { seletor = '[data-key]', chave = (el) => el.dataset.key, duracao = 420 } = {}) {
  if (!caixa || !globalThis.MutationObserver) return () => {}; // sem navegador (testes), nada a observar
  let antes = new Map();
  let quadro = 0;
  const voos = new Map(); // chave -> { el, dx, dy, anim }: mudança no meio do caminho parte de onde o item está na tela
  const falta = (k) => {
    const v = voos.get(k);
    const r = v && v.anim.playState === 'running' ? restante(v, v.anim.effect.getComputedTiming().progress) : null;
    if (!r) { voos.delete(k); return null; }
    return { el: v.el, ...r };
  };
  const medir = () => {
    const base = caixa.getBoundingClientRect();
    const m = new Map();
    if (!base.width && !base.height) return m; // aba escondida: esquece
    for (const el of caixa.querySelectorAll(seletor)) {
      const k = chave(el);
      if (!k || m.has(k)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const f = falta(k);
      const meu = f && f.el === el;
      m.set(k, { el, x: r.left - base.left - (meu ? f.x : 0), y: r.top - base.top - (meu ? f.y : 0) });
    }
    return m;
  };
  const rodar = () => {
    quadro = 0;
    const agora = medir();
    if (!agora.size || !antes.size || semMovimento() || caixa.classList.contains('fl-entra')) { antes = agora; return; }
    const altura = caixa.getBoundingClientRect().height;
    for (const [k, para] of agora) {
      const { el } = para;
      if (el.classList.contains('is-dragging')) continue;
      const de = antes.get(k);
      if (!de) { el.animate([{ opacity: 0, scale: '.96' }, { opacity: 1, scale: '1' }], { duration: 300, easing: CURVA }); continue; }
      const f = falta(k);
      const mesmo = f && f.el === el;
      if (mesmo && Math.abs(de.x - para.x) < 1 && Math.abs(de.y - para.y) < 1) continue; // já está indo para lá
      const p = partida(de, para, f, altura);
      if (!p) continue;
      if (mesmo) voos.get(k).anim.cancel();
      // `translate`, e não transform: deixa livre o transform do hover e do arraste
      voos.set(k, { el, ...p, anim: el.animate([{ translate: `${p.dx}px ${p.dy}px` }, { translate: '0px 0px' }], { duration: duracao, easing: CURVA }) });
    }
    antes = agora;
  };
  const mo = new MutationObserver(() => { if (!quadro) quadro = requestAnimationFrame(rodar); });
  mo.observe(caixa, { childList: true, subtree: true });
  const ro = new ResizeObserver(() => { if (!quadro) antes = medir(); }); // com um redesenho na fila, quem mede é ele
  ro.observe(caixa);
  const aoMostrar = () => requestAnimationFrame(() => { antes = medir(); });
  caixa.addEventListener('module:show', aoMostrar);
  aoMostrar();
  return () => { mo.disconnect(); ro.disconnect(); caixa.removeEventListener('module:show', aoMostrar); cancelAnimationFrame(quadro); };
}

// ---------- conclusão ----------
// A ação sempre roda. Se ela falhar ou devolver false (o André voltou atrás), o item volta ao normal.
export async function concluir(el, acao, ms = 360) {
  if (!el || semMovimento()) return acao();
  el.classList.add('fl-feito');
  await new Promise((r) => { setTimeout(r, ms); });
  let ok = false;
  try { const r = await acao(); ok = r !== false; return r; } finally { if (!ok) el.classList.remove('fl-feito'); }
}

// ---------- período novo ----------
// sentido: 1 = adiante, -1 = para trás, 0 = só aparece (outra visão)
export function trocar(el, sentido = 0) {
  if (!el || semMovimento()) return;
  el.animate([{ opacity: 0, translate: `${sentido * 28}px 0` }, { opacity: 1, translate: '0 0' }], { duration: 320, easing: CURVA });
}

// ---------- barra lateral ----------
export function destaque(nav) {
  const el = document.createElement('span');
  el.className = 'tab-destaque sem-anim';
  el.setAttribute('aria-hidden', 'true');
  nav.append(el);
  nav.classList.add('tem-destaque');
  let quadro = 0;
  let visto = false;
  const por = () => {
    quadro = 0;
    const aba = nav.querySelector('.tab[aria-selected="true"]:not([hidden])');
    el.classList.toggle('is-off', !aba);
    if (!aba || !aba.offsetHeight) { visto = false; return; }
    el.classList.toggle('sem-anim', !visto); // a primeira posição não desliza
    Object.assign(el.style, { height: `${aba.offsetHeight}px`, width: `${aba.offsetWidth}px`, left: `${aba.offsetLeft}px` }); // a Torre é recuada
    el.style.translate = `0 ${aba.offsetTop}px`;
    visto = true;
  };
  const pedir = () => { if (!quadro) quadro = requestAnimationFrame(por); };
  new MutationObserver(pedir).observe(nav, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'hidden'] });
  new ResizeObserver(pedir).observe(nav);
  pedir();
}

// ---------- cores novas ----------
// `mudar` troca as cores (pode ser assíncrona) e sempre roda, uma vez. Sem movimento, sem startViewTransition ou com a janela
// coberta, troca direto. O erro de `mudar` chega a quem chamou.
export async function revelar(el, mudar) {
  if (!el || semMovimento() || typeof document.startViewTransition !== 'function') { await mudar(); return; }
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const raio = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  let erro = null;
  const troca = document.startViewTransition(async () => { try { await mudar(); } catch (e) { erro = e || new Error('A troca falhou.'); } });
  troca.finished.catch(() => {});
  try {
    await troca.ready;
    document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${raio}px at ${x}px ${y}px)`] },
      { duration: 800, easing: 'cubic-bezier(.45, .05, .4, 1)', pseudoElement: '::view-transition-new(root)' });
  } catch { /* janela coberta ou outra troca por cima: muda sem animar */ }
  await troca.updateCallbackDone;
  if (erro) throw erro;
}
