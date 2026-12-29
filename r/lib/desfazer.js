// 0.29.1: Desfazer por 8 segundos (concluir, apagar, adiar). A "foto" é o que patchTasks devolve: { file, before, after }.
import { splitLines, joinLines } from './tarefas-formato.js';

export const DESFAZER_MS = 8000;

// Trechos trocados de `a` para `b`: [{ de, ate, linhas }] em posições de `a` (maior sequência comum de linhas).
function trechos(a, b) {
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fa = a.length, fb = b.length;
  while (fa > ini && fb > ini && a[fa - 1] === b[fb - 1]) { fa--; fb--; }
  const n = fa - ini, m = fb - ini;
  const t = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) t[i][j] = a[ini + i] === b[ini + j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0, aberto = null;
  while (i < n || j < m) {
    if (i < n && j < m && a[ini + i] === b[ini + j]) { aberto = null; i++; j++; continue; }
    if (!aberto) out.push(aberto = { de: ini + i, ate: ini + i, linhas: [] });
    if (j >= m || (i < n && t[i + 1][j] >= t[i][j + 1])) { i++; aberto.ate = ini + i; } else aberto.linhas.push(b[ini + j++]);
  }
  return out;
}

const batem = (x, y) => (x.de < y.ate && y.de < x.ate) || (x.de === y.de && (x.de === x.ate || y.de === y.ate));

// Devolve as mesmas linhas ao arquivo. O que mudou por fora em outro trecho fica; no mesmo trecho, recusa.
export function desfazerTexto(atual, antes, depois) {
  if (atual === depois) return antes;
  const doc = splitLines(atual);
  const base = splitLines(depois).lines;
  const volta = trechos(base, splitLines(antes).lines);
  const fora = trechos(base, doc.lines);
  if (volta.some((v) => fora.some((f) => batem(v, f)))) throw new Error('Não dá para desfazer: essas linhas mudaram depois. Nada foi alterado.');
  const lines = [...base];
  for (const x of [...volta, ...fora].sort((p, q) => q.de - p.de || q.ate - p.ate)) lines.splice(x.de, x.ate - x.de, ...x.linhas);
  return joinLines({ ...doc, lines });
}

// Um Desfazer na tela por vez: o novo fecha o anterior.
let aberto = null;
export function oferecerDesfazer(api, org, fotos, message) {
  const lista = [].concat(fotos).filter((f) => f && f.before !== f.after);
  if (!lista.length) return;
  if (aberto) aberto();
  const aviso = api.ui.toast(message, {
    type: 'ok',
    action: {
      label: 'Desfazer',
      onClick: () => org.undo(lista)
        .then(() => api.ui.toast('Desfeito.', { type: 'ok' }))
        .catch((err) => api.ui.toast(err.message, { type: 'error' })),
    },
  });
  const fechar = () => { clearTimeout(timer); if (aviso && aviso.close) aviso.close(); if (aberto === fechar) aberto = null; };
  const timer = setTimeout(fechar, DESFAZER_MS);
  aberto = fechar;
}
