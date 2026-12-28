export const environment = {
  production: true,
  /**
   * URL pública da API em produção — TROQUE AQUI antes de publicar.
   *
   * No combo gratuito (front na Cloudflare Pages, API no Render, fotos
   * no Cloudflare R2) o front e a API ficam em domínios DIFERENTES,
   * então esta URL precisa ser a URL pública da API no Render, por
   * exemplo: 'https://mare-api.onrender.com'
   * (https, sem barra no final — se colar com barra, ela é removida
   * aqui embaixo automaticamente).
   *
   * É desta URL que saem TODAS as chamadas: REST (/auth, /parking-lots,
   * /public, /me, /admin-api), o hub de tempo real (/hubs/realtime,
   * SignalR) e as fotos antigas em caminho relativo (/uploads/...).
   * Foto nova já vem da API com URL absoluta do R2 e passa direto,
   * sem passar por aqui. Para funcionar, a API precisa liberar a
   * origem do front no CORS (passo do guia geral de hospedagem).
   *
   * O valor abaixo é um placeholder de propósito: se publicar sem
   * trocar, as chamadas falham de forma óbvia (domínio inexistente)
   * em vez de irem para o lugar errado em silêncio.
   *
   * Exceções em que o valor certo é '' (vazio, mesma origem):
   * - deploy em VPS/Docker com reverse proxy repassando /auth,
   *   /parking-lots, /public, /me, /uploads, /admin-api e /hubs
   *   para a API no mesmo domínio do front;
   * - teste local do PWA com `npm run start:pwa` (o
   *   tools/serve-pwa.mjs repassa para localhost:5096) — nesse caso
   *   troque para '' só para o teste e volte o placeholder (ou a URL
   *   do Render) antes de publicar na Pages.
   *
   * Desenvolvimento local (npm start) não usa este arquivo: usa o
   * environment.development.ts, com apiUrl vazio e o proxy.conf.json.
   */
  apiUrl: 'https://mare-api-c8h8.onrender.com'.replace(/\/+$/, ''),
};
