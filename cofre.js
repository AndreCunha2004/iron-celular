// Cofre do celular: as notas que o computador mandou, com o que este aparelho mudou por cima, no contrato do vault.js
// (hash na leitura, expectHash/create na gravação). Cada gravação vira um pedido para o computador. Sem tela e sem rede:
// a troca de verdade está em troca.js.
import { resumo, juntarQuadro } from './r/lib/quadro-juntar.js';
import * as F from './r/lib/tarefas-formato.js';

const falha = (code, msg) => Object.assign(new Error(`[${code}] ${msg}`), { code });
const QUADRO = /^wiki\/(Tarefas|Kanban\/[^/]+)\.md$/;
const NOTA = /^wiki\/(Agenda|Ideias|areas\/Dieta e treino)\/[^/]+\.md$/;
const DIETA = /^wiki\/areas\/Dieta e treino\//;

// O que se vê: o espelho do computador + os pedidos que ele ainda não aplicou.
export function visao(espelho = {}, fila = []) {
  const v = new Map(Object.entries(espelho).map(([p, n]) => [p, { ...n }]));
  for (const p of fila) {
    if (p.tipo === 'mover') { const n = v.get(p.de); if (n) { v.delete(p.de); v.set(p.caminho, n); } continue; }
    if (p.tipo !== 'nota') continue; // pedido da versão antiga: aparece quando voltar aplicado
    const n = v.get(p.caminho);
    if (p.texto === null) v.delete(p.caminho);
    else if (QUADRO.test(p.caminho) && n && n.t !== p.base) v.set(p.caminho, { t: juntarQuadro(n.t, p.base, p.texto, F).texto });
    else v.set(p.caminho, { t: p.texto });
  }
  return v;
}

// pedir(pedido) guarda na fila; ver() devolve o Map da visão atual.
export function criarCofre({ ver, pedir }) {
  const ouvintes = new Set();
  const avisar = (paths) => queueMicrotask(() => { for (const cb of ouvintes) { try { cb(paths); } catch (err) { console.error('[cofre]', err); } } });
  const pegar = (p) => { const n = ver().get(p); if (!n) throw falha('ENOENT', 'Nota não encontrada.'); return n; };
  const livre = (p, n) => {
    if (n?.so) throw falha('COMPUTADOR', 'Este compromisso só pode ser mudado no computador.');
    if (!QUADRO.test(p) && !NOTA.test(p)) throw falha('COMPUTADOR', 'Isto só pode ser mudado no computador.');
  };
  const cofre = {
    avisar,
    async list(dir = '') {
      const pre = dir ? `${dir}/` : '';
      return [...ver()].filter(([p]) => p.startsWith(pre) && !p.slice(pre.length).includes('/')).map(([path, n]) => ({ path, type: 'file', mtime: 0, size: n.t.length }));
    },
    async read(p) { const n = pegar(p); return { path: p, text: n.t, mtime: 0, hash: resumo(n.t) }; },
    async write(p, text, { expectHash = null, create = false } = {}) {
      const n = ver().get(p);
      livre(p, n);
      if (create && n) throw falha('EXISTE', 'Já existe uma nota com esse nome.');
      if (expectHash && (!n || resumo(n.t) !== expectHash)) throw falha('CONFLITO', 'A nota mudou.');
      if (QUADRO.test(p) && !n && p !== 'wiki/Tarefas.md') throw falha('COMPUTADOR', 'Quadro novo se cria no computador.');
      if (!n || n.t !== text) pedir({ tipo: 'nota', caminho: p, base: QUADRO.test(p) ? n?.t ?? F.TASKS_TEMPLATE : n ? resumo(n.t) : null, antes: n?.t ?? null, texto: text });
      avisar([p]);
      return { path: p, mtime: 0, hash: resumo(text) };
    },
    async patch(p, mudar, { createIfMissing = null } = {}) {
      let cur;
      try { cur = await cofre.read(p); } catch (err) { if (createIfMissing === null) throw err; cur = { text: createIfMissing, hash: null }; }
      const novo = mudar(cur.text);
      return typeof novo !== 'string' || novo === cur.text ? cur : cofre.write(p, novo, cur.hash ? { expectHash: cur.hash } : { create: true });
    },
    async rename(de, para) {
      const n = pegar(de);
      livre(de, n); livre(para);
      if (QUADRO.test(de) || DIETA.test(de)) throw falha('COMPUTADOR', 'Isto só pode ser renomeado no computador.');
      if (ver().has(para)) throw falha('EXISTE', 'Já existe uma nota com esse nome.');
      pedir({ tipo: 'mover', de, caminho: para, base: resumo(n.t) });
      avisar([de, para]);
      return { path: para };
    },
    async trash(p) {
      const n = pegar(p);
      livre(p, n);
      if (QUADRO.test(p) || DIETA.test(p)) throw falha('COMPUTADOR', 'Isto só pode ser apagado no computador.');
      pedir({ tipo: 'nota', caminho: p, base: resumo(n.t), antes: n.t, texto: null });
      avisar([p]);
      return true;
    },
    async backup() { return { count: 0 }; }, // o computador guarda as cópias
    async search() { return []; },
    onChange(cb) { ouvintes.add(cb); return () => ouvintes.delete(cb); },
  };
  return cofre;
}
