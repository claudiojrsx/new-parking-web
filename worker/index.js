// Worker da Maré: assets estáticos + prévia de link por local.
//
// O wrangler.jsonc manda o Worker rodar primeiro só em /local/* e
// /estacionamento/* (run_worker_first). Todo o resto é asset direto,
// sem passar por aqui. Nas rotas de local:
// - navegador de verdade: recebe o SPA intacto (env.ASSETS), sem
//   chamada à API e sem atraso;
// - robô de prévia (WhatsApp, Facebook, X, Telegram...): busca o
//   local na API pública e injeta og:title/description/image/url e
//   Twitter Card no index.html servido, via HTMLRewriter (escapa
//   atributo automaticamente). API fora do ar, local inexistente ou
//   não aprovado (a API pública responde 404): meta padrão da Maré.
// A resposta do robô fica 5 min no cache do edge por local — status
// "aberto agora" pode atrasar até isso na prévia, nunca no app.

import { API_ORIGIN, buildPlaceMeta, isPreviewBot, placeIdFromPath } from './og.js';

const API_TIMEOUT_MS = 6000;
const CACHE_SECONDS = 300;

async function fetchPlace(id, env) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    // MARE_API_ORIGIN só para teste local/staging; produção usa a API real.
    const origin = env?.MARE_API_ORIGIN || API_ORIGIN;
    const response = await fetch(`${origin}/public/parking-lots/${id}`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    console.warn('Prévia por local: API indisponível', String(error));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function setMeta(attribute, value) {
  return {
    element(element) {
      element.setAttribute(attribute, value);
    },
  };
}

const removeElement = {
  element(element) {
    element.remove();
  },
};

function injectMeta(htmlResponse, meta) {
  return new HTMLRewriter()
    .on('title', {
      element(element) {
        element.setInnerContent(meta.title);
      },
    })
    .on('link[rel="canonical"]', setMeta('href', meta.url))
    .on('meta[name="description"]', setMeta('content', meta.description))
    .on('meta[property="og:url"]', setMeta('content', meta.url))
    .on('meta[property="og:title"]', setMeta('content', meta.titleAttr))
    .on('meta[property="og:description"]', setMeta('content', meta.description))
    .on('meta[property="og:image"]', setMeta('content', meta.image))
    .on('meta[property="og:image:alt"]', setMeta('content', meta.imageAlt))
    // Dimensões/tipo da arte padrão não valem pra foto do local.
    .on('meta[property="og:image:type"]', removeElement)
    .on('meta[property="og:image:width"]', removeElement)
    .on('meta[property="og:image:height"]', removeElement)
    .on('meta[name="twitter:title"]', setMeta('content', meta.titleAttr))
    .on('meta[name="twitter:description"]', setMeta('content', meta.description))
    .on('meta[name="twitter:image"]', setMeta('content', meta.image))
    .on('meta[name="twitter:image:alt"]', setMeta('content', meta.imageAlt))
    .transform(htmlResponse);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const id =
      request.method === 'GET' || request.method === 'HEAD'
        ? placeIdFromPath(url.pathname)
        : null;

    // Fora das rotas de local, ou navegador de verdade: SPA intacto.
    if (!id || !isPreviewBot(request.headers.get('user-agent'))) {
      return env.ASSETS.fetch(request);
    }

    const cache = caches.default;
    const cacheKey = new Request(`https://og-cache.marecidade.com.br/local/${id}`);
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const place = await fetchPlace(id, env);
    const indexResponse = await env.ASSETS.fetch(
      new Request(new URL('/index.html', url), { headers: request.headers }),
    );
    if (!place || !indexResponse.ok) {
      // Sem dado do local: prévia padrão da Maré, sem cachear a falha.
      return indexResponse;
    }

    const meta = buildPlaceMeta(place, id);
    const headers = new Headers(indexResponse.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', `public, max-age=${CACHE_SECONDS}, s-maxage=${CACHE_SECONDS}`);
    headers.delete('content-length');

    const response = injectMeta(
      new Response(indexResponse.body, { status: 200, headers }),
      meta,
    );
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },
};
