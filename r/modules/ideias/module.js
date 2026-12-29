// Aba Ideias: ideias de projeto (uma nota por ideia em Ideias/), com status, alterações futuras e anotações.
// M43 (0.13): projetos (áreas de atuação) para separar as ideias: criar, renomear e excluir (excluir não apaga ideia).
import { h, icon } from '../../lib/dom.js';
import { podeSalvar, teclaSalvar } from '../../lib/rodape-editor.js';
import { CATEGORIES, categoryLabel, organizer } from '../../lib/organizador.js';
import { ideaVisible } from '../../lib/conta.js'; // M76
import {
  IDEAS_DIR, STATUSES, statusInfo, loadIdeas, ideaNote, updateIdeaText, ideaPath, parseIdea, mesclarIdeia,
  PROJECTS_FILE, parseProjects, setProjectsText, setIdeaProjectText, projectName,
} from '../../lib/ideias.js';
import { concluir, deslizar } from '../../lib/fluido.js'; // 0.29
import { perguntarConflito } from '../../lib/mesclar.js'; // M103

const ALL_P = '__todos';
const NONE_P = '__sem';

const FILTERS = [
  { id: 'ativas', label: 'Ativas', match: (i) => ['ideia', 'desenvolvendo', 'pausada'].includes(i.status) },
  ...STATUSES.map((s) => ({ id: s.id, label: s.label, match: (i) => i.status === s.id })),
  { id: 'todas', label: 'Todas', match: () => true },
];
const PREVIEW_CHANGES = 3;

let ctx = null;

const todayIso = () => ctx.api.dates.toISO(ctx.api.dates.today());

async function run(action, okMsg) {
  try {
    await action();
    if (okMsg) ctx.api.ui.toast(okMsg, { type: 'ok' });
    return true;
  } catch (err) {
    ctx.api.ui.toast(err.message, { type: 'error' });
    reload();
    return false;
  }
}

async function open(rel) {
  try { await ctx.api.vault.openInObsidian(rel); } catch (err) { ctx.api.ui.toast(`Não consegui abrir no Obsidian: ${err.message}`, { type: 'error' }); }
}

function statusChip(status) {
  const s = statusInfo(status);
  const el = h('span', { class: `chip id-status is-${s.id}`, text: s.label });
  el.style.setProperty('--chip-color', s.color);
  return el;
}

// Lista ------------------------------------------------------------------------------------------
// Relê a nota na hora de gravar: marca a alteração pelo texto, sem desfazer o que mudou por fora.
async function toggleChange(idea, index, el) {
  const target = idea.changes[index];
  await concluir(el, () => run(() => ctx.api.vault.patch(idea.path, (text) => {
    const cur = parseIdea(idea.path, text);
    if (!cur) return text;
    const i = cur.changes.findIndex((c) => c.text === target.text && c.done === target.done);
    if (i < 0) return text;
    const changes = cur.changes.map((c, j) => (j === i ? { ...c, done: !c.done } : c));
    return updateIdeaText(text, { ...cur, changes });
  })));
}

function card(idea) {
  const { formatRelative } = ctx.api.dates;
  const total = idea.changes.length;
  const done = idea.changes.filter((c) => c.done).length;
  const pending = idea.changes.map((c, i) => ({ ...c, i })).filter((c) => !c.done);
  const openIt = () => openEditor(idea);
  return h('article', {
    class: `id-card card is-${idea.status}`, tabindex: '0', 'aria-label': idea.titulo, 'data-key': idea.path,
    onClick: openIt, onKeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openIt(); },
  },
  h('header', { class: 'id-card-head' },
    h('h3', { class: 'id-card-title', text: idea.titulo }),
    statusChip(idea.status)),
  idea.descricao ? h('p', { class: 'id-card-desc', text: idea.descricao }) : null,
  total ? h('div', { class: 'id-progress', title: `${done} de ${total} alterações feitas` },
    h('div', { class: 'id-bar' }, h('span', { style: `width:${Math.round((done / total) * 100)}%` })),
    h('span', { class: 'small muted', text: `${done}/${total} alterações` })) : null,
  pending.length ? h('ul', { class: 'id-next' }, pending.slice(0, PREVIEW_CHANGES).map((c) => h('li', {},
    h('label', { class: 'id-check', onClick: (e) => e.stopPropagation() },
      h('input', { type: 'checkbox', onChange: (e) => toggleChange(idea, c.i, e.currentTarget.closest('li')) }),
      h('span', { text: c.text })))),
  pending.length > PREVIEW_CHANGES ? h('li', { class: 'small muted', text: `+ ${pending.length - PREVIEW_CHANGES} ${pending.length - PREVIEW_CHANGES === 1 ? 'alteração' : 'alterações'}` }) : null) : null,
  h('footer', { class: 'id-card-foot small muted' },
    idea.categoria ? h('span', { text: categoryLabel(idea.categoria) }) : null,
    h('span', { text: `mexida ${formatRelative(idea.mtime)}` })));
}

