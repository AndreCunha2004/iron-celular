// Regras do cartão do Kanban, sem tela (testes em scripts/test-0290-tarefas.mjs).
// Ideia e base: AMOR 1.45.0 (lib/quadro.js). A visualização em Quadros saiu na 0.29.1; ficaram as duas regras que as Colunas usam.

// Subtarefas abertas, as com prazo primeiro; `i` = a posição no arquivo, para marcar a certa.
export function queFaltam(subtarefas) {
  return subtarefas.map((s, i) => ({ ...s, i })).filter((s) => s.status === 'open')
    .sort((a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) || a.i - b.i);
}

// Posição real na coluna do arquivo (M18 + R3): a tela só mostra os cartões que passam nos filtros.
// coluna = os do mesmo arquivo e etapa, sem o que se move · antes e depois = os desses que estão à vista, em volta do lugar.
export function posicaoReal(coluna, antes, depois) {
  if (depois.length) return coluna.indexOf(depois[0]);
  return antes.length ? coluna.indexOf(antes.at(-1)) + 1 : coluna.length;
}

// 0.29.1: para onde as atrasadas podem ir. `hoje` = AAAA-MM-DD. A segunda é sempre a próxima (nunca o próprio dia).
export function destinosAdiar(hoje) {
  const base = new Date(`${hoje}T12:00:00Z`);
  const mais = (n) => new Date(base.getTime() + n * 864e5).toISOString().slice(0, 10);
  return [
    { id: 'hoje', nome: 'Hoje', iso: hoje },
    { id: 'amanha', nome: 'Amanhã', iso: mais(1) },
    { id: 'segunda', nome: 'Próxima segunda', iso: mais((8 - base.getUTCDay()) % 7 || 7) },
  ];
}

// 0.29.1: o que o cartão mostra das subtarefas. Canceladas contam como resolvidas, como no detalhe.
export function resumoSubs(subtarefas, limite = 3) {
  const abertas = queFaltam(subtarefas), total = subtarefas.length, feitas = total - abertas.length;
  return { mostrar: abertas.slice(0, limite), mais: Math.max(0, abertas.length - limite), feitas, total, parte: total ? feitas / total : 0 };
}
