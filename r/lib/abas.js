// 0.21 · M79: barra lateral editável. Ordem e abas escondidas ficam no config (chave 'abas': { ordem, ocultas }).
// Vazio = como sempre foi (ordem do modules.json, tudo visível). Id desconhecido é ignorado, aba nova aparece no fim e
// pelo menos uma fica visível. Aba escondida continua existindo: o que abre por dentro do IRON (activate) abre igual, e o
// ícone dela aparece enquanto você estiver nela.
// Na barra: clicar e segurar entra no modo de edição (arrastar reordena, clicar mostra ou esconde); Esc ou "Pronto" sai.
// No modo de edição, pelo teclado: setas andam, Alt+setas movem, Enter ou Espaço mostra ou esconde.

export const SEGURAR_MS = 500;
const FOLGA_PX = 6; // mexeu mais que isso antes do tempo = não é "segurar"

export function organizar(disponiveis, salvo) {
  const lista = (v) => (Array.isArray(v) ? [...new Set(v)].filter((id) => disponiveis.includes(id)) : []);
  const ordem = lista(salvo && salvo.ordem);
  for (const id of disponiveis) if (!ordem.includes(id)) ordem.push(id);
  const ocultas = lista(salvo && salvo.ocultas);
  if (ordem.length && ocultas.length === ordem.length) ocultas.splice(ocultas.indexOf(ordem[0]), 1);
  return { ordem, ocultas };
}
export const visiveisDe = ({ ordem, ocultas }) => ordem.filter((id) => !ocultas.includes(id));
export function mover(ordem, id, destino) {
  const out = ordem.filter((x) => x !== id);
  if (out.length === ordem.length) return ordem.slice();
  out.splice(Math.max(0, Math.min(destino, out.length)), 0, id);
  return out;
}
// null = não pode (seria esconder a última visível).
export function mostrar(cfg, id, on) {
  if (!cfg.ordem.includes(id)) return cfg;
  const ocultas = cfg.ocultas.filter((x) => x !== id);
  if (!on) {
    if (cfg.ordem.length - ocultas.length <= 1) return null;
    ocultas.push(id);
  }
  return { ordem: cfg.ordem, ocultas };
}

