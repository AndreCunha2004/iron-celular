// M41: rascunho do detalhe do cartão. Cada mudança é aplicada em memória (texto do quadro → texto novo, as mesmas
// operações puras de tarefas-formato.js) e nada vai para o disco até o "Pronto". Assim o detalhe não grava, relê e
// redesenha a cada clique (era o que fazia o clique "não ir" e a tela piscar).
// Ao gravar: se o arquivo ainda é a base, grava o texto final; se mudou por fora, reaplica os passos sobre o atual.
import { parseTasks } from './tarefas-formato.js';

// Acha o cartão de novo depois de um passo. A linha do cartão (ref.raw) muda quando muda título, prazo, prioridade,
// coluna, 📌...; nesse caso é a linha nova que não existia antes (perto de onde estava, com o mesmo nome se der).
export function locateAfter(prevTasks, nextTasks, prev) {
  const exact = nextTasks.find((t) => t.ref.raw === prev.ref.raw && t.ref.ordinal === prev.ref.ordinal);
  if (exact) return exact;
  const before = new Map();
  for (const t of prevTasks) before.set(t.ref.raw, (before.get(t.ref.raw) || 0) + 1);
  const fresh = nextTasks.filter((t) => {
    const n = before.get(t.ref.raw) || 0;
    if (n > 0) { before.set(t.ref.raw, n - 1); return false; }
    return true;
  });
  if (!fresh.length) return nextTasks.find((t) => t.ref.raw === prev.ref.raw) || null;
  if (fresh.length === 1) return fresh[0];
  const named = fresh.filter((t) => t.title === prev.title);
  const pool = named.length ? named : fresh;
  return pool.sort((a, b) => Math.abs(a.start - prev.start) - Math.abs(b.start - prev.start))[0];
}

const findByRef = (tasks, ref) => tasks.find((t) => t.ref.raw === ref.raw && t.ref.ordinal === ref.ordinal)
  || tasks.find((t) => t.ref.raw === ref.raw) || null;

// M46 (0.15) · Passo de subtarefa com identidade. As operações de subtarefa recebem a POSIÇÃO; se o arquivo mudou por
// fora enquanto o cartão estava aberto (Obsidian, outra conta, skill tarefas), reaplicar pela posição podia marcar ou
// apagar a subtarefa errada. Agora o passo guarda o nome que ela tinha no clique e, na hora de aplicar, acha a posição
// atual por ele: mesma posição → segue; mudou de lugar → usa a nova; sumiu → para com erro (o cartão pergunta antes
// de fechar sem salvar e o arquivo fica intacto). Nomes repetidos: a mais perto da posição original.
const normTitle = (s) => String(s || '').replace(/\s+/g, ' ').trim();
export function resolveSubtask(task, index, title) {
  const subs = (task && task.subtasks) || [];
  const want = normTitle(title);
  if (subs[index] && normTitle(subs[index].title) === want) return index;
  const hits = subs.map((s, i) => (normTitle(s.title) === want ? i : -1)).filter((i) => i >= 0);
  if (!hits.length) throw new Error(`A subtarefa "${want}" mudou por fora enquanto você editava. Reabra o cartão e refaça a mudança.`);
  return hits.sort((a, b) => Math.abs(a - index) - Math.abs(b - index))[0];
}
// fn(text, ref, posiçãoAtual) -> texto novo. sub = a subtarefa no momento do clique ({ title }).
export function subStep(fn, index, sub) {
  const title = sub && sub.title;
  return (text, ref, task) => fn(text, ref, title == null ? index : resolveSubtask(task, index, title));
}
// Mover: acha a origem pelo nome e mantém o mesmo deslocamento (de 2 para 0 continua "2 posições acima").
export function moveSubStep(fn, from, to, sub) {
  const title = sub && sub.title;
  return (text, ref, task) => {
    const at = title == null ? from : resolveSubtask(task, from, title);
    const n = ((task && task.subtasks) || []).length;
    return fn(text, ref, at, Math.max(0, Math.min(n - 1, to + (at - from))));
  };
}

// step(text, ref, task) -> texto novo. Devolve { text, task } ou lança erro (o passo não entra).
function applyStep(text, task, step) {
  const next = step(text, task.ref, task);
  if (next === text) return { text, task };
  const tasks = parseTasks(next).tasks;
  const hit = locateAfter(parseTasks(text).tasks, tasks, task);
  if (!hit) throw new Error('Não achei o cartão depois da mudança.');
  return { text: next, task: hit };
}

export function createDraft(baseText, task) {
  let start = findByRef(parseTasks(baseText).tasks, task.ref);
  if (!start) throw new Error('Esse cartão não está mais no arquivo (mudou por fora).');
  let base = baseText;
  let text = baseText;
  let cur = start;
  let steps = [];

  return {
    get task() { return cur; },
    get text() { return text; },
    get base() { return base; },
    get dirty() { return steps.length > 0 && text !== base; },
    get count() { return steps.length; },
    // Aplica um passo no rascunho. Erro (ex.: trava) não muda nada.
    // 0.16.1 (revisão pmo.dev): passo que não muda nada não entra; mudanças que se anulam (Alta → Média de novo) zeram a
    // lista. Antes, sobravam passos com o texto igual à base: o rebase recusava e o cartão fechava com "saiu do arquivo".
    apply(step) {
      const r = applyStep(text, cur, step);
      if (r.text === text) { cur = r.task; return cur; }
      text = r.text;
      cur = r.task;
      steps.push(step);
      if (text === base) { steps = []; start = cur; }
      return cur;
    },
    // Reaplica todos os passos sobre o texto atual do arquivo (mudou por fora desde a base).
    replay(current) {
      const t0 = findByRef(parseTasks(current).tasks, start.ref);
      if (!t0) throw new Error('O cartão mudou por fora enquanto você editava. Reabra o cartão e refaça a mudança.');
      let acc = { text: current, task: t0 };
      for (const s of steps) acc = applyStep(acc.text, acc.task, s);
      return acc.text;
    },
    // Sem mudanças: acompanha o arquivo (mudou por fora). Com mudanças: mantém o rascunho (o replay resolve no Pronto).
    rebase(newBase) {
      if (steps.length) return false;
      const hit = findByRef(parseTasks(newBase).tasks, cur.ref)
        || locateAfter(parseTasks(base).tasks, parseTasks(newBase).tasks, cur);
      if (!hit) return false;
      base = newBase; text = newBase; cur = hit; start = hit;
      return true;
    },
    // Depois de gravar: a base passa a ser o texto gravado.
    saved(newBase) {
      const hit = findByRef(parseTasks(newBase).tasks, cur.ref);
      base = newBase; text = newBase; steps = [];
      if (hit) { cur = hit; start = hit; }
    },
  };
}
