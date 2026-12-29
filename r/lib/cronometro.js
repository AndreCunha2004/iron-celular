// 0.29.1: Cronômetro (do AMOR, vestido de IRON): Pomodoro e tempo livre, compartilhados pela aba e pela pílula.
// O estado fica no localStorage (sobrevive a fechar o IRON); os tempos vêm do config.json (chave 'cronometro').
// Tudo é calculado pelo relógio (hora de início e de fim), nunca por contagem: vale depois de o PC dormir.
const CHAVE = 'iron.cronometro';

export const FASES = { foco: 'Foco', curta: 'Pausa curta', longa: 'Pausa longa' };
export const PADRAO = Object.freeze({ foco: 25, curta: 5, longa: 15, cada: 4, auto: false });
export const LIMITES = { foco: [1, 180], curta: [1, 60], longa: [1, 120], cada: [2, 12] };

export function limparTempos(c) {
  const out = {};
  for (const [k, [min, max]] of Object.entries(LIMITES)) {
    const v = c && c[k];
    out[k] = Number.isInteger(v) && v >= min && v <= max ? v : PADRAO[k];
  }
  out.auto = !!c && c.auto === true;
  return out;
}

const dois = (n) => String(n).padStart(2, '0');
// "12:34" até 1 hora, depois "1:02:34".
export function formatar(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(s / 3600);
  return h ? `${h}:${dois(Math.floor(s / 60) % 60)}:${dois(s % 60)}` : `${dois(Math.floor(s / 60))}:${dois(s % 60)}`;
}
// Contagem regressiva arredonda para cima (25:00 no começo, 00:01 no último segundo).
export const formatarDescendo = (ms) => formatar(Math.ceil(Math.max(0, ms) / 1000) * 1000);

