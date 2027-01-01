/*
 * Service worker da Maré (avisos push no celular).
 *
 * Por que este arquivo existe, se o Angular já tem o ngsw-worker.js?
 *
 * O ngsw cuida do cache da casca do app (PWA offline) e das
 * atualizações — e continua cuidando: ele é importado aqui embaixo e
 * os dois rodam juntos, no mesmo service worker. O que o ngsw NÃO faz
 * é mostrar o aviso push do nosso servidor: ele só exibe notificação
 * se o payload vier no formato dele ({ "notification": { "title":
 * ... } }), e o contrato da API da Maré é plano ({ "title", "body",
 * "url", "notificationId", "category", "tag" }). Com o payload plano,
 * o ngsw apenas repassa a mensagem para a aba aberta e não mostra
 * nada — o aviso sumiria justamente com o app fechado.
 *
 * Então a divisão é:
 * - ngsw-worker.js (importado): cache/PWA, atualização de versão e o
 *   repasse de mensagens para a aba (SwPush.messages no app).
 * - este arquivo: mostrar a notificação do payload plano (título,
 *   corpo, ícone/badge da Maré, tag) e tratar o toque, abrindo só
 *   rota interna do app — URL externa nunca abre.
 *
 * Payload no formato do Angular ({ notification: {...} }), se um dia
 * o servidor mandar, continua sendo do ngsw: aqui ele é ignorado para
 * não mostrar o aviso duas vezes. O mesmo vale para o toque numa
 * notificação com data.onActionClick (formato do ngsw).
 *
 * Assinatura (permissão + PushManager.subscribe com a chave VAPID) é
 * do app, via SwPush em src/app/core/push.service.ts — service worker
 * não tem o token da conta e não fala com a API.
 *
 * Tiles do mapa offline: quem guarda é o ngsw, pelo dataGroup
 * "map-tiles" do ngsw-config.json (cache-first, teto de 300 tiles,
 * 7 dias). Só entra tile que a pessoa viu de verdade no mapa —
 * baixar área/zoom em massa para uso offline é PROIBIDO pela
 * política do provedor (tile.openstreetmap.org, Tile Usage Policy:
 * sem bulk download/prefetch; cache local do já visto, respeitando
 * os cabeçalhos ou no mínimo 7 dias, é o permitido/pedido). Por
 * isso não há botão "baixar área": offline, o mapa mostra só as
 * áreas já vistas. Tiles de trânsito (proxy da API) não casam com o
 * padrão e nunca são cacheados — é dado do momento.
 *
 * Este arquivo é servido como está (public/ -> raiz do build), sem
 * hash no nome, e NUNCA pode ficar preso em cache HTTP: as regras de
 * no-cache estão em public/_headers (Cloudflare), nginx.conf (VPS) e
 * tools/serve-pwa.mjs (teste local). O ngsw-config.json também o
 * exclui do cache da casca.
 */
'use strict';

importScripts('./ngsw-worker.js');

/** Ícone e badge da Maré (os mesmos do manifest do PWA). */
var MARE_ICON = '/icons/icon-192x192.png';
var MARE_BADGE = '/icons/icon-96x96.png';
/** Destino seguro quando o payload não traz rota interna válida. */
var MARE_FALLBACK_ROUTE = '/avisos';

/**
 * Valida a rota do aviso: só caminho interno do app ("/avisos",
 * "/local/<id>", "/meus-cupons"...). Recusa URL externa, "//host",
 * "/\host", esquema (https:, javascript:) e espaços/controles.
 * Devolve a rota normalizada ou null.
 *
 * A mesma regra existe no app (push.service.ts, ao receber o toque
 * repassado daqui) — defesa em profundidade: se mudar uma, mude a
 * outra.
 */
