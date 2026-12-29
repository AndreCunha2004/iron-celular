// 0.7 R2: vínculos do cartão com notas do cofre (linha 🔗). Só LÊ o cofre (lista e lê notas pelo vault.js).
//   - pickLink(api, host, { existing }): seletor em 2 níveis dentro do painel → "Nota" ou "Nota#Seção" (ou null).
//   - openLink(api, link): compromisso e ideia abrem na aba do IRON; o resto abre no Obsidian (acha o caminho pelo
//     nome), na seção escolhida quando houver.
import { h } from './dom.js';
import { noteHeadings, headingRef, splitLink, fold } from './tarefas-formato.js';
import { organizer, AGENDA_DIR } from './organizador.js';
import { IDEAS_DIR, parseIdea } from './ideias.js';
import { ideaVisible } from './conta.js';

export const LINK_GROUPS = [
  { id: 'projetos', label: 'Projetos', dirs: ['wiki/projects'] },
  { id: 'areas', label: 'Áreas e metas', dirs: ['wiki/areas'] },
  { id: 'pessoas', label: 'Pessoas', dirs: ['wiki/resources/people'] },
  { id: 'recursos', label: 'Recursos', dirs: ['wiki/resources/concepts', 'wiki/resources/moc'] },
  { id: 'compromissos', label: 'Compromissos', dirs: [AGENDA_DIR] }, // M69: abrem na aba Agenda
  { id: 'ideias', label: 'Ideias', dirs: [IDEAS_DIR] }, // M69: abrem na aba Ideias
];

const baseName = (p) => p.split('/').pop().replace(/\.md$/i, '');

// Índice das notas (nome → caminho). Montado na 1ª vez que precisa; o watcher do cofre invalida (sem polling).
let index = null; // Promise<{ byGroup: Map, byName: Map }>
let watching = false;

async function listDeep(api, dir, out, depth = 0) {
  let entries = [];
  try { entries = await api.vault.list(dir); } catch { return out; }
  for (const e of entries) {
    if (e.type === 'dir' && depth < 4) await listDeep(api, e.path, out, depth + 1);
    else if (e.type === 'file' && /\.md$/i.test(e.path) && baseName(e.path) !== 'CLAUDE') out.push(e.path);
  }
  return out;
}

