// Guarda só o código do site (nunca os dados, que vêm de outro endereço) para abrir sem rede.
// VERSAO e LISTA são preenchidas ao publicar (src/main/espelho-site.js).
const CAIXA = `iron-celular-${'ca0868c226'}`;
const BASE = ["./","casca.css","casca.js","cofre.js","dados.js","financas.js","hoje.js","index.html","manifest.webmanifest","r/fluido.css","r/fonts/big-shoulders-display-latin-1.woff2","r/fonts/big-shoulders-display-latin-ext-0.woff2","r/fonts/fonts.css","r/fonts/ibm-plex-mono-latin-12.woff2","r/fonts/ibm-plex-mono-latin-6.woff2","r/fonts/ibm-plex-mono-latin-9.woff2","r/fonts/ibm-plex-mono-latin-ext-11.woff2","r/fonts/ibm-plex-mono-latin-ext-5.woff2","r/fonts/ibm-plex-mono-latin-ext-8.woff2","r/fonts/ibm-plex-mono-symbols2-10.woff2","r/fonts/ibm-plex-mono-symbols2-4.woff2","r/fonts/ibm-plex-mono-symbols2-7.woff2","r/fonts/onest-latin-3.woff2","r/fonts/onest-latin-ext-2.woff2","r/lib/abas.js","r/lib/acoes-tarefa.js","r/lib/ajuda-claude.js","r/lib/alertas.js","r/lib/aparencia.js","r/lib/avisos-ajustes.js","r/lib/captura.js","r/lib/conta.js","r/lib/cronometro.js","r/lib/dates.js","r/lib/desfazer.js","r/lib/dieta-treino.js","r/lib/dom.js","r/lib/evento-editor.js","r/lib/feriados.js","r/lib/fluido.js","r/lib/grade-ui.js","r/lib/grade.js","r/lib/ideias.js","r/lib/lua.js","r/lib/mesclar.js","r/lib/organizador.js","r/lib/periodo.js","r/lib/popups.js","r/lib/presenca.js","r/lib/quadro-juntar.js","r/lib/quadros.js","r/lib/rascunho-cartao.js","r/lib/recorrencia.js","r/lib/rodape-editor.js","r/lib/tarefas-formato.js","r/lib/transicao.js","r/lib/uma-vez.js","r/lib/vinculos.js","r/modules/agenda/module.js","r/modules/agenda/style.css","r/modules/cronometro/module.js","r/modules/cronometro/style.css","r/modules/dieta-treino/module.js","r/modules/dieta-treino/style.css","r/modules/ideias/module.js","r/modules/ideias/style.css","r/modules/rotina/module.js","r/modules/tarefas/colar.js","r/modules/tarefas/detalhe.js","r/modules/tarefas/integrar.js","r/modules/tarefas/module.js","r/modules/tarefas/periodo.js","r/modules/tarefas/style.css","r/shell.css","r/theme.css","troca.js","icon-180.png","icon-192.png","icon-512.png"];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CAIXA);
    await c.addAll(BASE.map((u) => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const nome of await caches.keys()) if (nome.startsWith('iron-celular-') && nome !== CAIXA) await caches.delete(nome);
    await self.clients.claim();
  })());
});

// O que está guardado primeiro: abre na hora, e todos os arquivos são sempre da mesma versão. Site novo = sw.js novo.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(new URL('./', self.location).pathname)) return;
  if (e.request.headers.has('authorization')) return;
  e.respondWith((async () => {
    const c = await caches.open(CAIXA);
    return (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' ? await c.match('index.html') : null) || fetch(e.request);
  })());
});
