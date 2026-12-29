// Do valor antigo para o novo sem redesenhar a página: fotografa números, colunas, linhas e barras antes da troca e anima os novos a partir dali.
// A tela já nasce certa: a transição é só o caminho, e quem interromper cai no valor final. A conta é pura (testes em scripts/test-ativos-resumo.mjs).
export const DURACAO = 220;
const CURVA = 'cubic-bezier(.2, .7, .2, 1)';
const TEXTOS = '.inv-big, .pz-valor, .pz-pct, .fx-soma, .inv-l .v, .inv-per .num, .inv-de .v, .rz-v, .ct-num .me-valor, b[data-anima], span[data-anima]', LARGURAS = '.inv-tr > i, .rz-barra > i, i[data-anima]', TRACOS = '.gf-marca, .gf-linha, .gf-sombra';

// ---------- a conta ----------
const NUMERO = /\d[\d.]*(?:,\d+)?/g;
const ler = (t) => Number(t.replace(/\./g, '').replace(',', '.'));
// "R$ 1.000,00" → "R$ 2.500,00" no ponto t (0 a 1). null = não é o mesmo tipo de texto (unidade, sinal ou máscara diferentes): vai direto ao novo.
export function entreTextos(de, para) {
  const a = de.match(NUMERO), b = para.match(NUMERO);
  if (a?.length !== 1 || b?.length !== 1 || de === para || de.replace(NUMERO, '#') !== para.replace(NUMERO, '#')) return null;
  const x = ler(a[0]), y = ler(b[0]), casas = b[0].split(',')[1]?.length || 0;
  return (t) => (t >= 1 ? para : para.replace(NUMERO, (x + (y - x) * t).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })));
}
const pares = (d) => [...d.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const comandos = (d) => d.replace(/[^a-z]/gi, '');
function alturaEm(l, x) {
  if (x <= l[0][0]) return l[0][1];
  const i = l.findIndex((p) => p[0] >= x);
  if (i < 0) return l.at(-1)[1];
  const a = l[i - 1], b = l[i];
  return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
}
// O traço antigo com os mesmos pontos do novo, para um virar o outro. null = não dá (formas diferentes).
export function tracoDePartida(de, para) {
  if (comandos(de) === comandos(para)) return de;
  if (/[^MLCZ]/.test(comandos(de) + comandos(para))) return null;
  const area = /Z$/.test(para), antigos = pares(de), l = area ? antigos.slice(1, -1) : antigos;
  if (area !== /Z$/.test(de) || l.length < 2) return null;
  const n = pares(para).length;
  let i = 0;
  return para.replace(/(-?[\d.]+)([ ,])(-?[\d.]+)/g, (_, x, meio, y) => {
    const ponta = area && (i === 0 || i === n - 1); // os dois cantos da base não sobem
    i++;
    return `${x}${meio}${ponta ? y : Math.round(alturaEm(l, Number(x)) * 100) / 100}`;
  });
}

// ---------- a tela ----------
export const semMovimento = () => typeof Element === 'undefined' || !Element.prototype.animate || document.body.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;

// Cada peça tem um nome que sobrevive à troca: o bloco, o controle em volta, o tipo e a ordem.
function pecas(raiz) {
  const m = new Map(), vezes = new Map();
  const por = (tipo, el, valor) => {
    const base = [tipo, el.closest('[data-b]')?.dataset.b, el.closest('[data-k]')?.dataset.k, el.dataset?.anima || el.classList[0]].join('|'), n = vezes.get(base) || 0;
    vezes.set(base, n + 1);
    m.set(`${base}|${n}`, valor);
  };
  for (const el of raiz.querySelectorAll(TEXTOS)) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (/\d/.test(w.currentNode.data)) por('t', el, w.currentNode);
  }
  for (const el of raiz.querySelectorAll(LARGURAS)) por('l', el, el);
  for (const el of raiz.querySelectorAll(TRACOS)) if (el.getAttribute('d')) por('d', el, el);
  return m;
}
const valorDe = (x) => (x.nodeType === 3 ? x.data : x.getAttribute('d') ?? x.style.width);
export function fotografar(raiz) {
  return semMovimento() ? null : new Map([...pecas(raiz)].map(([k, x]) => [k, valorDe(x)]));
}
// Outra tela: não há valor antigo. O conteúdo aparece e as barras crescem do zero, no mesmo tempo da troca.
export function entrar(raiz) {
  if (semMovimento()) return;
  raiz.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURACAO, easing: 'ease-out' });
  animar(raiz, new Map([...pecas(raiz)].filter(([k]) => k[0] !== 'l').map(([k, x]) => [k, valorDe(x)])));
}
export function animar(raiz, foto) {
  if (!foto) return;
  const textos = [], opcoes = { duration: DURACAO, easing: CURVA };
  for (const [k, x] of pecas(raiz)) {
    const antes = foto.get(k), agora = valorDe(x);
    if (antes === agora) continue;
    if (x.nodeType === 3) {
      const f = antes && entreTextos(antes, agora);
      if (f) textos.push({ x, f });
    } else if (k[0] === 'l') x.animate([{ width: antes || '0%' }, { width: agora }], opcoes);
    else {
      const de = antes && tracoDePartida(antes, agora);
      x.animate(de ? [{ d: `path("${de}")` }, { d: `path("${agora}")` }] : [{ opacity: 0 }, { opacity: 1 }], opcoes);
    }
  }
  if (!textos.length) return;
  const inicio = performance.now();
  let fim = false;
  const pintar = (t) => { for (const { x, f } of textos) x.data = f(t); };
  const passo = () => {
    if (fim) return;
    const t = Math.min(1, (performance.now() - inicio) / DURACAO);
    pintar(t < 1 ? 1 - (1 - t) ** 3 : 1);
    if (t < 1) requestAnimationFrame(passo); else fim = true;
  };
  passo();
  setTimeout(() => { if (!fim) { fim = true; pintar(1); } }, DURACAO + 80); // janela escondida não tem quadros: o número não pode parar no meio
}
