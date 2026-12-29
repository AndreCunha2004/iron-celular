// 0.29.1 · Aba Dieta e treino: formato das notas em wiki/areas/Dieta e treino/ (funções puras; teste:
// scripts/test-0291-dieta.mjs). Ele preenche pela tela; as notas continuam legíveis e editáveis no Obsidian.
// Cada gravação troca só a seção que mudou e, nela, só a tabela e os campos que o app conhece: o que ele escrever a mais
// na nota (inclusive dentro da seção) fica como está.

export const ARQUIVOS = Object.freeze({ refeicoes: 'Refeicoes', treino: 'Treino', metas: 'Metas' });
export const DIAS = Object.freeze(['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']);
export const SEMANA = Object.freeze([1, 2, 3, 4, 5, 6, 0]); // segunda primeiro
export const BLOCOS = Object.freeze([['treino', 'Treino'], ['refeicoes', 'Refeições'], ['jantas', 'Jantas da semana'], ['metas', 'Metas'], ['chat', 'Chat da dieta']]);
export const BLOCOS_PADRAO = Object.freeze({ treino: true, refeicoes: true, jantas: true, metas: true, chat: true });
export const blocos = (v) => Object.fromEntries(BLOCOS.map(([k]) => [k, v && typeof v[k] === 'boolean' ? v[k] : BLOCOS_PADRAO[k]]));
export const nomeDoDia = (iso) => `Dia ${iso}`;

const semAcento = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const umaLinha = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const celula = (s) => umaLinha(s).replace(/\|/g, '/');

export function notaNova(titulo, hoje, tags = 'saude') {
  return `---\ntipo: area\ntags: [${tags}]\ncriado: ${hoje}\n---\n\n# ${titulo}\n\nPreenchida pela aba Dieta e treino do IRON.\n`;
}

// Nota → [{ titulo, linhas }] das seções "## ".
export function secoes(text) {
  const t = String(text || '').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '');
  const out = [];
  let cur = null;
  for (const linha of t.split('\n')) {
    const m = /^##\s+(.+)$/.exec(linha);
    if (m) { cur = { titulo: m[1].trim(), linhas: [] }; out.push(cur); } else if (cur) cur.linhas.push(linha);
  }
  return out;
}
const secao = (text, titulo) => secoes(text).find((s) => semAcento(s.titulo) === semAcento(titulo));

// Onde está a 1ª tabela: [início do cabeçalho, depois da última linha]; null = não há.
function ondeTabela(ls) {
  const i = ls.findIndex((l, k) => l.includes('|') && /^\s*\|?\s*:?-{2,}/.test(ls[k + 1] || ''));
  if (i < 0) return null;
  let f = i + 2;
  while (f < ls.length && ls[f].includes('|')) f++;
  return [i, f];
}
export const celulas = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
// Linhas da 1ª tabela da seção, sem cabeçalho e separador.
export function tabela(sec) {
  const ls = sec ? sec.linhas : [];
  const t = ondeTabela(ls);
  return t ? ls.slice(t[0] + 2, t[1]).map(celulas) : [];
}
export const montarTabela = (cabeca, linhas) => [`| ${cabeca.join(' | ')} |`, `|${cabeca.map(() => '---').join('|')}|`, ...linhas.map((l) => `| ${l.map(celula).join(' | ')} |`)];