// Projetos -----------------------------------------------------------------------------------------
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// Lista do arquivo (na ordem dele) + projetos que só aparecem nas ideias (ex.: escritos no Obsidian).
// M76: só os projetos com ideias da conta ativa (mais o escolhido, para não sumir de baixo do mouse).
function allProjects() {
  const mine = ctx.ideas.filter(ideaShown);
  const has = (p) => mine.some((i) => sameProject(i.projeto, p)) || sameProject(p, ctx.project);
  const out = ctx.org.scope === 'pessoal' ? ctx.projectList.filter((p) => has(p) || !ctx.ideas.some((i) => sameProject(i.projeto, p))) : ctx.projectList.filter(has);
  for (const i of mine) if (i.projeto && !out.some((p) => fold(p) === fold(i.projeto))) out.push(i.projeto);
  return out;
}
const ideaShown = (i) => ideaVisible(ctx.org.scope, i, ctx.org.pdca);
const sameProject = (a, b) => !!a && !!b && fold(a) === fold(b);
function inSelectedProject(i) {
  if (ctx.project === ALL_P) return true;
  if (ctx.project === NONE_P) return !i.projeto;
  return sameProject(i.projeto, ctx.project);
}
const selectedProjectName = () => (ctx.project === ALL_P || ctx.project === NONE_P ? null : ctx.project);
const accountNow = () => document.body.dataset.account || 'pessoal';
async function saveProject(p) { // M76: projeto escolhido por conta
  try {
    const cur = (await ctx.api.config.get('ideiasProjetoPorConta')) || {};
    await ctx.api.config.set('ideiasProjetoPorConta', { pessoal: '__todos', timenow: '__todos', pmodev: '__todos', ...cur, [accountNow()]: p });
  } catch { /* preferência */ }
}
function setProject(p) {
  ctx.project = p;
  saveProject(p);
  renderList();
}