// Controle da barra. nav = #tabs; modulos = state.modules (id -> { mod, tab }); ativa() = id da aba à vista (null nas
// Configurações); bloqueada(id) = aba que não existe para a conta ativa (M87): some até na edição; abrir(id) = activate; salvar(cfg); avisar(texto); pronto = botão "Pronto" (escondido fora da edição).
export function barraAbas({ nav, modulos, ativa, abrir, salvar, avisar, pronto, bloqueada = () => false, win = globalThis.window, doc = globalThis.document }) {
  let cfg = { ordem: [], ocultas: [] };
  let editando = false;
  let gesto = null; // { id, x, y, timer, arrastou }
  let engolir = false; // o clique que vem depois de segurar ou arrastar não conta
  const ouvintes = new Set();

  const idDe = (el) => [...modulos].find(([, e]) => e.tab === el)?.[0] || null;
  const tabDoEvento = (e) => (e.target && e.target.closest ? e.target.closest('.tab') : null);

  // O que esta conta vê na barra. Se só sobrou aba bloqueada, mostra a primeira que a conta pode abrir.
  function visiveis() {
    const v = visiveisDe(cfg).filter((id) => !bloqueada(id));
    return v.length ? v : cfg.ordem.filter((id) => !bloqueada(id)).slice(0, 1);
  }

  function desenhar() {
    const na = ativa();
    const vis = visiveis();
    const foco = doc.activeElement;
    cfg.ordem.forEach((id, i) => {
      const { tab, mod } = modulos.get(id);
      const oculta = !vis.includes(id);
      if (nav.children[i] !== tab) nav.insertBefore(tab, nav.children[i] || null); // a ordem na tela é a da lista
      tab.hidden = bloqueada(id) || (oculta && !editando && id !== na);
      tab.classList.toggle('is-off', oculta);
      if (editando) tab.setAttribute('aria-label', `${mod.title}: ${oculta ? 'escondida' : 'visível'}`);
      else tab.removeAttribute('aria-label');
    });
    // uma aba alcançável pelo Tab do teclado, mesmo quando a ativa não está na barra
    const alcancavel = cfg.ordem.some((id) => { const { tab } = modulos.get(id); return !tab.hidden && tab.tabIndex === 0; });
    if (!alcancavel && vis.length) modulos.get(vis[0]).tab.tabIndex = 0;
    if (foco && foco !== doc.activeElement && idDe(foco)) foco.focus(); // mover o botão no DOM tira o foco dele
    if (pronto) pronto.hidden = !editando;
    doc.body.classList.toggle('is-tab-edit', editando);
  }

  function aplicar(novo, { gravar = true } = {}) {
    cfg = organizar([...modulos.keys()], novo);
    desenhar();
    if (gravar) salvar({ ordem: cfg.ordem.slice(), ocultas: cfg.ocultas.slice() });
    for (const cb of ouvintes) cb();
  }

  function alternar(id, on = cfg.ocultas.includes(id)) {
    const novo = mostrar(cfg, id, on);
    if (!novo || (!on && !visiveisDe(novo).some((x) => !bloqueada(x)))) { avisar('Pelo menos uma aba fica visível.'); desenhar(); for (const cb of ouvintes) cb(); return false; }
    aplicar(novo);
    return true;
  }
  const moverAba = (id, destino) => aplicar({ ordem: mover(cfg.ordem, id, destino), ocultas: cfg.ocultas });

  const onEsc = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation(); // o Esc só sai da edição; não fecha o painel
    sair();
  };
  const onFora = (e) => { if (!(e.target && e.target.closest && e.target.closest('.sidebar'))) sair({ redirecionar: false }); };

  function entrar() {
    if (editando) return;
    editando = true;
    win.addEventListener('keydown', onEsc, true);
    win.addEventListener('pointerdown', onFora, true);
    desenhar();
  }
  // redirecionar: saiu por Esc/Pronto em cima de uma aba que acabou de esconder = vai para a primeira visível.
  function sair({ redirecionar = true } = {}) {
    if (!editando) return;
    editando = false;
    fimDoGesto();
    win.removeEventListener('keydown', onEsc, true);
    win.removeEventListener('pointerdown', onFora, true);
    const na = ativa();
    if (redirecionar && na && cfg.ocultas.includes(na)) abrir(visiveis()[0]);
    desenhar();
  }

  // Segurar e arrastar ---------------------------------------------------------------------------
  function onMove(e) {
    if (!gesto) return;
    const longe = Math.hypot(e.clientX - gesto.x, e.clientY - gesto.y) > FOLGA_PX;
    if (!editando) { if (longe) fimDoGesto(); return; }
    if (!longe && !gesto.arrastou) return;
    gesto.arrastou = true;
    engolir = true;
    const outras = cfg.ordem.filter((id) => id !== gesto.id);
    let destino = outras.findIndex((id) => { const r = modulos.get(id).tab.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (destino < 0) destino = outras.length;
    if (cfg.ordem.indexOf(gesto.id) !== destino) moverAba(gesto.id, destino);
  }
  function fimDoGesto() {
    if (!gesto) return;
    clearTimeout(gesto.timer);
    gesto = null;
    win.removeEventListener('pointermove', onMove);
    win.removeEventListener('pointerup', fimDoGesto);
    win.removeEventListener('pointercancel', fimDoGesto);
  }
  nav.addEventListener('pointerdown', (e) => {
    engolir = false;
    const tab = tabDoEvento(e);
    const id = tab && idDe(tab);
    if (!id || e.button !== 0) return;
    fimDoGesto();
    gesto = { id, x: e.clientX, y: e.clientY, timer: 0, arrastou: false };
    if (!editando) gesto.timer = setTimeout(() => { engolir = true; entrar(); }, SEGURAR_MS);
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', fimDoGesto);
    win.addEventListener('pointercancel', fimDoGesto);
  });
  // captura: na edição o clique mostra/esconde e não chega no botão (que abriria a aba)
  nav.addEventListener('click', (e) => {
    const tab = tabDoEvento(e);
    const id = tab && idDe(tab);
    if (!e.detail) engolir = false; // Enter/Espaço: não é o clique que sobra de um arraste
    if (!id || (!editando && !engolir)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (engolir) { engolir = false; return; }
    alternar(id);
  }, true);

  // true = a tecla era da edição.
  function tecla(e) {
    if (!editando) return false;
    const passo = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    const id = idDe(tabDoEvento(e));
    if (!passo || !id) return false;
    e.preventDefault();
    const i = cfg.ordem.indexOf(id);
    if (e.altKey) moverAba(id, i + passo);
    const naBarra = cfg.ordem.filter((x) => !bloqueada(x));
    const alvo = modulos.get(e.altKey ? id : naBarra[(naBarra.indexOf(id) + passo + naBarra.length) % naBarra.length]).tab;
    alvo.tabIndex = 0;
    alvo.focus();
    return true;
  }

  if (pronto) pronto.addEventListener('click', () => sair());

  return {
    iniciar(salvo) { aplicar(salvo, { gravar: false }); },
    desenhar, entrar, sair, tecla, alternar, mover: moverAba,
    restaurar: () => aplicar({ ordem: [], ocultas: [] }),
    editando: () => editando,
    ordem: () => cfg.ordem.slice(),
    visiveis,
    bloqueada,
    oculta: (id) => cfg.ocultas.includes(id),
    aoMudar(cb) { ouvintes.add(cb); return () => ouvintes.delete(cb); },
  };
}
