import { HttpClient, HttpContext } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { PushConfigResponse, PushSubscriptionRequest } from '../shared/models';
import { apiErrorMessage } from './api-error';
import { SKIP_SESSION_EXPIRED_HANDLING } from './auth.interceptor';
import { AuthService } from './auth.service';
import { NotificationsService } from './notifications.service';

/**
 * Avisos push no celular (Web Push/VAPID) — o interruptor
 * "Avisos neste aparelho" de /avisos e /conta (shared/push-toggle.ts).
 *
 * Como as peças se dividem:
 * - Assinatura: SwPush do @angular/service-worker
 *   (requestSubscription com a chave pública do servidor). É ele que
 *   pede a permissão — só no toque de ligar, nunca ao abrir o app.
 * - Exibição e toque: public/mare-sw.js, o service worker combinado
 *   que importa o ngsw (cache/PWA) e mostra a notificação do payload
 *   plano da API ({ title, body, url, notificationId, category,
 *   tag }), que o ngsw sozinho não mostraria. O toque abre só rota
 *   interna; com o app aberto, o worker pede a navegação por
 *   postMessage e este serviço navega pelo roteador (sem recarregar).
 * - Servidor (contrato fixo, sempre autenticado):
 *   GET    /me/push-subscriptions/config -> { enabled, publicKey }
 *   POST   /me/push-subscriptions { endpoint, keys: { p256dh, auth },
 *          userAgent } -> 204 (upsert por endpoint)
 *   DELETE /me/push-subscriptions { endpoint } -> 204 idempotente
 *
 * "Ligado neste aparelho" = assinatura local no navegador E registro
 * no servidor para a conta atual. Como o contrato não tem consulta
 * das minhas assinaturas, o registro confirmado fica num marcador
 * local (endpoint + conta, sem chaves). Sem marcador casando, o
 * estado é "desligado" — ligar de novo faz o upsert e reassocia,
 * inclusive ao trocar de conta.
 *
 * Logout (decisão): sair da conta remove o registro do servidor
 * (DELETE ainda com o token, com teto de tempo para não travar a
 * saída) e mantém a assinatura local, para religar rápido depois —
 * sem registro no servidor, nenhum aviso chega. Se o DELETE falhar
 * (offline, sessão morta), a assinatura local é cancelada: aviso da
 * conta anterior não pode continuar chegando neste aparelho. Saída
 * forçada (401, sessão vencida, conta excluída) também cancela a
 * assinatura local, pelo efeito de autenticação aqui embaixo.
 * O sino/SignalR não mudam: push é só mais um canal do mesmo aviso.
 */
export type PushStatus =
  | 'loading'
  | 'dev'
  | 'insecure'
  | 'ios-install'
  | 'unsupported'
  | 'server-disabled'
  | 'denied'
  | 'off'
  | 'on'
  | 'error';

interface PushMarker {
  endpoint: string;
  /** Conta dona do registro; null depois de um logout limpo. */
  accountId: string | null;
  /** Registro confirmado no servidor para accountId. */
  registered: boolean;
}

const MARKER_KEY = 'parking.pushSubscription';