// Corpo novo por cima das linhas que já estavam: troca a tabela e os campos conhecidos onde estão; o resto fica no lugar.
// campo(linha) = null (linha dele) | { k, entendida } (campo do app). manter(linha) = linha de tabela que o app não entendeu.
// Sem nada dele na seção, devolve null (vale o corpo como veio).
function juntar(velhas, corpo, campo, manter) {
  const t = ondeTabela(velhas);
  const novaTabela = corpo.filter((l) => l.startsWith('|'));
  let novos = corpo.filter((l) => l.trim() && !l.startsWith('|'));
  const guardadas = []; // [quantas linhas entendidas vinham antes, linha]
  if (t && manter) {
    let antes = 0;
    for (const l of velhas.slice(t[0] + 2, t[1])) if (manter(l)) guardadas.push([antes, l]); else antes++;
  }
  if (guardadas.length) {
    if (!novaTabela.length) novaTabela.push(velhas[t[0]], velhas[t[0] + 1]);
    guardadas.forEach(([antes, l], n) => novaTabela.splice(Math.min(2 + antes + n, novaTabela.length), 0, l));
    novos = novos.filter((l) => campo(l)?.k !== 'nenhum'); // "Nenhum móvel." com linha na tabela não faz sentido
  }
  const campos = velhas.map((l, i) => (t && i >= t[0] && i < t[1] ? null : campo(l)));
  const dele = velhas.some((l, i) => !(t && i >= t[0] && i < t[1]) && l.trim() && (!campos[i] || campos[i].entendida === false));
  if (!dele && !guardadas.length) return null;
  const out = [];
  const usados = new Set();
  let depoisDoCampo = -1;
  for (let i = 0; i < velhas.length; i++) {
    if (t && i === t[0]) { out.push(...novaTabela); i = t[1] - 1; continue; }
    const c = campos[i];
    if (!c) { out.push(velhas[i]); continue; }
    const n = novos.findIndex((l, k) => !usados.has(k) && campo(l)?.k === c.k);
    if (n >= 0) { usados.add(n); out.push(novos[n]); depoisDoCampo = out.length; } else if (c.entendida === false && !novos.some((l) => campo(l)?.k === c.k)) out.push(velhas[i]);
  }
  const faltam = novos.filter((_, k) => !usados.has(k));
  if (depoisDoCampo >= 0) out.splice(depoisDoCampo, 0, ...faltam);
  else if (t) out.unshift(...faltam, ...(faltam.length ? [''] : []));
  else out.push(...faltam);
  if (!t && novaTabela.length) out.push('', ...novaTabela);
  // a tabela precisa de linha em branco em volta; brancos repetidos viram um
  const com = [];
  for (const l of out) {
    const ant = com[com.length - 1] ?? '';
    if (!l.trim() && !ant.trim()) continue;
    if (ant.trim() && l.trim() && ant.startsWith('|') !== l.startsWith('|')) com.push('');
    com.push(l);
  }
  while (com.length && !com[com.length - 1].trim()) com.pop();
  return com;
}

