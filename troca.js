// A troca do celular com o computador, pelo repositório privado. Sem tela: guarda = localStorage (ou um falso, nos testes).
// Este aparelho guarda a última leitura e a fila do que mudou; a fila só encolhe quando o computador diz que aplicou.
import { github, semAplicados } from './dados.js';
import { criarCofre, visao } from './cofre.js';

const K = 'iron-celular-';
const ESPERA = 5000; // tempo para o Desfazer antes de enviar

export function criarTroca({ guarda, buscar, api, agora = () => new Date(), novoId = () => crypto.randomUUID(), espera = ESPERA }) {
  const ler = (nome, padrao) => { try { return JSON.parse(guarda.getItem(K + nome)) ?? padrao; } catch { return padrao; } };
  const gravar = (nome, v) => guarda.setItem(K + nome, JSON.stringify(v));
  let ligacao = ler('ligacao', null); // { repo, chave }
  let espelho = ler('espelho', null);
  if (espelho && espelho.v !== 2) espelho = null;
  let fila = ler('fila', []);
  let vistos = ler('vistos', []);
  let lidoEm = ler('lidoEm', null);
  let situacao = { rodando: false, erro: null };
  let memo = null;
  let relogio = null;
  let atual = null;
  const ouvintes = new Set();
  const avisar = () => { for (const cb of ouvintes) cb(); };
  const ver = () => (memo ||= visao(espelho?.notas, fila));
  const guardarFila = (nova) => { gravar('fila', nova); fila = nova; memo = null; }; // sem espaço no aparelho, a gravação falha e a tela avisa

  // Mudanças seguidas na mesma nota viram um pedido só, enquanto não foram enviadas. Desfazer antes do envio não deixa rastro.
  function pedir(p) {
    const { antes, ...novo } = p;
    const i = fila.findLastIndex((x) => x.caminho === p.caminho || x.de === p.caminho);
    const ult = fila[i];
    if (p.tipo === 'nota' && ult?.tipo === 'nota' && !ult.enviado) {
      const volta = ult.inicio === p.texto; // voltou ao que era (ou apagou o que nem saiu daqui)
      guardarFila(volta ? fila.filter((x) => x !== ult) : fila.map((x) => (x === ult ? { ...ult, texto: p.texto } : x)));
    } else guardarFila([...fila, { id: novoId(), ...novo, inicio: antes ?? null }]);
    agendar();
    avisar();
  }
  const cofre = criarCofre({ ver, pedir });
  function agendar() { clearTimeout(relogio); if (ligacao) relogio = setTimeout(() => atualizar(), espera); }

  function esquecer() {
    clearTimeout(relogio);
    for (const nome of ['ligacao', 'espelho', 'fila', 'vistos', 'lidoEm']) guarda.removeItem(K + nome);
    ligacao = null; espelho = null; fila = []; vistos = []; lidoEm = null; memo = null;
    situacao = { rodando: false, erro: null };
  }

  async function rodada() {
    const cliente = github({ repo: ligacao.repo, chave: ligacao.chave, buscar, ...(api ? { api } : {}) });
    const e = await cliente.lerEspelho();
    if (e.desligado) { esquecer(); situacao.erro = 'O IRON no celular foi desligado no computador. A cópia deste aparelho foi apagada.'; return; }
    if (e.v !== 2) throw new Error('O computador ainda usa a versão antiga. Confira a lista em Configurações › Geral › IRON no celular.');
    const velha = ver();
    const novo = { v: 2, notas: Object.fromEntries(e.notas.map((n) => [n.p, { t: n.t, ...(n.so ? { so: 1 } : {}) }])), ajustes: e.ajustes || {}, conflitos: e.conflitos || [], trabalho: e.trabalho === true, financas: e.financas || null };
    gravar('espelho', novo);
    espelho = novo;
    lidoEm = agora().toISOString();
    gravar('lidoEm', lidoEm);
    guardarFila(semAplicados(fila, e.aplicados));
    const nova = ver();
    const mudou = [...new Set([...velha.keys(), ...nova.keys()])].filter((p) => velha.get(p)?.t !== nova.get(p)?.t);
    if (mudou.length) cofre.avisar(mudou);
    if (fila.length) {
      guardarFila(fila.map((p) => ({ ...p, enviado: true }))); // daqui em diante, mudança nova vira outro pedido
      await cliente.enviar(fila.map(({ inicio, enviado, ...p }) => p), e.aplicados);
    }
  }

  function atualizar() {
    if (!ligacao) return Promise.resolve(false);
    clearTimeout(relogio);
    if (atual) return atual.then(() => (fila.some((p) => !p.enviado) ? atualizar() : true));
    situacao = { rodando: true, erro: null };
    avisar();
    atual = (async () => {
      let erro = null;
      try { await rodada(); } catch (err) { erro = err.message; }
      if (ligacao || erro) situacao = { rodando: false, erro };
      atual = null;
      avisar();
      return !erro;
    })();
    return atual;
  }

  return {
    cofre, atualizar,
    get ligado() { return !!ligacao; },
    get temDados() { return !!espelho; },
    get ajustes() { return espelho?.ajustes || {}; },
    get trabalho() { return !!espelho?.trabalho; }, // timenow e estágio ligados no computador
    get financas() { return espelho?.financas || null; }, // resumo só para consulta
    get estado() {
      const conflitos = (espelho?.conflitos || []).filter((c) => !vistos.includes(`${c.id}:${c.titulo}`));
      return { ...situacao, lidoEm, repo: ligacao?.repo || null, esperando: fila.length, conflitos };
    },
    async ligar(repo, chave) {
      ligacao = { repo, chave };
      if (!(await atualizar())) { const { erro } = situacao; ligacao = null; throw new Error(erro); }
      if (!ligacao) throw new Error(situacao.erro || 'Não deu para ligar.');
      gravar('ligacao', ligacao);
    },
    entendi() { vistos = (espelho?.conflitos || []).map((c) => `${c.id}:${c.titulo}`); gravar('vistos', vistos); avisar(); },
    sair() { esquecer(); avisar(); },
    onMudou(cb) { ouvintes.add(cb); return () => ouvintes.delete(cb); },
  };
}
