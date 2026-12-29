// 0.15 · Pop-ups temporários (pedido do André, 12/12/2026: "notificações pop-ups e botões que disparem um pop-up,
// todos temporários ~20 s"). Três peças:
//   - popupTimer(ms, onEnd, bar): contagem que PARA com o mouse ou o foco em cima e retoma depois; a barrinha mostra o
//     tempo que falta (some com animações reduzidas).
//   - showInfo(anchor, { title, body }): pop-up informativo preso a um botão. Fecha no 2º clique, Esc, clique fora,
//     no × ou sozinho em 20 s. Não é modal: não bloqueia nada.
//   - infoButton({ title, body }): botão (i) redondo que abre o showInfo. Serve para tirar explicações longas
//     (premissas) de avisos e confirmações: o André vê só se quiser.
import { h } from './dom.js';

export const POPUP_MS = 20000;

// Contagem pausável. bar (opcional) = elemento cuja largura vai de 100% a 0% no tempo que falta.
export function popupTimer(ms, onEnd, bar = null) {
  let remaining = ms;
  let started = 0;
  let t = null;
  let done = false;
  const paint = (running) => {
    if (!bar) return;
    const pct = Math.max(0, (remaining / ms) * 100);
    bar.style.transition = 'none';
    bar.style.width = `${pct}%`;
    if (running) {
      void bar.offsetWidth; // aplica a largura atual antes de animar até 0
      bar.style.transition = `width ${remaining}ms linear`;
      bar.style.width = '0%';
    }
  };
  const api = {
    resume() {
      if (done || t) return;
      started = Date.now();
      t = setTimeout(() => { t = null; done = true; onEnd(); }, remaining);
      paint(true);
    },
    pause() {
      if (done || !t) return;
      clearTimeout(t); t = null;
      remaining = Math.max(0, remaining - (Date.now() - started));
      paint(false);
    },
    stop() { done = true; if (t) clearTimeout(t); t = null; },
  };
  api.resume();
  return api;
}

// Pausa enquanto o mouse ou o foco do teclado estiver no elemento.
export function holdWhileHovered(el, timer) {
  el.addEventListener('pointerenter', () => timer.pause());
  el.addEventListener('pointerleave', () => { if (!el.contains(document.activeElement)) timer.resume(); });
  el.addEventListener('focusin', () => timer.pause());
  el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget) && !el.matches(':hover')) timer.resume(); });
}

const bodyNodes = (body) => {
  if (body instanceof Node) return [body];
  return (Array.isArray(body) ? body : String(body || '').split(/\n{2,}/)).filter(Boolean)
    .map((p) => (p instanceof Node ? p : h('p', { text: p })));
};

let current = null; // pop-up informativo aberto (só um por vez)
let seq = 0;

export function closeInfo() { if (current) current.close(); }
// Fecha só se o (i) aberto estiver dentro deste elemento (ex.: a confirmação que acabou de ser respondida).
export function closeInfoIn(container) { if (current && container && container.contains(current.anchor)) current.close(); }

