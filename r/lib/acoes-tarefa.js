// Regras de ação do spec 0.7 que pedem conversa com o André (diálogos dentro do painel). Usado por Kanban (quadro e resumo do período) e Hoje.
//   - Concluir com subtarefa aberta: "Concluir todas" · "Cancelar as abertas" · "Voltar" (a trava).
//   - "Não vou fazer" (cartão ou subtarefa): motivo opcional.
//   - Saiu de Feito com subtarefa aberta: aviso que não bloqueia, com "Revisar".
import { openSubtasks, taskName } from './organizador.js';

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Pergunta o que fazer com as subtarefas abertas e só então conclui. action(opts) faz a gravação
// (opts = { closeMode } ou undefined). Devolve false se o André voltou atrás.
// openCount: nº de abertas quando ele não vem do arquivo (ex.: subtarefas ainda não salvas no editor).
export async function closeWithTrava(api, task, action, openCount = null) {
  const n = openCount != null ? openCount : openSubtasks(task).length;
  if (!n) { await action(undefined); return true; }
  const r = await api.ui.choose({
    title: 'Ainda há subtarefas abertas',
    message: `"${taskName(task)}" tem ${plural(n, 'subtarefa aberta', 'subtarefas abertas')}. Para concluir o cartão, cada subtarefa precisa estar feita ou cancelada.`,
    options: [
      { id: 'back', label: 'Voltar', cancel: true },
      { id: 'cancel', label: 'Cancelar as abertas' },
      { id: 'all', label: 'Concluir todas', primary: true },
    ],
  });
  if (!r) return false;
  await action({ closeMode: r.id });
  return true;
}

// "Não vou fazer": devolve { reason } ou null (desistiu).
export async function askCancel(api, { task, sub } = {}) {
  const open = task && !sub ? openSubtasks(task).length : 0;
  const what = sub ? `a subtarefa "${sub.title}"` : `o cartão "${taskName(task)}"`;
  const r = await api.ui.choose({
    title: 'Não vou fazer',
    message: `Marcar ${what} como ${sub ? 'cancelada' : 'cancelado'}?${open ? (open === 1 ? ' A subtarefa aberta também será cancelada' : ` As ${open} subtarefas abertas também serão canceladas`) + '; as feitas continuam feitas.' : ''}`,
    input: { placeholder: 'Motivo (opcional)', label: 'Motivo' },
    options: [
      { id: 'back', label: 'Voltar', cancel: true },
      { id: 'ok', label: 'Não vou fazer', primary: true, danger: true },
    ],
  });
  return r ? { reason: r.value } : null;
}

// Depois de tirar um cartão de Feito: se ficou subtarefa aberta, avisa sem bloquear.
// `task` = o cartão como estava antes de sair (as subtarefas não mudam ao reabrir).
export function warnReopened(api, org, task) {
  const n = openSubtasks(task).length;
  if (!n) return;
  api.ui.toast(`${plural(n, 'subtarefa aberta', 'subtarefas abertas')} — revisar`, {
    action: { label: 'Revisar', onClick: () => { org.requestOpen(task); api.ui.openTab('tarefas'); } },
  });
}