function mareInternalRoute(value) {
  if (typeof value !== 'string') return null;
  var route = value.trim();
  if (!route.startsWith('/') || route.startsWith('//') || route.startsWith('/\\')) {
    return null;
  }
  if (/[\u0000-\u0020\\]/.test(route)) return null;
  try {
    var parsed = new URL(route, self.location.origin);
    if (parsed.origin !== self.location.origin) return null;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch (error) {
    return null;
  }
}

/*
 * Push recebido: mostra a notificação do payload plano da API.
 * Sem payload legível, não mostra nada (o ngsw também não mostra).
 */
self.addEventListener('push', function (event) {
  if (!event.data) return;
  var payload;
  try {
    payload = event.data.json();
  } catch (error) {
    return;
  }
  if (!payload || typeof payload !== 'object') return;
  // Formato do Angular: quem mostra é o ngsw. Não duplicar.
  if (payload.notification) return;

  var title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : 'Maré';
  var route = mareInternalRoute(payload.url) || MARE_FALLBACK_ROUTE;
  var tag =
    typeof payload.tag === 'string' && payload.tag
      ? payload.tag
      : payload.notificationId
        ? 'mare-' + payload.notificationId
        : 'mare-aviso';

  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof payload.body === 'string' ? payload.body : '',
      icon: MARE_ICON,
      badge: MARE_BADGE,
      tag: tag,
      // Aviso novo com a mesma tag substitui o anterior e volta a
      // chamar atenção (som/vibração), em vez de trocar em silêncio.
      renotify: true,
      lang: 'pt-BR',
      timestamp: Date.now(),
      data: {
        url: route,
        notificationId: payload.notificationId != null ? payload.notificationId : null,
        category: typeof payload.category === 'string' ? payload.category : null,
      },
    }),
  );
});

/*
 * Toque na notificação: fecha e abre a rota interna do aviso.
 * - App aberto: foca a janela e pede para o app navegar (sem
 *   recarregar a página, preservando o estado e o tempo real). Se o
 *   app não responder (versão antiga aberta, por exemplo), navega a
 *   janela direto para a rota.
 * - App fechado: abre uma janela nova já na rota.
 * URL externa nunca abre: rota inválida cai em /avisos.
 */
self.addEventListener('notificationclick', function (event) {
  var data = (event.notification && event.notification.data) || {};
  // Formato do ngsw (data.onActionClick): o clique é dele.
  if (data.onActionClick) return;
  // Notificação que não é nossa (sem os dados do aviso): não mexe.
  if (!('url' in data) && !data.notificationId && !data.category) return;

  event.notification.close();
  var route = mareInternalRoute(data.url) || MARE_FALLBACK_ROUTE;
  event.waitUntil(mareOpenRoute(route));
});

function mareOpenRoute(route) {
  var target = new URL(route, self.location.origin).href;
  return self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (clients) {
      var client = null;
      for (var i = 0; i < clients.length; i++) {
        try {
          if (new URL(clients[i].url).origin === self.location.origin) {
            client = clients[i];
            break;
          }
        } catch (error) {
          // Janela com URL estranha: ignora e segue procurando.
        }
      }
      if (!client) {
        return self.clients.openWindow(target);
      }
      return client
        .focus()
        .catch(function () {
          return client;
        })
        .then(function () {
          return mareAskAppToNavigate(client, route);
        })
        .then(function (acked) {
          if (acked || typeof client.navigate !== 'function') return undefined;
          return client
            .navigate(target)
            .then(function (navigated) {
              if (navigated && typeof navigated.focus === 'function') {
                return navigated.focus().catch(function () {
                  return undefined;
                });
              }
              return undefined;
            })
            .catch(function () {
              return undefined;
            });
        });
    });
}

/*
 * Pede para a aba aberta navegar pela rota (o app escuta em
 * push.service.ts e confirma pelo canal). Sem confirmação em ~1s,
 * devolve false e quem chamou navega a janela direto.
 */
function mareAskAppToNavigate(client, route) {
  return new Promise(function (resolve) {
    var channel = new MessageChannel();
    var timer = setTimeout(function () {
      resolve(false);
    }, 900);
    channel.port1.onmessage = function () {
      clearTimeout(timer);
      resolve(true);
    };
    try {
      client.postMessage({ type: 'mare:push-click', url: route }, [channel.port2]);
    } catch (error) {
      clearTimeout(timer);
      resolve(false);
    }
  });
}