function projectBar() {
  const names = allProjects();
  const n = (pred) => ctx.ideas.filter(pred).length;
  const items = [
    [ALL_P, 'Todos', ctx.ideas.length],
    ...names.map((p) => [p, p, n((i) => sameProject(i.projeto, p))]),
    [NONE_P, 'Sem projeto', n((i) => !i.projeto)],
  ];
  const sel = selectedProjectName();
  return h('div', { class: 'id-projects' },
    h('div', { class: 'seg id-proj-seg', role: 'radiogroup', 'aria-label': 'Projeto' },
      items.map(([id, label, count]) => h('button', {
        class: `seg-btn${ctx.project === id ? ' is-on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(ctx.project === id),
        onClick: () => { if (ctx.project !== id) setProject(id); },
      }, h('span', { text: label }), h('span', { class: 'id-filter-n', text: String(count) })))),
    sel ? h('button', { class: 'btn btn-ghost', type: 'button', text: '✎ Renomear', title: `Renomear o projeto "${sel}"`, onClick: () => renameProject(sel) }) : null,
    sel ? h('button', { class: 'btn btn-ghost btn-danger', type: 'button', text: 'Excluir', title: `Excluir o projeto "${sel}" (as ideias ficam, sem projeto)`, onClick: () => deleteProject(sel) }) : null,
    h('button', { class: 'btn btn-ghost', type: 'button', text: '+ Projeto', title: 'Criar um projeto (área de atuação) para separar as ideias', onClick: newProject }));
}

// Em "Todos": ideias agrupadas por projeto (na ordem da lista), "Sem projeto" no fim.
function groupedList(shown) {
  const groups = [...allProjects().map((p) => [p, shown.filter((i) => sameProject(i.projeto, p))]), ['Sem projeto', shown.filter((i) => !i.projeto)]]
    .filter(([, list]) => list.length);
  return h('div', { class: 'id-groups' }, groups.map(([name, list]) => h('section', { class: 'id-group' },
    h('h2', { class: 'id-group-title' }, h('span', { text: name }), h('span', { class: 'id-filter-n', text: String(list.length) })),
    h('div', { class: 'id-list' }, list.map(card)))));
}

// M47: antes de mudar várias notas (renomear/excluir projeto com ideias), zip delas em <cofre>-backups. Se o backup
// falhar, lança erro e a mudança não acontece. Devolve o texto para o aviso ("Backup em …").
const BACKUP_INFO = { title: 'O que muda', body: ['Só a linha "projeto:" de cada nota muda; o resto fica intacto.', 'Antes, o IRON guarda um zip dessas notas em BRAIN-backups. Se o backup falhar, nada muda.'] };
async function backupFirst(ideas, motivo) {
  if (!ideas.length) return '';
  const r = await ctx.api.vault.backup([PROJECTS_FILE, ...ideas.map((i) => i.path)], motivo);
  return r && r.file ? `Backup em ${r.file.split(/[\\/]/).slice(-2).join('\\')}.` : '';
}

const writeProjects = (names) => ctx.api.vault.patch(PROJECTS_FILE, (text) => setProjectsText(text, names, todayIso()), { createIfMissing: '' });

async function askName(title, value = '') {
  const r = await ctx.api.ui.choose({
    title, input: { placeholder: 'Ex.: IRON, BPMS, Faculdade', label: 'Nome do projeto', value },
    options: [{ id: 'back', label: 'Voltar', cancel: true }, { id: 'ok', label: 'Salvar', primary: true }],
  });
  if (!r) return null;
  const name = projectName(r.value);
  if (!name) { ctx.api.ui.toast('Escreva o nome do projeto.', { type: 'error' }); return null; }
  if (name.startsWith('__')) { ctx.api.ui.toast('O nome do projeto não pode começar com __.', { type: 'error' }); return null; }
  return name;
}

async function newProject() {
  const name = await askName('Novo projeto');
  if (!name || !ctx) return;
  if (allProjects().some((p) => fold(p) === fold(name))) { ctx.api.ui.toast(`O projeto "${name}" já existe.`, { type: 'error' }); return; }
  if (await run(() => writeProjects([...ctx.projectList, name]), `Projeto "${name}" criado.`)) { ctx.project = name; await reload(); setProject(name); }
}

async function renameProject(old) {
  const name = await askName(`Renomear "${old}"`, old);
  if (!name || !ctx || name === old) return;
  if (allProjects().some((p) => fold(p) === fold(name) && !sameProject(p, old))) { ctx.api.ui.toast(`O projeto "${name}" já existe.`, { type: 'error' }); return; }
  const ideas = ctx.ideas.filter((i) => sameProject(i.projeto, old));
  if (ideas.length) {
    const yes = await ctx.api.ui.confirm({ title: `Renomear para "${name}"?`, message: `${ideas.length} ${ideas.length === 1 ? 'ideia muda' : 'ideias mudam'} de projeto.`, confirmLabel: 'Renomear', info: BACKUP_INFO });
    if (!yes || !ctx) return;
  }
  const list = ctx.projectList.some((p) => sameProject(p, old)) ? ctx.projectList.map((p) => (sameProject(p, old) ? name : p)) : [...ctx.projectList, name];
  let bk = '';
  const ok = await run(async () => {
    bk = await backupFirst(ideas, `ideias renomear ${old}`);
    await writeProjects(list);
    for (const i of ideas) await ctx.api.vault.patch(i.path, (text) => setIdeaProjectText(text, name));
  });
  if (ok && bk) ctx.api.ui.toast(bk, { type: 'ok', title: `Projeto renomeado para "${name}".` }); // M47: aviso de 20 s com o caminho do backup
  else if (ok) ctx.api.ui.toast(`Projeto renomeado para "${name}".`, { type: 'ok' });
  if (ok && ctx) { ctx.project = name; await reload(); setProject(name); }
}

async function deleteProject(name) {
  const ideas = ctx.ideas.filter((i) => sameProject(i.projeto, name));
  const yes = await ctx.api.ui.confirm({
    title: `Excluir o projeto "${name}"?`,
    message: ideas.length ? `${ideas.length === 1 ? 'A ideia dele continua' : `As ${ideas.length} ideias dele continuam`}, só que sem projeto. Nenhuma nota é apagada.` : 'O projeto não tem ideias. Só sai da lista.',
    confirmLabel: 'Excluir projeto', danger: true, info: ideas.length ? BACKUP_INFO : null,
  });
  if (!yes || !ctx) return;
  let bk = '';
  const ok = await run(async () => {
    bk = await backupFirst(ideas, `ideias excluir ${name}`);
    await writeProjects(ctx.projectList.filter((p) => !sameProject(p, name)));
    for (const i of ideas) await ctx.api.vault.patch(i.path, (text) => setIdeaProjectText(text, null));
  });
  if (ok && bk) ctx.api.ui.toast(bk, { type: 'ok', title: `Projeto "${name}" excluído.` });
  else if (ok) ctx.api.ui.toast(`Projeto "${name}" excluído.`, { type: 'ok' });
  if (ok && ctx) { await reload(); setProject(ALL_P); }
}

function renderList() {
  const inProject = ctx.ideas.filter((i) => ideaShown(i) && inSelectedProject(i)); // M76: só as ideias da conta
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, inProject.filter(f.match).length]));
  const filter = FILTERS.find((f) => f.id === ctx.filter) || FILTERS[0];
  const shown = inProject.filter(filter.match);

  const quick = h('input', { class: 'input', type: 'text', placeholder: 'Nova ideia… (Enter cria)', 'aria-label': 'Título da nova ideia' });
  quick.placeholder = ctx.project !== ALL_P && ctx.project !== NONE_P ? `Nova ideia em ${ctx.project}… (Enter cria)` : 'Nova ideia… (Enter cria)';
  quick.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && quick.value.trim()) { e.preventDefault(); createQuick(quick.value.trim()); }
  });

  ctx.el.replaceChildren(
    h('header', { class: 'id-head' },
      h('h1', { class: 'display', text: 'Ideias' }),
      h('div', { class: 'id-count' }, h('span', { class: 'num', text: String(ctx.ideas.length) }),
        h('span', { class: 'small muted', text: ctx.ideas.length === 1 ? 'ideia' : 'ideias' }))),
    projectBar(),
    h('div', { class: 'id-add' }, quick,
      h('button', { class: 'btn', type: 'button', text: 'Com detalhes', onClick: () => openEditor(null, quick.value.trim()) })),
    h('div', { class: 'id-filters', role: 'tablist', 'aria-label': 'Filtrar por status' }, FILTERS.map((f) => h('button', {
      class: `id-filter${f.id === filter.id ? ' is-on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(f.id === filter.id),
      onClick: () => { ctx.filter = f.id; renderList(); },
    }, f.label, h('span', { class: 'id-filter-n', text: String(counts[f.id]) })))),
    shown.length
      ? (ctx.project === ALL_P ? groupedList(shown) : h('div', { class: 'id-list' }, shown.map(card)))
      : h('div', { class: 'empty' },
        h('strong', { text: ctx.ideas.length ? 'Nenhuma ideia aqui' : 'Nenhuma ideia ainda' }),
        h('span', { text: ctx.ideas.length ? 'Troque o filtro para ver as outras.' : 'Escreva a primeira no campo acima. Cada ideia vira uma nota em Ideias/.' })),
  );
}

async function createQuick(titulo) {
  const idea = { titulo, status: 'ideia', categoria: null, projeto: selectedProjectName(), criada: todayIso(), link: null, descricao: '', changes: [], anotacoes: '' };
  await run(() => ctx.api.vault.write(ideaPath(titulo), ideaNote(idea), { create: true }), 'Ideia criada.');
}

// Editor -----------------------------------------------------------------------------------------
function field(label, control) {
  return h('label', { class: 'field' }, h('span', { text: label }), control);
}
function select(options, value) {
  return h('select', { class: 'input' }, options.map(([v, label]) => h('option', { value: v, selected: v === value ? true : null, text: label })));
}

function openEditor(idea, draftTitle = '') {
  ctx.view = 'edit';
  ctx.editing = idea;
  ctx.draftTitle = draftTitle;
  render();
}
function closeEditor() {
  ctx.view = 'list';
  ctx.editing = null;
  render();
}

function renderEditor() {
  const idea = ctx.editing;
  const title = h('input', { class: 'input', type: 'text', value: idea ? idea.titulo : ctx.draftTitle, placeholder: 'Nome do projeto' });
  const status = select(STATUSES.map((s) => [s.id, s.label]), idea ? idea.status : 'ideia');
  const cat = select([['', 'Sem categoria'], ...CATEGORIES.map((c) => [c.id, c.label])], idea && idea.categoria ? idea.categoria : '');
  const link = h('input', { class: 'input', type: 'text', value: idea && idea.link ? idea.link : '', placeholder: 'Pasta, repositório ou site' });
  const projVal = idea ? (idea.projeto || '') : (selectedProjectName() || '');
  const proj = select([['', 'Sem projeto'], ...allProjects().map((p) => [p, p])], projVal);
  const desc = h('textarea', { class: 'input', rows: '4', placeholder: 'O que é, para quem, por que vale a pena' });
  desc.value = idea ? idea.descricao : '';

  const changes = idea ? idea.changes.map((c, i) => ({ ...c, de: i })) : []; // de: de que linha da nota veio (mesclarIdeia)
  const list = h('div', { class: 'id-changes' });
  const draw = () => list.replaceChildren(...changes.map((c, i) => h('div', { class: 'id-change' },
    h('input', { type: 'checkbox', checked: c.done ? true : null, 'aria-label': 'Feita', onChange: (e) => { c.done = e.target.checked; } }),
    h('input', {
      class: 'input', type: 'text', value: c.text, placeholder: 'Alteração ou próximo passo',
      onInput: (e) => { c.text = e.target.value; },
      onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addChange(i + 1); } },
    }),
    h('button', { class: 'icon-btn', type: 'button', title: 'Tirar', 'aria-label': 'Tirar alteração', text: '×', onClick: () => { changes.splice(i, 1); draw(); refresh(); } }))));
  const addChange = (at = changes.length) => {
    changes.splice(at, 0, { done: false, text: '' });
    draw();
    refresh();
    list.children[at].querySelector('.input').focus();
  };
  draw();

  const notes = h('textarea', { class: 'input', rows: '4', placeholder: 'Links, referências, decisões, dúvidas' });
  notes.value = idea ? idea.anotacoes : '';

  const collect = () => ({
    titulo: title.value.trim(),
    status: status.value,
    categoria: cat.value || null,
    projeto: proj.value || null,
    criada: idea && idea.criada ? idea.criada : todayIso(),
    link: link.value.trim() || null,
    descricao: desc.value.trim(),
    changes: changes.filter((c) => c.text.trim()).map((c) => ({ done: c.done, text: c.text.trim(), de: c.de })),
    changesExtra: idea ? idea.changesExtra : [],
    anotacoes: notes.value.trim(),
  });

  const save = async () => {
    const data = collect();
    if (!data.titulo) { ctx.api.ui.toast('Escreva o nome da ideia.', { type: 'error' }); title.focus(); return; }
    // M103 (D6): a nota pode ter mudado com o editor aberto ("Planejar com o Claude", Obsidian).
    const aberto = JSON.parse(initial);
    const agora = idea && ctx.ideas.find((i) => i.path === idea.path);
    if (agora && !(await perguntarConflito(ctx.api.ui, mesclarIdeia(idea, aberto, data, agora).conflitos,
      { titulo: 'nome', status: 'status', categoria: 'categoria', projeto: 'projeto', link: 'link', descricao: 'descrição', anotacoes: 'anotações' }))) return;
    if (!ctx) return;
    const ok = await run(async () => {
      if (!idea) {
        await ctx.api.vault.write(ideaPath(data.titulo), ideaNote(data), { create: true });
        return;
      }
      let rel = idea.path;
      const want = ideaPath(data.titulo);
      // M53 (0.16): o nome novo é sem acento; se só os acentos mudaram, o arquivo antigo fica (não quebra links nem
      // esbarra numa ideia de mesmo nome sem acento).
      const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      if (fold(want) !== fold(rel)) rel = (await ctx.api.vault.rename(rel, want)).path;
      await ctx.api.vault.patch(rel, (text) => {
        const atual = parseIdea(rel, text);
        return updateIdeaText(text, atual ? mesclarIdeia(idea, aberto, data, atual).dados : data);
      });
    }, idea ? 'Ideia salva.' : 'Ideia criada.');
    if (ok) closeEditor();
  };

  const remove = async () => {
    const yes = await ctx.api.ui.confirm({
      title: 'Apagar esta ideia?', message: `A nota "${idea.titulo}" vai para a Lixeira do Windows.`, confirmLabel: 'Apagar', danger: true,
    });
    if (yes && await run(() => ctx.api.vault.trash(idea.path), 'Ideia apagada.')) closeEditor();
  };

  const askClaude = () => {
    ctx.api.claude.send(`Leia a nota ${idea.path} (minha ideia de projeto "${idea.titulo}") e me ajude a planejar os próximos passos. Se fizer sentido, proponha alterações para a seção "Próximas alterações".`);
  };

  // 0.13: Esc = Cancelar (sem fechar o painel). Com algo mudado, pergunta antes de descartar.
  // M48 (0.18.0): Ctrl+S salva; o "Salvar" do rodapé fixo só acende com mudança (ideia nova: com nome).
  const initial = JSON.stringify(collect());
  let saving = false;
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Salvar', title: 'Salvar (Ctrl+S)' });
  function refresh() {
    const ok = !saving && podeSalvar({ inicial: initial, atual: JSON.stringify(collect()), nova: !idea, titulo: title.value });
    saveBtn.disabled = !ok;
  }
  const trySave = async () => {
    refresh();
    if (saveBtn.disabled) return;
    saving = true; refresh();
    try { await save(); } finally { saving = false; if (ctx && ctx.view === 'edit') refresh(); }
  };
  const onEsc = async (e) => {
    if (teclaSalvar(e)) { e.preventDefault(); if (!document.querySelector('.confirm-layer:not([hidden])')) trySave(); return; }
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.confirm-layer:not([hidden])')) return;
    e.preventDefault();
    if (JSON.stringify(collect()) !== initial) {
      const yes = await ctx.api.ui.confirm({ title: 'Descartar as mudanças?', message: 'O que você mudou nesta ideia não foi salvo.', confirmLabel: 'Descartar', danger: true });
      if (!yes || !ctx || ctx.view !== 'edit') return;
    }
    closeEditor();
  };
  ctx.el.replaceChildren(h('form', { class: 'id-editor card', onSubmit: (e) => { e.preventDefault(); trySave(); }, onKeydown: onEsc, onInput: refresh, onChange: refresh },
    h('header', { class: 'id-editor-head' },
      h('h1', { class: 'display', text: idea ? 'Editar ideia' : 'Nova ideia' }),
      idea ? h('div', { class: 'id-editor-tools' },
        h('button', { class: 'btn btn-ghost', type: 'button', onClick: askClaude, text: 'Planejar com o Claude' }),
        h('button', { class: 'btn btn-ghost', type: 'button', onClick: () => open(idea.path) }, icon('open'), h('span', { text: 'Obsidian' }))) : null),
    field('Nome', title),
    h('div', { class: 'id-row' }, field('Status', status), field('Projeto', proj), field('Categoria', cat)),
    field('Link', link),
    field('Descrição', desc),
    h('div', { class: 'field' }, h('span', { text: 'Próximas alterações' }), list,
      h('button', { class: 'btn btn-ghost id-add-change', type: 'button', text: '+ Alteração', onClick: () => addChange() })),
    field('Anotações', notes),
    h('footer', { class: 'id-editor-foot' },
      idea ? h('button', { class: 'btn btn-danger', type: 'button', text: 'Apagar', onClick: remove }) : h('span'),
      h('div', { class: 'id-editor-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancelar', title: 'Cancelar (Esc)', onClick: closeEditor }),
        saveBtn))));
  refresh();
  title.focus();
}

