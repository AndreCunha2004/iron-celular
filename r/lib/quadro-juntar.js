// IRON no celular: junta num quadro o que o outro lado mudou, cartão a cartão. O celular só tem parte do quadro (os cartões
// pessoais aprovados), então o texto dele NUNCA substitui o arquivo: sai a diferença entre `base` (o que ele tinha) e `novo`.
// Funções puras, usadas pelos dois lados. F = lib/tarefas-formato.js.

// Impressão curta de um texto, igual nos dois lados (serve para notar mudança, não para segurança).
export const resumo = (s) => { let a = 5381; for (let i = 0; i < s.length; i += 1) a = ((a * 33) ^ s.charCodeAt(i)) >>> 0; return `${s.length}-${a.toString(36)}`; };

function cartoesDe(texto, F) {
  const { lines } = F.splitLines(texto || '');
  return F.parseTasks(texto || '').tasks.map((t) => {
    const linhas = lines.slice(t.start, t.end + 1);
    return { coluna: t.column, linhas, bloco: linhas.join('\n'), titulo: F.fold(t.title), nome: F.taskName(t), inicio: t.start, fim: t.end };
  });
}
const chave = (c) => `${c.coluna}\n${c.bloco}`;
function menos(a, b) {
  const tem = new Map();
  for (const c of b) tem.set(chave(c), (tem.get(chave(c)) || 0) + 1);
  return a.filter((c) => { const n = tem.get(chave(c)) || 0; if (n) tem.set(chave(c), n - 1); return !n; });
}

// Devolve { texto, conflitos: [{titulo, motivo}], escritos: [blocos que passaram a existir] }.
export function juntarQuadro(atual, base, novo, F) {
  const antes = cartoesDe(base, F);
  const depois = cartoesDe(novo, F);
  const sairam = menos(antes, depois);
  const entraram = menos(depois, antes);
  const par = new Map(); // o cartão de antes → o mesmo cartão, mudado
  const livres = new Set(entraram);
  const filhos = (c) => c.linhas.slice(1).join('\n');
  // mesmo nome; ou, se mudou de nome, as mesmas observações e subtarefas
  for (const igual of [(s, x) => x.titulo === s.titulo, (s, x) => filhos(s) && filhos(x) === filhos(s)]) {
    for (const s of sairam) {
      const e = par.has(s) ? null : [...livres].find((x) => igual(s, x));
      if (e) { par.set(s, e); livres.delete(e); }
    }
  }
  const semPar = sairam.filter((s) => !par.has(s));
  if (semPar.length === 1 && livres.size === 1) { par.set(semPar[0], [...livres][0]); livres.clear(); } // mudou de nome

  const doc = F.splitLines(atual || '');
  const { lines } = doc;
  const agora = () => cartoesDe(F.joinLines(doc), F);
  const achar = (c) => agora().find((x) => chave(x) === chave(c));
  const conflitos = [];
  const escritos = [];

  function inserir(c) {
    const i = depois.indexOf(c);
    const anterior = depois.slice(0, i).reverse().find((x) => x.coluna === c.coluna && achar(x));
    if (anterior) { lines.splice(achar(anterior).fim + 1, 0, ...c.linhas); return; }
    const seguinte = depois.slice(i + 1).find((x) => x.coluna === c.coluna && achar(x));
    if (seguinte) { lines.splice(achar(seguinte).inicio, 0, ...c.linhas); return; }
    const ultimo = agora().filter((x) => x.coluna === c.coluna).pop();
    if (ultimo) { lines.splice(ultimo.fim + 1, 0, ...c.linhas); return; }
    let at = lines.findIndex((l) => /^##\s/.test(l) && F.columnOfHeading(l.replace(/^##\s+/, '').replace(/\s*#*\s*$/, '')) === c.coluna);
    if (at < 0) {
      if (lines.length && lines[lines.length - 1] !== '') lines.push('');
      lines.push(`## ${F.COLUMNS.find((x) => x.id === c.coluna).title}`);
      at = lines.length - 1;
    }
    if (lines[at + 1] === '') lines.splice(at + 2, 0, ...c.linhas);
    else lines.splice(at + 1, 0, '', ...c.linhas);
    const fim = lines.indexOf(c.linhas[c.linhas.length - 1], at) + 1;
    if (/^#/.test(lines[fim] || '')) lines.splice(fim, 0, '');
  }

  for (const s of sairam) {
    const e = par.get(s);
    const onde = achar(s);
    if (!onde) {
      if (!e || !achar(e)) conflitos.push({ titulo: (e || s).nome, motivo: 'Mudou também no computador. Ficou o do computador.' });
      continue;
    }
    if (e && e.coluna === s.coluna) { lines.splice(onde.inicio, onde.fim - onde.inicio + 1, ...e.linhas); escritos.push(e); continue; }
    lines.splice(onde.inicio, onde.fim - onde.inicio + 1);
    if (e) { inserir(e); escritos.push(e); }
  }
  for (const e of entraram) if (livres.has(e)) { inserir(e); escritos.push(e); }
  if (escritos.length) doc.trailing = true;
  return { texto: F.joinLines(doc), conflitos, escritos: escritos.map((e) => e.bloco) };
}
