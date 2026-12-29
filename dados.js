// IRON no celular: a conversa com o repositório privado de dados.
// O computador publica `espelho.json` (ramo "espelho"); o celular só escreve `pedidos.json` (ramo "main").
// Um pedido fica na fila deste aparelho até o id dele aparecer em `aplicados`.

export const API = 'https://api.github.com';

// Aceita "dono/repositorio", o endereço do GitHub ou o que vem no link depois de #r=.
export function lerRepo(texto) {
  const t = String(texto || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  return /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(t) ? t : null;
}

// No iPhone, o app da tela inicial não herda o link com #r=. O site fica em <usuario>.github.io e o repositório de dados
// tem nome fixo (main/espelho-github.js), então o próprio endereço basta para preencher.
export function repoDoEndereco({ hash = '', hostname = '' } = {}) {
  let doLink = '';
  try { doLink = decodeURIComponent((hash.match(/^#r=(.+)$/) || [])[1] || ''); } catch { /* link cortado */ }
  const dono = (hostname.match(/^([a-z0-9-]{1,39})\.github\.io$/i) || [])[1];
  return lerRepo(doLink) || (dono ? `${dono}/iron-celular-dados` : null);
}

export const semAplicados = (fila, aplicados = []) => { const ja = new Set(aplicados); return fila.filter((p) => !ja.has(p.id)); };

const erro = (code, message) => Object.assign(new Error(message), { code });
const b64 = (texto) => { let s = ''; for (const b of new TextEncoder().encode(texto)) s += String.fromCharCode(b); return btoa(s); };
const de64 = (texto) => new TextDecoder().decode(Uint8Array.from(atob(String(texto).replace(/\s/g, '')), (c) => c.charCodeAt(0)));

export function github({ repo, chave, buscar = (...a) => fetch(...a), api = API }) {
  const base = `${api}/repos/${repo}/contents`;
  async function pedir(url, opcoes = {}, aceita = []) {
    let r;
    try {
      r = await buscar(url, { ...opcoes, cache: 'no-store', headers: { Authorization: `Bearer ${chave}`, Accept: 'application/vnd.github+json', ...opcoes.headers } });
    } catch { throw erro('REDE', 'Sem conexão. Mostrando a última leitura.'); }
    if (aceita.includes(r.status)) return { status: r.status, dados: null };
    if (r.status === 401) throw erro('CHAVE', 'O GitHub recusou a chave. Ela pode ter vencido.');
    if (r.status === 403) throw erro('PERMISSAO', 'A chave não pode ler e gravar neste repositório (permissão Contents).');
    if (!r.ok) throw erro('GITHUB', `O GitHub respondeu ${r.status}.`);
    return { status: r.status, dados: await r.json() };
  }
  const arquivo = async (nome, ramo) => (await pedir(`${base}/${nome}?ref=${ramo}`, {}, [404])).dados;

  async function lerEspelho() {
    const a = await arquivo('espelho.json', 'espelho');
    if (!a) throw erro('VAZIO', 'Não achei os dados neste repositório. Confira o nome e se o computador já enviou.');
    // acima de 1 MB o GitHub manda só o endereço do conteúdo
    const c = a.content ? a : (await pedir(`${api}/repos/${repo}/git/blobs/${a.sha}`)).dados;
    return JSON.parse(de64(c.content));
  }

  // Junta a fila deste aparelho ao que já está lá (outro aparelho pode ter pedidos), sem os já aplicados.
  async function enviar(fila, aplicados = []) {
    if (!fila.length) return;
    for (let tentativa = 0; tentativa < 3; tentativa += 1) {
      const atual = await arquivo('pedidos.json', 'main');
      let la = [];
      try { const j = atual ? JSON.parse(de64(atual.content)) : null; if (Array.isArray(j?.itens)) la = j.itens; } catch { /* arquivo estragado: refaz */ }
      const ids = new Set(la.map((p) => p.id));
      const faltam = fila.filter((p) => !ids.has(p.id));
      if (!faltam.length) return;
      const itens = semAplicados([...la, ...faltam], aplicados);
      const r = await pedir(`${base}/pedidos.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'IRON celular: pedidos', branch: 'main', sha: atual?.sha, content: b64(JSON.stringify({ itens })) }),
      }, [409, 422]);
      if (r.dados) return;
    }
    throw erro('OCUPADO', 'Não deu para enviar agora. Tento de novo na próxima atualização.');
  }

  return { lerEspelho, enviar };
}
