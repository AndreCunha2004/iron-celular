// M103 (D6) · Salvar com o editor aberto sem apagar o que mudou no arquivo enquanto isso. Funções PURAS, usadas pelos editores de
// ideia, cartão e evento. Quatro versões: abriu = o item lido ao abrir; inicial = o formulário ao abrir; form = o formulário ao
// salvar; atual = o item lido do arquivo agora. Se o arquivo não mudou, o resultado é o formulário, como sempre foi.

const v = (x) => JSON.stringify(x ?? null);

// grupos: chave, ou lista de chaves que andam juntas (ex.: início e fim). Campo que só mudou no arquivo fica com o do arquivo; o que
// mudou no formulário fica com o do formulário. conflitos = 1ª chave de cada grupo que mudou nos dois lados para valores diferentes.
export function mesclarCampos({ abriu, inicial, form, atual }, grupos) {
  const dados = { ...form };
  const conflitos = [];
  for (const g of grupos) {
    const ks = [].concat(g);
    if (!ks.every((k) => k in form)) continue;
    const difere = (a, b) => ks.some((k) => v(a[k]) !== v(b[k]));
    if (!difere(atual, abriu)) continue;
    if (!difere(form, inicial)) for (const k of ks) dados[k] = atual[k];
    else if (difere(form, atual)) conflitos.push(ks[0]);
  }
  return { dados, conflitos };
}

// Listas (próximas alterações, subtarefas). A ordem é a do arquivo; linha nova do formulário entra depois da anterior dela.
//   chaves: como reconhecer o mesmo item em abriu e atual, da mais exata para a mais frouxa
//   origem(f): índice em abriu da linha do formulário (-1 = nova) · mexeu(f, o): o André mudou a linha?
//   juntar(f, o, c): nos dois lados · soForm(f, o|null): só no formulário · soAtual(c, f): novo no arquivo (f = a mesma linha,
//   se também foi escrita no formulário) · texto(x): para não repetir
export function mesclarLista({ abriu, form, atual, chaves, origem, mexeu, juntar, soForm, soAtual, texto }) {
  const baseDe = new Map(); // índice em atual → índice em abriu
  const achados = new Set();
  for (const chave of chaves) {
    abriu.forEach((o, i) => {
      if (achados.has(i)) return;
      const j = atual.findIndex((c, k) => !baseDe.has(k) && chave(c) === chave(o));
      if (j >= 0) { baseDe.set(j, i); achados.add(i); }
    });
  }
  const linhaDe = new Map();
  for (const f of form) if (origem(f) >= 0) linhaDe.set(origem(f), f);
  const out = [];
  const entrou = new Map(); // linha do formulário → item em out
  atual.forEach((c, j) => {
    if (!baseDe.has(j)) { // acrescentada por fora (a mesma, escrita também no formulário, entra uma vez só)
      const f = form.find((x) => origem(x) < 0 && !entrou.has(x) && texto(x) === texto(c));
      const x = soAtual(c, f);
      out.push(x);
      if (f) entrou.set(f, x);
      return;
    }
    const i = baseDe.get(j);
    const f = linhaDe.get(i);
    if (!f) return; // o André tirou
    const x = juntar(f, abriu[i], c);
    out.push(x);
    entrou.set(f, x);
  });
  let antes = null;
  form.forEach((f, k) => {
    if (entrou.has(f)) { antes = entrou.get(f); return; }
    const o = origem(f) >= 0 ? abriu[origem(f)] : null;
    if (o && !mexeu(f, o)) return; // tirada por fora, e o André não mexeu nela
    const x = soForm(f, o);
    if (antes) out.splice(out.indexOf(antes) + 1, 0, x);
    else if (form.slice(k + 1).some((y) => entrou.has(y))) out.unshift(x);
    else out.push(x);
    antes = x;
  });
  return out;
}

// Pergunta curta quando o mesmo campo mudou nos dois lados. true = pode salvar.
export async function perguntarConflito(ui, conflitos, rotulos) {
  if (!conflitos.length) return true;
  return ui.confirm({
    title: 'Salvar por cima?',
    message: `Mudou também no arquivo enquanto você editava: ${conflitos.map((k) => rotulos[k] || k).join(', ')}. Salvar deixa o que está na tela.`,
    confirmLabel: 'Salvar o meu',
  });
}