export function showInfo(anchor, { title = 'Informações', body = '', timeout = POPUP_MS } = {}) {
  if (current && current.anchor === anchor) { current.close(); return null; } // 2º clique fecha
  closeInfo();
  const id = `info-pop-${++seq}`;
  const bar = h('i');
  const pop = h('div', { class: 'info-pop', id, role: 'dialog', 'aria-label': title },
    h('div', { class: 'info-pop-head' },
      h('strong', { text: title }),
      h('button', { class: 'info-pop-x', type: 'button', 'aria-label': 'Fechar', title: 'Fechar (Esc)', text: '×', onClick: () => close(true) })),
    h('div', { class: 'info-pop-body' }, bodyNodes(body)),
    h('div', { class: 'info-pop-timer', 'aria-hidden': 'true' }, bar));
  document.body.append(pop);
  place(pop, anchor);

  const timer = popupTimer(timeout, () => close(false), bar);
  holdWhileHovered(pop, timer);
  const onDown = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(false); };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopImmediatePropagation(); // o Esc fecha só o pop-up (não a confirmação nem o painel)
    close(true);
  };
  const onResize = () => place(pop, anchor);
  // Âncora sumiu da tela (o painel, o menu ou a confirmação onde ela estava fechou): fecha junto, sem polling.
  // A tela só se redesenhou (chegou uma cotação): o (i) novo, com o mesmo nome, assume, e o pop-up continua aberto.
  const io = new IntersectionObserver((entries) => { if (entries.some((x) => x.target === anchor && !x.isIntersecting) && !passar()) close(false); });
  function passar() {
    const nome = anchor.getAttribute('aria-label'), novo = !anchor.isConnected && nome && [...document.querySelectorAll('.info-btn')].find((b) => b.getAttribute('aria-label') === nome && b.getClientRects().length);
    if (!novo || !current || current.pop !== pop) return false;
    io.disconnect();
    anchor = current.anchor = novo;
    anchor.setAttribute('aria-expanded', 'true');
    anchor.setAttribute('aria-controls', id);
    place(pop, anchor);
    io.observe(anchor);
    return true;
  }
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  anchor.setAttribute('aria-expanded', 'true');
  anchor.setAttribute('aria-controls', id);
  requestAnimationFrame(() => { if (current && current.pop === pop) io.observe(anchor); });

  function close(focusBack) {
    if (!current || current.pop !== pop) return;
    current = null;
    timer.stop(); io.disconnect();
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    anchor.setAttribute('aria-expanded', 'false');
    anchor.removeAttribute('aria-controls');
    pop.remove();
    if (focusBack && anchor.isConnected) anchor.focus();
  }
  current = { anchor, pop, close };
  return current;
}

// Dentro de uma caixa (confirmação, painel de limites, menu): ao lado da caixa, para não cobrir os botões dela.
// Fora disso (ou sem espaço dos lados): abaixo da âncora, alinhado pela borda que couber; sem espaço embaixo, em cima.
function place(pop, anchor) {
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const hgt = pop.offsetHeight;
  const host = anchor.closest('.confirm, .lim-pop, .acc-menu');
  if (host) {
    const b = host.getBoundingClientRect();
    const top = Math.round(Math.max(8, Math.min(b.top, window.innerHeight - hgt - 8)));
    const side = b.right + 8 + w <= window.innerWidth - 8 ? b.right + 8 : b.left - 8 - w >= 8 ? b.left - 8 - w : null;
    if (side !== null) { pop.style.left = `${Math.round(side)}px`; pop.style.top = `${top}px`; return; }
  }
  let left = r.left + r.width / 2 - 24;
  // dentro do quadro, o balão não passa da borda dele
  const q = anchor.closest('#panel')?.getBoundingClientRect(), cabe = q && q.width >= w + 16;
  left = Math.max(cabe ? q.left + 8 : 8, Math.min(left, (cabe ? Math.min(q.right, window.innerWidth) : window.innerWidth) - w - 8));
  let top = r.bottom + 8;
  if (top + hgt > window.innerHeight - 8 && r.top - hgt - 8 >= 8) top = r.top - hgt - 8;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(Math.max(8, top))}px`;
}

const I_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="4.9" r=".95" fill="currentColor"/></svg>';

// Botão (i). label = texto para leitor de tela e dica do mouse.
export function infoButton({ title = 'Informações', body = '', label = null, timeout = POPUP_MS } = {}) {
  const b = h('button', { class: 'info-btn', type: 'button', 'aria-label': label || `Mais informações: ${title}`, title: label || 'Mais informações', 'aria-expanded': 'false' });
  b.innerHTML = I_ICON; // SVG fixo do app, nunca dado do usuário
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); showInfo(b, { title, body, timeout }); });
  return b;
}
