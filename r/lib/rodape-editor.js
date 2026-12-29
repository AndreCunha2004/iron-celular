// 0.18.0 · M48 · Rodapé fixo dos editores (ideia/projeto): quando o "Salvar" acende e qual tecla salva.
// Puro (sem DOM), para os testes em scripts/test-m48.mjs.

// Ideia existente: só acende se algo mudou desde a abertura. Ideia nova: acende quando já tem nome (o título vindo
// da entrada rápida já conta, senão o "Com detalhes" abriria com o Salvar apagado e nada a mudar).
export function podeSalvar({ inicial, atual, nova = false, titulo = '' } = {}) {
  if (nova) return String(titulo || '').trim() !== '';
  return inicial !== atual;
}

// Ctrl+S (ou Cmd+S), sem Shift/Alt; aceita o "S" maiúsculo do Caps Lock.
export function teclaSalvar(e) {
  if (!e || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return false;
  return String(e.key || '').toLowerCase() === 's';
}
