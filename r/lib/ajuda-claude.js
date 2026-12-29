// 0.29.1: "Pedir ajuda ao Claude" a partir da tarefa. Só deixa um rascunho na caixa da aba Claude; quem envia é a pessoa.
import { taskName } from './organizador.js';

export function rascunhoAjuda(t) {
  const br = (iso) => iso.split('-').reverse().join('/');
  const abertas = (t.subtasks || []).filter((s) => s.status === 'open').map((s) => `- ${s.title}`);
  const notas = (t.notes || []).map((n) => String(n).trim()).filter(Boolean);
  return [
    'Me ajude com esta tarefa do meu Kanban.',
    '',
    `Tarefa: ${taskName(t)}`,
    t.due ? `Prazo: ${br(t.due)}` : null,
    abertas.length ? `Subtarefas abertas:\n${abertas.join('\n')}` : null,
    notas.length ? `Observações:\n${notas.join('\n')}` : null,
    '',
    'Preciso de: ',
  ].filter((x) => x !== null).join('\n');
}

// Abre a aba Claude e põe o texto na caixa, depois do que já estiver escrito. Não envia.
export async function abrirRascunho(api, texto, doc = document) {
  await api.claude.focus();
  let caixa = null;
  // a aba pode estar montando (lê o rascunho guardado e o põe na caixa): espera a caixa assentar
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, i ? 150 : 400));
    // a caixa de escrever do painel principal: nem a dos painéis de lado, nem a de editar a mensagem em espera
    caixa = doc.querySelector('.module-claude textarea.cc-input:not(.cc-lado textarea)');
    if (caixa) break;
  }
  if (!caixa) { api.ui.toast('Não achei a caixa de mensagem da aba Claude.', { type: 'error' }); return false; }
  caixa.value = caixa.value.trim() ? `${caixa.value.trimEnd()}\n\n${texto}` : texto;
  caixa.dispatchEvent(new Event('input', { bubbles: true })); // guarda o rascunho e ajusta a altura
  caixa.focus();
  caixa.setSelectionRange(caixa.value.length, caixa.value.length);
  return true;
}
