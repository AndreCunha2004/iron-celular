// 0.21 · M88 (pedido de 21/12/2026: "os avisos estão muito longos"): Configurações › Avisos › Tempo na tela e Texto.
// Vale para os avisos de dentro do IRON (toast do shell.js). A notificação do Windows só muda no texto (main/avisos.js):
// o tempo dela é o do Windows.

export const LIMITE_CURTO = 80;
export const AJUSTES_PADRAO = Object.freeze({ tempo: 'padrao', tudo: false, texto: 'completo' });
export const segundosValidos = (v) => Number.isInteger(v) && v >= 1 && v <= 120;

// M101: duração dos informativos. 'padrao' = Normal.
export const DURACOES = Object.freeze({ curta: 0.7, longa: 1.6 });

// M101: o aviso pede uma resposta do André? Esse fica até ele responder ou fechar. Botão que só oferece voltar atrás numa
// coisa já feita não pede nada. pede (true/false) = quem chamou sabe melhor.
export function pedeAcao({ acao = null, mascot = null, pede = null } = {}) {
  if (typeof pede === 'boolean') return pede;
  if (mascot === 'permission') return true;
  return !!(acao && acao.label) && !/^(Desfazer|Retomar)$/.test(acao.label);
}

// M101: tempo de leitura do que só informa, proporcional ao texto (3 a 12 s). folga = erro ou aviso com botão: mais 4 s.
export function tempoDeLeitura(texto, { folga = false } = {}) {
  const letras = String(texto || '').trim().length;
  return Math.min(12000, Math.max(3000, 1500 + letras * 60)) + (folga ? 4000 : 0);
}

// Quanto o aviso fica na tela, em ms; null = até fechar. protegido = erro, permissão ou com botão de ação: sem a escolha
// explícita (tudo), eles nunca ficam menos do que o normal; um tempo maior vale também para eles.
export function tempoDoAviso({ padraoMs, protegido = false, tempo = 'padrao', tudo = false }) {
  if (tempo === 'fechar') return null;
  if (!segundosValidos(tempo) && !Object.hasOwn(DURACOES, String(tempo))) return padraoMs;
  const ms = segundosValidos(tempo) ? tempo * 1000 : Math.round(padraoMs * DURACOES[tempo]);
  return protegido && !tudo ? Math.max(padraoMs, ms) : ms;
}

// Uma linha: a primeira frase, se couber; senão corta na última palavra que cabe.
export function textoCurto(texto, limite = LIMITE_CURTO) {
  const linha = String(texto || '').replace(/\s+/g, ' ').trim();
  if (linha.length <= limite) return linha;
  const frase = /^.{12,}?[.!?](?= )/.exec(linha);
  if (frase && frase[0].length <= limite) return frase[0];
  const corte = linha.slice(0, limite - 1);
  const espaco = corte.lastIndexOf(' ');
  return `${(espaco > limite / 2 ? corte.slice(0, espaco) : corte).replace(/[\s.,;:·-]+$/, '')}…`;
}