@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly swPush = inject(SwPush);
  private readonly notifications = inject(NotificationsService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly baseUrl = `${environment.apiUrl}/me/push-subscriptions`;

  /** Estado do interruptor neste aparelho (texto na tela é do componente). */
  readonly status = signal<PushStatus>('loading');
  /** Ligado de verdade (assinatura local + registro na conta atual). */
  readonly isOn = computed(() => this.status() === 'on');
  /** Ligando/desligando agora (interruptor travado, sem otimismo). */
  readonly busy = signal(false);
  /** Erro da última ação/conferência, em português claro. */
  readonly error = signal<string | null>(null);
  /** Confirmação da última ação ("Avisos ligados neste aparelho."). */
  readonly feedback = signal<string | null>(null);
  /** Permissão atual do navegador (para o texto de ajuda). */
  readonly permission = signal<NotificationPermission | null>(currentPermission());
  /**
   * Servidor sem push configurado (enabled=false na última
   * conferência). Separado do status porque pode acontecer com o
   * aparelho já ligado: o interruptor continua ligado/desligável,
   * mas nenhum aviso novo chega até o servidor ativar.
   */
  readonly serverDisabled = signal(false);

  private config: PushConfigResponse | null = null;
  private currentSubscription: PushSubscription | null = null;
  /** O interruptor já apareceu em alguma tela (aí vale conferir ao logar). */
  private activated = false;
  private refreshing: Promise<void> | null = null;
  /** Última conta vista pelo efeito (perfil atualizar não é troca). */
  private lastAccountKey: string | null | undefined = undefined;

  constructor() {
    // Toque na notificação com o app aberto: o mare-sw.js foca a
    // janela e pede a navegação; confirmamos pelo canal para ele não
    // recarregar a página. Rota externa nunca navega (mesma regra do
    // worker — defesa em profundidade).
    const onServiceWorkerMessage = (event: MessageEvent): void => {
      const data = event.data as { type?: string; url?: string } | null;
      if (!data || data.type !== 'mare:push-click') return;
      const route = internalRoute(data.url) ?? '/avisos';
      void this.router.navigateByUrl(route);
      event.ports[0]?.postMessage({ ok: true });
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage);
      this.destroyRef.onDestroy(() =>
        navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage),
      );
    }

    // Push chegou com o app aberto: o sino confere a contagem na hora
    // (o SignalR e o polling de 60s continuam como estavam).
    const messages = this.swPush.messages.subscribe(() =>
      this.notifications.refreshUnreadCount(true),
    );
    this.destroyRef.onDestroy(() => messages.unsubscribe());

    // O navegador trocou a assinatura (expiração/rotação): se estava
    // ligado para a conta atual, re-registra a nova — já havia opt-in
    // neste aparelho, não é permissão nova.
    const changes = this.swPush.pushSubscriptionChanges.subscribe((change) => {
      void this.handleSubscriptionChange(change.newSubscription);
    });
    this.destroyRef.onDestroy(() => changes.unsubscribe());

    // Permissão mexida nas configurações do navegador: reflete aqui.
    void this.watchPermission();

    // Login, logout e troca de conta.
    effect(() => {
      const authenticated = this.auth.isAuthenticated();
      const accountId = this.auth.user()?.id ?? null;
      untracked(() => void this.handleAuthChange(authenticated, accountId));
    });
  }

  /**
   * Confere o estado neste aparelho: suporte, permissão, config do
   * servidor e assinatura local. NÃO pede permissão — isso só no
   * toque de ligar. Chamado pelo interruptor ao aparecer na tela.
   */
  refresh(): Promise<void> {
    this.activated = true;
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Liga ou desliga a partir do toque no interruptor. */
  async setEnabled(enabled: boolean): Promise<void> {
    if (this.busy()) return;
    this.feedback.set(null);
    this.error.set(null);
    if (enabled) {
      await this.enable();
    } else {
      await this.disable();
    }
  }

  /**
   * Antes de sair da conta (App.logout chama e espera, com teto de
   * tempo aqui dentro): remove o registro do servidor mantendo a
   * assinatura local; se não conseguir, cancela a assinatura local
   * para o aviso da conta anterior não chegar neste aparelho.
   * Nunca lança — logout não pode travar por causa do push.
   */
  async beforeLogout(): Promise<void> {
    const marker = readMarker();
    if (!marker?.registered || !marker.endpoint) return;
    try {
      await firstValueFrom(
        this.http
          .delete<void>(this.baseUrl, {
            body: { endpoint: marker.endpoint },
            context: new HttpContext().set(SKIP_SESSION_EXPIRED_HANDLING, true),
          })
          .pipe(timeout(3_000)),
      );
      // Registro removido: assinatura local fica, pronta para
      // reassociar no próximo "ligar" (desta ou de outra conta).
      writeMarker({ endpoint: marker.endpoint, accountId: null, registered: false });
    } catch {
      await this.cancelLocalSubscription();
      clearMarker();
    }
    if (this.status() === 'on') this.status.set('off');
  }

  // ----- ligar / desligar -----

  private async enable(): Promise<void> {
    if (!this.auth.isAuthenticated()) {
      this.error.set('Entre na sua conta para ligar os avisos neste aparelho.');
      return;
    }
    const blocked = this.blockedStatus();
    if (blocked) {
      this.status.set(blocked);
      return;
    }
    this.busy.set(true);
    try {
      const config = await this.loadConfig();
      if (!config.enabled || !config.publicKey) {
        this.status.set('server-disabled');
        return;
      }
      if (currentPermission() === 'denied') {
        this.permission.set('denied');
        this.status.set('denied');
        return;
      }
      // É aqui que o navegador pede a permissão (toque do usuário).
      const subscription = await this.requestSubscription(config.publicKey);
      this.permission.set(currentPermission());
      if (currentPermission() === 'denied') {
        this.status.set('denied');
        return;
      }
      const request = subscriptionRequest(subscription);
      if (!request) {
        await this.cancelLocalSubscription();
        this.status.set('off');
        this.error.set(
          'O navegador criou uma assinatura incompleta. Tente ligar de novo; se continuar, reinicie o navegador.',
        );
        return;
      }
      try {
        await firstValueFrom(this.http.post<void>(this.baseUrl, request));
      } catch (err) {
        // Servidor recusou: desfaz a assinatura local para nunca
        // mostrar "ligado" sem registro de verdade.
        await this.cancelLocalSubscription();
        clearMarker();
        this.status.set('off');
        this.error.set(
          apiErrorMessage(
            err,
            'Não foi possível registrar este aparelho no servidor. Os avisos continuam desligados aqui.',
          ),
        );
        return;
      }
      const previous = readMarker();
      writeMarker({
        endpoint: subscription.endpoint,
        accountId: this.auth.user()?.id ?? null,
        registered: true,
      });
      this.currentSubscription = subscription;
      this.status.set('on');
      this.feedback.set('Avisos ligados neste aparelho.');
      // Assinatura antiga (outro endpoint) registrada antes: limpa.
      if (previous?.registered && previous.endpoint !== subscription.endpoint) {
        void this.deleteOnServer(previous.endpoint).catch(() => undefined);
      }
    } catch (err) {
      this.permission.set(currentPermission());
      if (currentPermission() === 'denied') {
        this.status.set('denied');
      } else {
        this.status.set('off');
        this.error.set(
          'O navegador não deixou assinar os avisos agora. Confira a permissão de notificações e tente de novo.',
        );
      }
      void err;
    } finally {
      this.busy.set(false);
    }
  }

  private async disable(): Promise<void> {
    const marker = readMarker();
    const endpoint = this.currentSubscription?.endpoint ?? marker?.endpoint ?? null;
    this.busy.set(true);
    try {
      if (endpoint) {
        try {
          await this.deleteOnServer(endpoint);
        } catch (err) {
          // Sem remover do servidor, continua ligado de verdade:
          // estado honesto e dá para tentar de novo.
          this.error.set(
            apiErrorMessage(
              err,
              'Não foi possível desligar no servidor agora. Os avisos continuam ligados neste aparelho.',
            ),
          );
          return;
        }
      }
      await this.cancelLocalSubscription();
      clearMarker();
      this.status.set('off');
      this.feedback.set('Avisos desligados neste aparelho.');
    } finally {
      this.busy.set(false);
    }
  }

  // ----- conferência de estado -----

  private async doRefresh(): Promise<void> {
    const blocked = this.blockedStatus();
    if (blocked) {
      this.status.set(blocked);
      return;
    }
    if (!this.auth.isAuthenticated()) {
      this.status.set('off');
      return;
    }
    if (this.status() !== 'on') this.status.set('loading');
    this.permission.set(currentPermission());
    try {
      const config = await this.loadConfig(true);
      const subscription = await this.localSubscription();
      this.currentSubscription = subscription;
      const marker = readMarker();
      const accountId = this.auth.user()?.id ?? null;
      const registeredHere =
        !!subscription &&
        !!marker?.registered &&
        marker.endpoint === subscription.endpoint &&
        marker.accountId === accountId;

      if (!config.enabled || !config.publicKey) {
        // Sem VAPID no servidor não chega aviso, mesmo com assinatura
        // antiga: interruptor desabilitado (dá para desligar/limpar).
        this.status.set(registeredHere ? 'on' : 'server-disabled');
        if (registeredHere) this.error.set(null);
        return;
      }
      if (currentPermission() === 'denied') {
        this.status.set('denied');
        return;
      }
      if (registeredHere) {
        this.status.set('on');
        return;
      }
      // Assinatura trocada pelo navegador desde o registro: o opt-in
      // continua valendo, então re-registra a nova na conta atual.
      if (
        subscription &&
        marker?.registered &&
        marker.accountId === accountId &&
        marker.endpoint !== subscription.endpoint
      ) {
        const request = subscriptionRequest(subscription);
        if (request) {
          await firstValueFrom(this.http.post<void>(this.baseUrl, request));
          writeMarker({ endpoint: subscription.endpoint, accountId, registered: true });
          void this.deleteOnServer(marker.endpoint).catch(() => undefined);
          this.status.set('on');
          return;
        }
      }
      this.status.set('off');
    } catch (err) {
      // Config/assinatura não conferiu (API fora, backend antigo sem
      // a rota, service worker sem responder): estado de erro com
      // "tentar de novo", sem afirmar ligado nem desligado.
      if (this.status() !== 'on') this.status.set('error');
      this.error.set(
        apiErrorMessage(err, 'Não foi possível conferir os avisos deste aparelho agora.'),
      );
    }
  }

  /**
   * Estados que impedem ligar antes de qualquer chamada: dev sem
   * service worker, página sem HTTPS, iPhone/iPad fora do PWA
   * instalado e navegador sem Push API.
   */
  private blockedStatus(): PushStatus | null {
    if (!environment.production) return 'dev';
    if (isIos() && !isStandalone()) return 'ios-install';
    if (!window.isSecureContext) return 'insecure';
    if (
      !this.swPush.isEnabled ||
      !('serviceWorker' in navigator) ||
      typeof (window as { PushManager?: unknown }).PushManager !== 'function' ||
      typeof (window as { Notification?: unknown }).Notification !== 'function'
    ) {
      return 'unsupported';
    }
    return null;
  }

  private async loadConfig(force = false): Promise<PushConfigResponse> {
    if (this.config && !force) return this.config;
    const config = await firstValueFrom(
      this.http.get<PushConfigResponse>(`${this.baseUrl}/config`),
    );
    this.config = {
      enabled: config?.enabled === true,
      publicKey: typeof config?.publicKey === 'string' && config.publicKey ? config.publicKey : null,
    };
    this.serverDisabled.set(!this.config.enabled || !this.config.publicKey);
    return this.config;
  }

  /** Assinatura local atual (null = nenhuma), com teto de espera. */
  private async localSubscription(): Promise<PushSubscription | null> {
    try {
      return await firstValueFrom(this.swPush.subscription.pipe(timeout(8_000)));
    } catch {
      return null;
    }
  }

  private async requestSubscription(publicKey: string): Promise<PushSubscription> {
    try {
      return await this.swPush.requestSubscription({ serverPublicKey: publicKey });
    } catch (err) {
      // Chave VAPID trocou no servidor: a assinatura antiga (outra
      // chave) impede assinar de novo. Cancela e tenta uma vez.
      const existing = await this.localSubscription();
      if (!existing || currentPermission() === 'denied') throw err;
      await existing.unsubscribe().catch(() => false);
      this.currentSubscription = null;
      return this.swPush.requestSubscription({ serverPublicKey: publicKey });
    }
  }

  private deleteOnServer(endpoint: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(this.baseUrl, { body: { endpoint } }));
  }

  /** Cancela a assinatura no navegador (best-effort, nunca lança). */
  private async cancelLocalSubscription(): Promise<void> {
    try {
      const subscription = this.currentSubscription ?? (await this.localSubscription());
      if (subscription) await subscription.unsubscribe();
    } catch {
      // Sem assinatura ou navegador recusou: o registro no servidor
      // (já removido ou prestes a expirar com 410) é o que manda.
    } finally {
      this.currentSubscription = null;
    }
  }

  private async handleSubscriptionChange(
    newSubscription: PushSubscription | null,
  ): Promise<void> {
    const marker = readMarker();
    const accountId = this.auth.user()?.id ?? null;
    if (!marker?.registered || marker.accountId !== accountId || !this.auth.isAuthenticated()) {
      return;
    }
    if (!newSubscription) {
      // Assinatura invalidada sem substituta: desligado de verdade.
      clearMarker();
      this.currentSubscription = null;
      if (this.status() === 'on') this.status.set('off');
      return;
    }
    if (newSubscription.endpoint === marker.endpoint) return;
    const request = subscriptionRequest(newSubscription);
    if (!request) return;
    try {
      await firstValueFrom(this.http.post<void>(this.baseUrl, request));
      writeMarker({ endpoint: newSubscription.endpoint, accountId, registered: true });
      this.currentSubscription = newSubscription;
      void this.deleteOnServer(marker.endpoint).catch(() => undefined);
    } catch {
      // A próxima abertura/conferência tenta de novo (doRefresh).
    }
  }

  private async handleAuthChange(authenticated: boolean, accountId: string | null): Promise<void> {
    const accountKey = authenticated ? (accountId ?? 'sem-id') : null;
    if (accountKey === this.lastAccountKey) return;
    this.lastAccountKey = accountKey;
    if (this.busy()) return;
    const marker = readMarker();
    if (!authenticated) {
      this.config = null;
      // Saída forçada/expirada com registro ativo: cancela a
      // assinatura local para o aviso não chegar deslogado. Logout
      // limpo já removeu o registro (registered=false) e mantém a
      // assinatura para religar rápido.
      if (marker?.registered) {
        await this.cancelLocalSubscription();
        clearMarker();
      }
      if (this.status() === 'on') this.status.set('off');
      return;
    }
    if (marker?.registered && marker.accountId && marker.accountId !== accountId) {
      // Troca de conta sem logout limpo: a assinatura local ainda
      // aponta para a conta anterior no servidor. Cancela aqui; ao
      // ligar de novo, nova assinatura é registrada (upsert).
      await this.cancelLocalSubscription();
      clearMarker();
      if (this.status() === 'on') this.status.set('off');
    }
    // Já logado com marcador ou interruptor já visto: confere o
    // estado (inclui re-registrar assinatura trocada). Sem isso, a
    // conferência espera o interruptor aparecer numa tela.
    if (this.activated || readMarker()) {
      await this.refresh();
    }
  }

  private async watchPermission(): Promise<void> {
    try {
      const status = await navigator.permissions.query({
        name: 'notifications' as PermissionName,
      });
      status.addEventListener('change', () => {
        this.permission.set(currentPermission());
        if (this.activated && this.auth.isAuthenticated()) void this.refresh();
      });
    } catch {
      // Navegador sem Permissions API para notificações: a
      // conferência ao abrir a tela continua valendo.
    }
  }
}