function render() {
  if (!ctx) return;
  if (ctx.view === 'edit') renderEditor();
  else renderList();
}

async function reload() {
  if (!ctx) return;
  const seq = ++ctx.seq;
  const [ideas, projText] = await Promise.all([
    loadIdeas(ctx.api.vault),
    ctx.api.vault.read(PROJECTS_FILE).then((r) => r.text).catch(() => null),
  ]);
  if (!ctx || seq !== ctx.seq) return;
  ctx.ideas = ideas;
  ctx.projectList = projText ? parseProjects(projText) : [];
  if (![ALL_P, NONE_P].includes(ctx.project) && !allProjects().includes(ctx.project)) ctx.project = ALL_P;
  if (ctx.view === 'list') renderList();
}

// M69: ideia pedida por um vínculo de cartão: abre o editor dela.
function takeItem() {
  if (!ctx || !ctx.loaded) return;
  const path = ctx.org.takeItemRequest(IDEAS_DIR);
  const idea = path && ctx.ideas.find((i) => i.path === path);
  if (!idea) return;
  if (ctx.view === 'edit') { ctx.api.ui.toast('Termine a edição aberta para ver a ideia.'); return; }
  openEditor(idea);
}

export default {
  id: 'ideias',
  title: 'Ideias',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/></svg>',

  async mount(el, api) {
    ctx = { api, el, ideas: [], projectList: [], project: ALL_P, filter: 'ativas', view: 'list', editing: null, draftTitle: '', seq: 0, timer: null };
    ctx.org = organizer(api);
    const restore = async () => {
      const por = await api.config.get('ideiasProjetoPorConta').catch(() => null);
      const saved = por && por[accountNow()];
      if (ctx) ctx.project = typeof saved === 'string' && saved ? saved : ALL_P;
    };
    await restore();
    const onAccount = () => { restore().then(() => { if (ctx && ctx.view === 'list') renderList(); }); };
    window.addEventListener('iron:account', onAccount);
    ctx.offAccount = () => window.removeEventListener('iron:account', onAccount);
    el.replaceChildren(h('p', { class: 'muted', text: 'Lendo as ideias…' }));
    el.addEventListener('module:show', takeItem);
    const offAccount = ctx.offAccount;
    const offDesliza = deslizar(el); // 0.29
    ctx.offAccount = () => { offAccount(); offDesliza(); el.removeEventListener('module:show', takeItem); };
    await reload();
    if (ctx) { ctx.loaded = true; takeItem(); }
  },

  onVaultChange(paths) {
    if (!ctx || !paths.some((p) => p === IDEAS_DIR || p.startsWith(`${IDEAS_DIR}/`))) return;
    clearTimeout(ctx.timer);
    ctx.timer = setTimeout(reload, 200);
  },

  unmount() {
    if (!ctx) return;
    clearTimeout(ctx.timer);
    if (ctx.offAccount) ctx.offAccount();
    ctx = null;
  },
};
