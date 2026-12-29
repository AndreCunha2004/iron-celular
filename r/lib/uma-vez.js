// M103 (D24): ação que não roda duas vezes ao mesmo tempo (dois cliques em Salvar, Enter repetido): a segunda é ignorada
// enquanto a primeira não termina. Se a primeira falhar, dá para tentar de novo.
export function umaVez(acao) {
  let andando = false;
  return async (...args) => {
    if (andando) return undefined;
    andando = true;
    try { return await acao(...args); } finally { andando = false; }
  };
}