// Troca (ou cria, ou tira com corpo null) a seção "## titulo". Nova: antes de `antesDe` ou no fim.
// campo = true: a seção inteira é um campo do app (texto livre editado pela tela).
export function comSecao(text, titulo, corpo, antesDe = '', { campo = () => null, manter = null } = {}) {
  const ls = String(text).replace(/\r\n/g, '\n').split('\n');
  const linhaDe = (nome) => ls.findIndex((l) => /^##\s+/.test(l) && semAcento(l.replace(/^##\s+/, '')) === semAcento(nome));
  const i = linhaDe(titulo);
  const j = i < 0 && antesDe ? linhaDe(antesDe) : -1;
  let f = i;
  if (i >= 0) { f = i + 1; while (f < ls.length && !/^##\s+/.test(ls[f])) f++; }
  const junto = i >= 0 && campo !== true ? juntar(ls.slice(i + 1, f), corpo || [], campo, manter) : null;
  const usar = junto ? (junto.length ? junto : null) : corpo;
  const bloco = usar === null ? [] : [`## ${titulo}`, '', ...usar, ''];
  if (i >= 0) ls.splice(i, f - i, ...bloco);
  else if (j >= 0) ls.splice(j, 0, ...bloco);
  else if (bloco.length) { while (ls.length && !ls[ls.length - 1].trim()) ls.pop(); ls.push('', ...bloco); }
  return `${ls.join('\n').replace(/\n+$/, '')}\n`;
}

// Refeições do plano ---------------------------------------------------------------------------------
const CAB_REF = ['Hora', 'Refeição', 'O que comer', 'kcal', 'Proteína (g)'];
const refeicao = (l) => ({ hora: l[0] || '', nome: l[1] || '', oque: l[2] || '', kcal: l[3] || '', proteina: l[4] || '' });
export const lerRefeicoes = (text) => tabela(secao(text, 'Refeições')).map(refeicao).filter((r) => r.nome || r.oque);
export const comRefeicoes = (text, lista) => comSecao(text, 'Refeições', montarTabela(CAB_REF, lista.map((r) => [r.hora, r.nome, r.oque, r.kcal, r.proteina])));

export function minutos(hora) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora || '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}
// Nova refeição entra pela hora; depois ele reordena como quiser.
export function inserirPorHora(lista, r) {
  const m = minutos(r.hora);
  const i = m === null ? -1 : lista.findIndex((x) => minutos(x.hora) > m);
  return i < 0 ? [...lista, r] : [...lista.slice(0, i), r, ...lista.slice(i)];
}

// Treino ---------------------------------------------------------------------------------------------
const CAB_EX = ['Exercício', 'Séries', 'Repetições', 'Carga'];
export function lerTreino(text) {
  return DIAS.map((dia) => {
    const s = secao(text, dia);
    const campo = (rotulo) => {
      const m = s && s.linhas.map((l) => new RegExp(`^${rotulo}:(.*)$`, 'i').exec(l)).find(Boolean);
      return m ? m[1].trim() : '';
    };
    return {
      nome: campo('Treino'), foco: campo('Foco'), hora: campo('Horário'),
      exercicios: tabela(s).map((l) => ({ nome: l[0] || '', series: l[1] || '', reps: l[2] || '', carga: l[3] || '' })).filter((e) => e.nome),
    };
  });
}
// "Rótulo: valor" (ou "- Rótulo: valor") de um dos campos do app.
const rotulado = (rotulos, marca = '') => (l) => {
  const m = new RegExp(`^${marca}([^:]+):`).exec(l);
  const k = m && rotulos.find((r) => semAcento(r) === semAcento(m[1]));
  return k ? { k } : null;
};
export function comDia(text, dow, { nome, foco, hora, exercicios }) {
  const cab = [['Treino', nome], ['Foco', foco], ['Horário', hora]].filter(([, v]) => umaLinha(v)).map(([r, v]) => `${r}: ${umaLinha(v)}`);
  const corpo = [...(cab.length ? [...cab, ''] : []), ...(exercicios.length ? montarTabela(CAB_EX, exercicios.map((e) => [e.nome, e.series, e.reps, e.carga])) : [])];
  // ordem de segunda a domingo: entra antes do primeiro dia que vem depois e já está na nota
  const depois = SEMANA.slice(SEMANA.indexOf(dow) + 1).map((d) => DIAS[d]).find((d) => secao(text, d));
  return comSecao(text, DIAS[dow], corpo.length ? corpo : null, depois || '', { campo: rotulado(['Treino', 'Foco', 'Horário']) });
}
export const temDia = (d) => !!(d.nome || d.foco || d.exercicios.length);
export const temTreino = (tr) => tr.some(temDia);
// Letra da ficha (A, B, C…) pela ordem da semana; dia sem treino fica sem letra.
export function letras(tr) {
  const out = {};
  SEMANA.filter((d) => temDia(tr[d])).forEach((d, i) => { out[d] = String.fromCharCode(65 + i); });
  return out;
}
export function proximoTreino(tr, dow) {
  for (let i = 1; i <= 7; i++) if (temDia(tr[(dow + i) % 7])) return (dow + i) % 7;
  return null;
}
// Link do app de treino (opcional). Só endereço da web vira botão.
const URL_WEB = /^https?:\/\/\S+$/i;
export const lerApp = (text) => (secao(text, 'App de treino')?.linhas || []).map((x) => x.trim()).find((x) => URL_WEB.test(x)) || '';
export const comApp = (text, url) => {
  let achou = false; // só o 1º link é o do app; outros que ele anotou ficam
  const campo = (l) => {
    if (achou || !URL_WEB.test(l.trim())) return null;
    achou = true;
    return { k: 'url' };
  };
  // juntar() chama campo() também nas linhas novas
  return comSecao(text, 'App de treino', URL_WEB.test(umaLinha(url)) ? [umaLinha(url)] : null, '', { campo: (l) => (l === umaLinha(url) ? { k: 'url' } : campo(l)) });
};

// Jantas da semana (no mesmo arquivo das refeições) ------------------------------------------------------
export function lerJantas(text) {
  const linhas = tabela(secao(text, 'Jantas da semana'));
  return DIAS.map((dia) => {
    const l = linhas.find((x) => semAcento(x[0] || '') === semAcento(dia));
    return { janta: l?.[1] || '', quem: l?.[2] || '' };
  });
}
export function comJantas(text, jantas) {
  const linhas = SEMANA.filter((d) => umaLinha(jantas[d].janta) || umaLinha(jantas[d].quem)).map((d) => [DIAS[d], jantas[d].janta, jantas[d].quem]);
  return comSecao(text, 'Jantas da semana', linhas.length ? montarTabela(['Dia', 'Janta', 'Quem'], linhas) : null);
}
export const temJantas = (j) => j.some((x) => x.janta || x.quem);

// A refeição de hoje é diferente de todas as do plano?
export function mudou(r, plano) {
  const k = (x) => [x.hora, x.nome, x.oque].map((v) => celula(v).toLowerCase()).join('|');
  return !plano.some((p) => k(p) === k(r));
}

// Metas ----------------------------------------------------------------------------------------------
export const METAS = Object.freeze([['kcal', 'Calorias por dia (kcal)'], ['proteina', 'Proteína por dia (g)'], ['pesoAtual', 'Peso atual (kg)'], ['pesoMeta', 'Peso que quer (kg)'], ['carbo', 'Carboidrato por dia (g)'], ['gordura', 'Gordura por dia (g)']]);
export function lerMetas(text) {
  const s = secao(text, 'Metas');
  const out = { kcal: '', proteina: '', pesoAtual: '', pesoMeta: '', carbo: '', gordura: '', obs: '' };
  for (const l of s ? s.linhas : []) {
    const m = /^\s*-\s+([^:]+):\s*(.*)$/.exec(l);
    const k = m && METAS.find(([, rotulo]) => semAcento(rotulo) === semAcento(m[1]));
    if (k) out[k[0]] = m[2].trim();
  }
  const o = secao(text, 'Cuidados e observações');
  if (o) out.obs = o.linhas.join('\n').trim();
  return out;
}
export function comMetas(text, m) {
  const linhas = METAS.filter(([k]) => umaLinha(m[k])).map(([k, rotulo]) => `- ${rotulo}: ${umaLinha(m[k])}`);
  const t = comSecao(text, 'Metas', linhas.length ? linhas : null, 'Cuidados e observações', { campo: rotulado(METAS.map(([, r]) => r), '\\s*-\\s+') });
  const obs = String(m.obs || '').replace(/\r\n/g, '\n').trim().split('\n').map((l) => l.replace(/^##(?=\s)/, '###'));
  return comSecao(t, 'Cuidados e observações', obs.join('').trim() ? obs : null, '', { campo: true });
}
export const temMetas = (m) => !!(m.obs || METAS.some(([k]) => m[k]));

// Contas do dia --------------------------------------------------------------------------------------
// "1.200" (milhar) e "735 a 830" (média). Sem número = fica de fora; pulada também.
function numero(v) {
  const ns = String(v ?? '').match(/\d+(?:\.\d{3})*(?:,\d+)?/g);
  if (!ns) return null;
  const vals = ns.map((s) => Number(s.replace(/\./g, '').replace(',', '.')));
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}
export const soma = (refeicoes, campo) => Math.round(refeicoes.reduce((t, r) => t + (r.situacao === 'pulada' ? 0 : numero(r[campo]) || 0), 0));

// Índice da refeição "agora" (começou há menos de 90 min) e da próxima.
export function refeicaoAgora(refeicoes, agora) {
  let atual = null;
  let proxima = null;
  refeicoes.forEach((r, i) => {
    const m = minutos(r.hora);
    if (m === null || r.situacao) return;
    if (m <= agora && agora - m < 90) atual = i;
    if (m > agora && (proxima === null || m < minutos(refeicoes[proxima].hora))) proxima = i;
  });
  return { atual, proxima };
}

// Dieta só de hoje (refeita pelo chat) ---------------------------------------------------------------
const SITUACOES = ['pulada', 'feita'];
export function lerDia(text) {
  const refeicoes = tabela(secao(text, 'Refeições')).map((l) => ({ ...refeicao(l), situacao: SITUACOES.includes(semAcento(l[5] || '')) ? semAcento(l[5]) : '' })).filter((r) => r.nome);
  const conversa = [];
  for (const l of secao(text, 'Conversa')?.linhas || []) {
    const m = /^- \*\*(.+?) \((\d{1,2}:\d{2})\):\*\*\s+(.+)$/.exec(l);
    if (m) conversa.push({ quem: m[1], hora: m[2], texto: m[3] });
  }
  return { refeicoes: refeicoes.length ? refeicoes : null, conversa };
}
// refeicoes null = volta ao plano (a conversa continua na nota).
export const comDiaRefeicoes = (text, refeicoes) => comSecao(text, 'Refeições',
  refeicoes && montarTabela([...CAB_REF, 'Situação'], refeicoes.map((r) => [r.hora, r.nome, r.oque, r.kcal, r.proteina, r.situacao])), 'Conversa');
export function comConversa(text, novas) {
  const linhas = [...lerDia(text).conversa, ...novas].map((m) => `- **${umaLinha(m.quem)} (${m.hora}):** ${umaLinha(m.texto)}`);
  const campo = (l) => (/^- \*\*(.+?) \((\d{1,2}:\d{2})\):\*\*\s+(.+)$/.test(l) ? { k: umaLinha(l) } : null);
  return comSecao(text, 'Conversa', linhas, '', { campo });
}
// O plano em texto, para o chat.
export function planoEmTexto(refeicoes, metas) {
  return [
    ...METAS.filter(([k]) => metas[k]).map(([k, r]) => `${r}: ${metas[k]}`),
    metas.obs ? `Cuidados e observações: ${metas.obs}` : '',
    'Refeições do plano:',
    ...refeicoes.map((r) => `- ${r.hora} · ${r.nome} · ${r.oque}${r.kcal ? ` · ${r.kcal} kcal` : ''}${r.proteina ? ` · ${r.proteina} g de proteína` : ''}`),
  ].filter(Boolean).join('\n');
}