export function criarCronometro({ storage = globalThis.localStorage, agora = () => Date.now() } = {}) {
  const ouvintes = new Set();
  let tempos = { ...PADRAO };
  const hoje = () => { const d = new Date(agora()); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  const num = (v) => (Number.isFinite(v) ? v : null);
  const conta = (v) => (Number.isInteger(v) && v >= 0 && v <= 1000 ? v : 0);

  function carregar() {
    const st = {
      modo: 'pomodoro',
      livre: { inicio: null, somado: 0, voltas: [] },
      pomo: { fase: 'foco', fim: null, resta: null, ciclo: 0, esperando: false, visto: true, dia: hoje(), feitos: 0 },
    };
    try {
      const s = JSON.parse(storage.getItem(CHAVE) || 'null');
      if (s && s.modo === 'livre') st.modo = 'livre';
      const l = s && s.livre;
      if (l) st.livre = { inicio: num(l.inicio), somado: Math.max(0, num(l.somado) || 0), voltas: Array.isArray(l.voltas) ? l.voltas.filter(Number.isFinite).slice(-200) : [] };
      const p = s && s.pomo;
      if (p) {
        st.pomo = {
          fase: FASES[p.fase] ? p.fase : 'foco', fim: num(p.fim), resta: num(p.resta), ciclo: conta(p.ciclo),
          esperando: p.esperando === true, visto: p.visto !== false, dia: typeof p.dia === 'string' ? p.dia : hoje(), feitos: conta(p.feitos),
        };
      }
    } catch { /* estado corrompido: começa do zero */ }
    return st;
  }
  const estado = carregar();
  const L = () => estado.livre;
  const P = () => estado.pomo;

  function salvar() {
    try { storage.setItem(CHAVE, JSON.stringify(estado)); } catch { /* sem espaço: segue só na memória */ }
    for (const cb of ouvintes) { try { cb(); } catch (err) { console.error('[cronometro]', err); } }
  }

  // Tempo livre
  const livreRodando = () => L().inicio != null;
  const decorrido = () => L().somado + (livreRodando() ? Math.max(0, agora() - L().inicio) : 0);

  // Pomodoro
  const duracao = (fase = P().fase) => tempos[fase] * 60000;
  const pomoRodando = () => P().fim != null;
  const resta = () => (pomoRodando() ? Math.max(0, P().fim - agora()) : P().resta != null ? P().resta : duracao());
  const comecado = () => pomoRodando() || P().resta != null;
  const virarDia = () => { if (P().dia !== hoje()) { P().dia = hoje(); P().feitos = 0; } };

  function irPara(fase, { fim = null, esperando = false } = {}) {
    Object.assign(P(), { fase, resta: null, fim, esperando, visto: !esperando });
  }
  // Depois do foco: pausa longa quando o ciclo fecha, senão curta. Depois da longa o ciclo recomeça.
  function proxima() {
    if (P().fase === 'foco') return P().ciclo >= tempos.cada ? 'longa' : 'curta';
    if (P().fase === 'longa') P().ciclo = 0;
    return 'foco';
  }

  return {
    assinar(cb) { ouvintes.add(cb); return () => ouvintes.delete(cb); },
    tempos: () => ({ ...tempos }),
    definirTempos(c) { tempos = limparTempos(c); salvar(); },
    modo: () => estado.modo,
    mudarModo(m) { if ((m === 'pomodoro' || m === 'livre') && m !== estado.modo) { estado.modo = m; salvar(); } },

    livreRodando,
    decorrido,
    voltas: () => L().voltas.slice(),
    livreAlternar() {
      if (livreRodando()) { L().somado = decorrido(); L().inicio = null; } else L().inicio = agora();
      estado.modo = 'livre';
      salvar();
    },
    volta() { if (livreRodando()) { L().voltas.push(decorrido()); salvar(); } },
    zerar() { estado.livre = { inicio: null, somado: 0, voltas: [] }; salvar(); },

    fase: () => P().fase,
    duracao,
    pomoRodando,
    resta,
    comecado,
    esperando: () => P().esperando,
    ciclo: () => P().ciclo,
    fim: () => P().fim,
    feitosHoje() { virarDia(); return P().feitos; },
    pomoAlternar() {
      if (pomoRodando()) { P().resta = resta(); P().fim = null; } else Object.assign(P(), { fim: agora() + resta(), resta: null, esperando: false, visto: true });
      estado.modo = 'pomodoro';
      salvar();
    },
    pular() { irPara(proxima()); salvar(); },
    escolher(fase) { if (FASES[fase] && fase !== P().fase) { irPara(fase); salvar(); } },
    reiniciar() { P().ciclo = 0; irPara('foco'); salvar(); },
    // O aviso de fim já foi visto (a aba apareceu): sai da pílula.
    ver() { if (!P().visto) { P().visto = true; salvar(); } },

    // Fecha a etapa que já passou da hora. Devolve { terminou, agora, fim, sozinho } ou null.
    conferir() {
      if (!pomoRodando() || P().fim > agora()) return null;
      const terminou = P().fase;
      const fim = P().fim;
      if (terminou === 'foco') { virarDia(); P().feitos++; P().ciclo++; }
      const fase = proxima();
      // Sozinho, a etapa seguinte conta desde o fim da anterior; se ela também já passou (PC dormindo), espera.
      const sozinho = tempos.auto && agora() < fim + duracao(fase);
      irPara(fase, { fim: sozinho ? fim + duracao(fase) : null, esperando: true });
      salvar();
      return { terminou, agora: fase, fim, sozinho };
    },

    // O que a pílula mostra, ou null quando não há nada em andamento.
    naPilula() {
      const pomo = () => {
        if (pomoRodando()) return { texto: formatarDescendo(resta()), rotulo: FASES[P().fase], rodando: true, tom: P().fase === 'foco' ? 'foco' : 'pausa' };
        if (P().esperando && !P().visto) return { texto: P().fase === 'foco' ? 'Focar' : 'Pausa', rotulo: P().fase === 'foco' ? 'Pausa terminou' : 'Foco concluído', rodando: false, tom: 'fim' };
        if (comecado()) return { texto: formatarDescendo(resta()), rotulo: `${FASES[P().fase]} em pausa`, rodando: false, tom: 'parado' };
        return null;
      };
      const livre = () => (livreRodando() || L().somado ? { texto: formatar(decorrido()), rotulo: livreRodando() ? 'Tempo livre' : 'Tempo livre em pausa', rodando: livreRodando(), tom: livreRodando() ? 'livre' : 'parado' } : null);
      const [a, b] = estado.modo === 'livre' ? [livre(), pomo()] : [pomo(), livre()];
      if (a && a.rodando) return a;
      return b && b.rodando ? b : a || b;
    },
  };
}

let unico = null;
export const cronometro = () => (unico || (unico = criarCronometro()));