function buildIndex(api) {
  if (!watching) {
    watching = true;
    api.vault.onChange((paths) => { if (paths.some((p) => p === 'wiki' || p.startsWith('wiki/'))) index = null; });
  }
  if (!index) {
    index = (async () => {
      const byGroup = new Map();
      for (const g of LINK_GROUPS) {
        const files = [];
        for (const d of g.dirs) await listDeep(api, d, files);
        byGroup.set(g.id, files.map((p) => ({ path: p, name: baseName(p), folder: p.split('/').slice(0, -1).join('/') }))
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')));
      }
      const byName = new Map();
      for (const p of await listDeep(api, 'wiki', [])) if (!byName.has(fold(baseName(p)))) byName.set(fold(baseName(p)), p);
      return { byGroup, byName };
    })();
  }
  return index;
}

// [[Nota]] → caminho no cofre (ou null). Aceita "pasta/Nota".
export async function resolveLink(api, link) {
  const { note } = splitLink(link);
  if (!note) return null;
  const idx = await buildIndex(api);
  if (note.includes('/')) {
    const want = fold(note.replace(/\.md$/i, ''));
    for (const p of idx.byName.values()) if (fold(p.replace(/\.md$/i, '')).endsWith(want)) return p;
  }
  return idx.byName.get(fold(note.split('/').pop())) || null;
}

// M69: compromisso ou ideia da conta ativa abre na aba do IRON. Devolve 'agenda' | 'ideias' | null (= Obsidian).
async function internalTab(api, rel) {
  if (!api.ui.openTab || !rel) return null;
  const inAgenda = rel.startsWith(`${AGENDA_DIR}/`);
  if (!inAgenda && !rel.startsWith(`${IDEAS_DIR}/`)) return null;
  try {
    const org = organizer(api);
    await org.ready();
    if (inAgenda) {
      const ev = org.events.find((e) => e.path === rel);
      return ev && org.inScope(ev) ? 'agenda' : null;
    }
    const idea = parseIdea(rel, (await api.vault.read(rel)).text);
    return idea && ideaVisible(org.scope, idea, org.pdca) ? 'ideias' : null;
  } catch { return null; }
}

export async function openLink(api, link) {
  try {
    const rel = await resolveLink(api, link);
    const tab = await internalTab(api, rel);
    if (tab) {
      organizer(api).requestItem(rel);
      await api.ui.openTab(tab);
      return;
    }
    // Sem caminho conhecido, manda o nome: o Obsidian procura a nota pelo nome.
    // M69: com o caminho e uma seção vai "caminho.md#Seção" (o main confere se ela existe; senão abre a nota inteira).
    const { note, section } = splitLink(link);
    await api.vault.openInObsidian(rel ? (section ? `${rel}#${section}` : rel) : note);
  } catch (err) {
    api.ui.toast(`Não consegui abrir no Obsidian: ${err.message}`, { type: 'error' });
  }
}

// Rótulo curto de um vínculo: "Nota › Seção".
export function linkLabel(link) {
  const { note, section } = splitLink(link);
  return section ? `${note} › ${section}` : note;
}

// Seletor em 2 níveis, desenhado dentro de `host` (nunca janela do sistema). Resolve o link escolhido ou null.
export function pickLink(api, host, { existing = [] } = {}) {
  const have = new Set(existing.map((l) => fold(l)));
  return new Promise((resolve) => {
    let group = LINK_GROUPS[0].id;
    let query = '';
    let note = null; // { path, name } escolhida no 1º nível
    const layer = h('div', { class: 'lk-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Vincular a uma nota' });
    const box = h('div', { class: 'lk-box' });
    layer.append(box);
    const done = (value) => {
      layer.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value || null);
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (note) { note = null; draw(); } else done(null);
    };
    document.addEventListener('keydown', onKey, true);
    layer.addEventListener('mousedown', (e) => { if (e.target === layer) done(null); });

    const head = (title, back) => h('header', { class: 'lk-head' },
      back ? h('button', { class: 'icon-btn lk-back', type: 'button', title: 'Voltar às notas', 'aria-label': 'Voltar às notas', text: '‹', onClick: back }) : null,
      h('div', { class: 'lk-head-text' },
        h('span', { class: 'tk-eyebrow', text: back ? 'Vincular · escolha a parte' : 'Vincular · escolha a nota' }),
        h('strong', { class: 'lk-title', text: title })),
      h('button', { class: 'icon-btn', type: 'button', title: 'Fechar', 'aria-label': 'Fechar', text: '×', onClick: () => done(null) }));

    async function drawNotes() {
      const search = h('input', {
        class: 'input lk-search', type: 'search', placeholder: 'Buscar pelo nome…', value: query, 'aria-label': 'Buscar nota',
        onInput: (e) => { query = e.target.value; fill(); },
        onKeydown: (e) => { if (e.key === 'Enter') { const first = list.querySelector('.lk-item:not([disabled])'); if (first) first.click(); } },
      });
      const tabs = h('div', { class: 'seg lk-tabs', role: 'tablist' }, LINK_GROUPS.map((g) => h('button', {
        class: `seg-btn${g.id === group ? ' is-on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(g.id === group), text: g.label,
        onClick: () => { group = g.id; drawNotes(); },
      })));
      const list = h('div', { class: 'lk-list', role: 'listbox' }, h('p', { class: 'small muted', text: 'Lendo as notas…' }));
      box.replaceChildren(head('Notas, compromissos e ideias'), tabs, search, list);
      search.focus();
      const idx = await buildIndex(api);
      function fill() {
        const q = fold(query);
        const items = (idx.byGroup.get(group) || []).filter((n) => !q || fold(n.name).includes(q));
        list.replaceChildren(...(items.length ? items.map((n) => h('button', {
          class: 'lk-item', type: 'button', role: 'option', title: n.path,
          onClick: () => { note = n; draw(); },
        }, h('span', { class: 'lk-item-name', text: n.name }),
        have.has(fold(n.name)) ? h('span', { class: 'tk-chip', text: 'vinculada' }) : null,
        n.folder.split('/').length > 3 ? h('span', { class: 'small muted', text: n.folder.split('/').pop() }) : null))
          : [h('p', { class: 'small muted lk-empty', text: q ? 'Nenhuma nota com esse nome nesta aba.' : 'Nenhuma nota nesta pasta.' })]));
      }
      fill();
    }

    async function drawSections() {
      const list = h('div', { class: 'lk-list', role: 'listbox' }, h('p', { class: 'small muted', text: 'Lendo a nota…' }));
      box.replaceChildren(head(note.name, () => { note = null; draw(); }),
        h('p', { class: 'small muted lk-hint', text: 'De qual parte da nota a tarefa faz parte?' }), list);
      let heads = [];
      try { heads = noteHeadings((await api.vault.read(note.path)).text); } catch (err) { api.ui.toast(err.message, { type: 'error' }); }
      const pick = (link) => done(link);
      list.replaceChildren(...[ // replaceChildren(null) viraria o texto "null"
        h('button', { class: 'lk-item lk-whole', type: 'button', role: 'option', onClick: () => pick(note.name) },
          h('span', { class: 'lk-item-name', text: 'A nota inteira' }),
          have.has(fold(note.name)) ? h('span', { class: 'tk-chip', text: 'vinculada' }) : null),
        ...heads.map((x) => {
          const link = `${note.name}#${headingRef(x.text)}`;
          return h('button', { class: `lk-item lk-h${x.level}`, type: 'button', role: 'option', onClick: () => pick(link) },
            h('span', { class: 'lk-item-name', text: headingRef(x.text) }),
            have.has(fold(link)) ? h('span', { class: 'tk-chip', text: 'vinculada' }) : null);
        }),
        heads.length ? null : h('p', { class: 'small muted lk-empty', text: 'Esta nota não tem títulos ## ou ###.' })].filter(Boolean));
      const first = list.querySelector('.lk-item');
      if (first) first.focus();
    }

    const draw = () => (note ? drawSections() : drawNotes());
    host.append(layer);
    draw();
  });
}
