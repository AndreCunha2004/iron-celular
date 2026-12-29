// M69: "Integrar a…" (detalhe do cartão). Dois passos dentro do painel: escolher o cartão de destino (busca, quadros da
// conta ativa) e conferir a prévia antes de confirmar. Só lê; quem grava é o store (org.integrate).
import { h } from '../../lib/dom.js';
import { COLUMNS, TASKS_FILE, taskName } from '../../lib/organizador.js';
import { fold } from '../../lib/tarefas-formato.js';
import { boardsForScope } from '../../lib/conta.js';

const colTitle = (id) => (COLUMNS.find((c) => c.id === id) || { title: id }).title;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Cartões que podem receber: abertos (Feito não recebe), da conta ativa, menos o próprio.
export function integrationTargets(org, task) {
  const boards = new Set([TASKS_FILE, ...boardsForScope(org.boards, org.scope).map((b) => b.file)]);
  return org.tasks.filter((t) => t.uid !== task.uid && !t.done && t.column !== 'feito' && boards.has(t.board) && org.inScope(t));
}

// Frases da prévia: o que vai e o que acontece com o cartão de origem.
export function previewLines(s, task, target) {
  const goes = [
    s.subtasks ? plural(s.subtasks, 'subtarefa', 'subtarefas') : null,
    s.comments ? plural(s.comments, 'linha de descrição ou observação (vira comentário)', 'linhas de descrição e observações (viram comentários)') : null,
    s.links ? plural(s.links, 'vínculo', 'vínculos') : null,
    s.logs ? plural(s.logs, 'registro 💬', 'registros 💬') : null,
  ].filter(Boolean);
  return [
    `"${taskName(task)}" vira uma subtarefa de "${taskName(target)}" (${target.boardName || 'Geral'} · ${colTitle(target.column)}).`,
    goes.length ? `Vão junto: ${goes.join(', ')}.` : 'Ele não tem descrição, vínculos, subtarefas nem registros: vai só o título.',
    s.repeated ? `${plural(s.repeated, 'vínculo já estava', 'vínculos já estavam')} no destino e não repete.` : null,
    `O cartão de origem sai de ${task.boardName || 'Geral'}. A linha original (prazo, sinais e categorias) fica guardada num comentário da nova subtarefa.`,
  ].filter(Boolean);
}

// Resolve { plan (org.planIntegration), target } confirmado, ou null.
export function pickIntegration(api, host, org, task) {
  return new Promise((resolve) => {
    const layer = h('div', { class: 'lk-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Integrar a outro cartão' });
    const box = h('div', { class: 'lk-box' });
    layer.append(box);
    let query = '';
    let step = 1;
    let closed = false;
    const done = (value) => {
      closed = true;
      layer.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value || null);
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (step === 2) drawList(); else done(null);
    };
    document.addEventListener('keydown', onKey, true);
    layer.addEventListener('mousedown', (e) => { if (e.target === layer) done(null); });

    const head = (eyebrow, title, back) => h('header', { class: 'lk-head' },
      back ? h('button', { class: 'icon-btn lk-back', type: 'button', title: 'Voltar à lista', 'aria-label': 'Voltar à lista', text: '‹', onClick: back }) : null,
      h('div', { class: 'lk-head-text' }, h('span', { class: 'tk-eyebrow', text: eyebrow }), h('strong', { class: 'lk-title', text: title })),
      h('button', { class: 'icon-btn', type: 'button', title: 'Fechar', 'aria-label': 'Fechar', text: '×', onClick: () => done(null) }));

    function drawList() {
      step = 1;
      const all = integrationTargets(org, task);
      const list = h('div', { class: 'lk-list', role: 'listbox' });
      const fill = () => {
        const q = fold(query);
        const items = all.filter((t) => !q || fold(`${taskName(t)} ${t.boardName || 'Geral'}`).includes(q));
        list.replaceChildren(...(items.length ? items.map((t) => h('button', {
          class: 'lk-item tk-int-item', type: 'button', role: 'option', title: t.ref.raw, onClick: () => drawPreview(t),
        }, h('span', { class: 'lk-item-name', text: taskName(t) }),
        h('span', { class: 'small muted', text: [t.boardName || 'Geral', colTitle(t.column), t.due ? `📅 ${t.due.split('-').reverse().slice(0, 2).join('/')}` : null,
          t.subtasks.length ? `☑ ${t.subtasks.length}` : null, t.notes.length ? String(t.notes[0]).trim().slice(0, 50) : null].filter(Boolean).join(' · ') })))
          : [h('p', { class: 'small muted lk-empty', text: q ? 'Nenhum cartão com esse nome.' : 'Não há outro cartão aberto nos quadros desta conta.' })]));
      };
      const search = h('input', {
        class: 'input lk-search', type: 'search', placeholder: 'Buscar cartão ou quadro…', value: query, 'aria-label': 'Buscar cartão',
        onInput: (e) => { query = e.target.value; fill(); },
      });
      box.replaceChildren(head('Integrar · escolha o cartão de destino', taskName(task)), search, list);
      fill();
      search.focus();
    }

    async function drawPreview(target) {
      step = 2;
      let plan;
      try {
        plan = await org.planIntegration(task, target);
      } catch (err) {
        api.ui.toast(err.message, { type: 'error' });
        if (!closed) drawList();
        return;
      }
      if (closed || step !== 2) return;
      const go = h('button', { class: 'btn btn-primary', type: 'button', text: 'Integrar', onClick: () => done({ plan, target }) });
      box.replaceChildren(head('Integrar · confira antes', taskName(target), drawList),
        h('div', { class: 'tk-int-preview' }, previewLines(plan.summary, task, target).map((p) => h('p', { class: 'small', text: p }))),
        h('footer', { class: 'tk-int-foot' }, h('button', { class: 'btn btn-ghost', type: 'button', text: 'Voltar', onClick: drawList }), go));
      go.focus();
    }

    host.append(layer);
    drawList();
  });
}
