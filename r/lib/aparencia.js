// 0.29 · Aparência: paletas e cantos (nomes e ids). As cores e os raios ficam no theme.css; aqui só o que vai para <html data-palette>
// e <html data-cantos>. O tema (claro, escuro, sistema) é do main (nativeTheme). As mesmas listas validam em src/main/config.js.
export const PALETAS = Object.freeze([
  ['preto', 'Preto'], ['folhinha', 'Folhinha'], ['oceano', 'Oceano'], ['floresta', 'Floresta'],
  ['lavanda', 'Lavanda'], ['terracota', 'Terracota'], ['grafite', 'Grafite'], ['pb', 'Preto e branco'],
]);
export const CANTOS = Object.freeze([['arredondado', 'Arredondado'], ['geometrico', 'Geométrico']]);
export const TEMAS = Object.freeze([['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Escuro']]);
export const PALETA_PADRAO = 'preto';
export const CANTOS_PADRAO = 'arredondado';

const um = (lista, v, padrao) => (lista.some(([id]) => id === v) ? v : padrao);
export const paletaValida = (v) => um(PALETAS, v, PALETA_PADRAO);
export const cantosValidos = (v) => um(CANTOS, v, CANTOS_PADRAO);
export const nomeDe = (lista, v) => (lista.find(([id]) => id === v) || lista[0])[1];

// Botão Preto e branco: liga guardando a paleta de agora; desliga voltando a ela. `anterior` é o que está no config (paletaAnterior).
export function alternarPB(atual, anterior) {
  if (atual === 'pb') { const volta = paletaValida(anterior); return { paleta: volta === 'pb' ? PALETA_PADRAO : volta, anterior: null }; }
  return { paleta: 'pb', anterior: atual };
}