/** Payload do POST a partir da assinatura do navegador. */
function subscriptionRequest(subscription: PushSubscription): PushSubscriptionRequest | null {
  const json = subscription.toJSON();
  const p256dh = json.keys?.['p256dh'];
  const auth = json.keys?.['auth'];
  if (!subscription.endpoint || !p256dh || !auth) return null;
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh, auth },
    userAgent: navigator.userAgent ? navigator.userAgent.slice(0, 512) : null,
  };
}

function currentPermission(): NotificationPermission | null {
  return typeof (window as { Notification?: unknown }).Notification === 'function'
    ? Notification.permission
    : null;
}

function isIos(): boolean {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    // iPadOS se apresenta como Mac, mas tem toque.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

/**
 * Só rota interna do app — mesma regra do public/mare-sw.js.
 * URL externa, "//host", esquema e espaços/controles são recusados.
 */
function internalRoute(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const route = value.trim();
  if (!route.startsWith('/') || route.startsWith('//') || route.startsWith('/\\')) {
    return null;
  }
  if (/[\u0000-\u0020\\]/.test(route)) return null;
  try {
    const parsed = new URL(route, window.location.origin);
    if (parsed.origin !== window.location.origin) return null;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return null;
  }
}

function readMarker(): PushMarker | null {
  try {
    const raw = localStorage.getItem(MARKER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PushMarker>;
    if (typeof parsed.endpoint !== 'string' || !parsed.endpoint) return null;
    return {
      endpoint: parsed.endpoint,
      accountId: typeof parsed.accountId === 'string' ? parsed.accountId : null,
      registered: parsed.registered === true,
    };
  } catch {
    return null;
  }
}

function writeMarker(marker: PushMarker): void {
  try {
    localStorage.setItem(MARKER_KEY, JSON.stringify(marker));
  } catch {
    // Sem localStorage: o estado vale nesta sessão; ao reabrir, o
    // interruptor pede para ligar de novo (upsert reassocia).
  }
}

function clearMarker(): void {
  try {
    localStorage.removeItem(MARKER_KEY);
  } catch {
    // idem writeMarker
  }
}
