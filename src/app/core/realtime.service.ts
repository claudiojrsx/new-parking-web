import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import type { HubConnection, IRetryPolicy } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';

/**
 * Tempo real da Maré (SignalR) — melhoria, nunca requisito.
 *
 * Contrato com o backend (fixo): hub em `/hubs/realtime`, na origem
 * da API (`${apiUrl}/hubs/realtime`). Em dev o `apiUrl` é vazio e o
 * proxy.conf.json repassa com `ws: true` (no PWA local, o
 * tools/serve-pwa.mjs repassa o upgrade de WebSocket). Em produção no
 * combo Cloudflare Pages + Render o `apiUrl` é o domínio do Render,
 * então a negociação e o WebSocket são cross-origin: a API precisa
 * liberar a origem do front no CORS também para o hub (a negociação
 * manda o header Authorization e dispara preflight). A autenticação
 * vai no padrão do SignalR: `accessTokenFactory` devolve o JWT atual
 * e a biblioteca o manda como `access_token` na query da
 * negociação/WebSocket (WebSocket não aceita header Authorization no
 * navegador) — só no hub; nas chamadas REST o token vai no header,
 * pelo interceptor.
 *
 * Eventos do servidor (só para a conta dona da conexão):
 * - `notificationCreated` { notificationId, category, title, unreadCount }
 * - `reservationChanged`  { reservationId, placeId, status }
 * - `pointsChanged`       { balance }
 * - `menuOrderChanged`    { orderId, placeId, status } (comanda digital;
 *   ouvido de forma defensiva — se o backend ainda não emite, as
 *   telas de pedidos se viram com o aviso genérico + polling leve)
 *
 * Comportamento:
 * - Conecta só logado; desloga, desconecta; troca de conta/token,
 *   reconecta já com o token novo (eventos da conexão antiga são
 *   ignorados, mesmo se ela ainda estiver fechando).
 * - Caiu a conexão já estabelecida: reconexão automática com backoff
 *   (0s, 2s, 5s, 10s, 30s e depois 60s), sem toast e sem indicador —
 *   nada na tela muda por causa de reconexão.
 * - Nem chegou a conectar (backend fora do ar, rede): tenta de novo
 *   com o mesmo backoff, em silêncio. A biblioteca só reconecta
 *   sozinha depois da primeira conexão; a primeira tentativa é
 *   responsabilidade daqui.
 * - Erro de autenticação/negociação recusada (400/401/403/404 na
 *   negociação — token inválido/expirado ou hub ainda não publicado
 *   no backend): para de tentar para ESTE token, sem loop infinito.
 *   Só volta a tentar com token novo (entrar de novo) ou ao recarregar
 *   a página. Sem conexão, o app funciona como antes: sino pelo
 *   polling leve de 60s, páginas recarregando ao navegar/focar.
 * - A biblioteca (@microsoft/signalr) é carregada sob demanda, só
 *   quando há login: quem só navega na busca pública não baixa o
 *   chunk do tempo real no bundle inicial.
 *
 * Quem consome: sino/página de avisos (notifications.service.ts e
 * features/notifications), saldo de pontos (points.service.ts e
 * /meus-pontos) e as telas de reservas (minhas, do dono e o badge de
 * pendentes em Meus locais) assinam os observables abaixo e
 * recarregam em silêncio — o payload é só o gatilho (e, no sino e no
 * saldo, o valor novo já vem nele).
 */

/** Aviso novo na conta; unreadCount é o total de não lidos já atualizado. */
export interface NotificationCreatedEvent {
  notificationId: string | null;
  category: string | null;
  title: string | null;
  /** Null se o servidor não mandou: quem consome busca a contagem. */
  unreadCount: number | null;
}

/** Reserva criada/decidida/cancelada (vale para visitante e dono). */
export interface ReservationChangedEvent {
  reservationId: string | null;
  placeId: string | null;
  status: string | null;
}

/** Saldo de pontos mudou (ganho por cupom usado ou gasto em recompensa). */
export interface PointsChangedEvent {
  /** Null se o servidor não mandou: quem consome busca o saldo. */
  balance: number | null;
}

/** Backoff das tentativas (ms): rápido no começo, depois 1x/minuto. */
/** Pedido da comanda criado/decidido (vale para cliente e dono). */
export interface MenuOrderChangedEvent {
  orderId: string | null;
  placeId: string | null;
  status: string | null;
}

const RETRY_DELAYS_MS = [0, 2_000, 5_000, 10_000, 30_000, 60_000];

type SignalRModule = typeof import('@microsoft/signalr');

@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly notificationCreatedSubject = new Subject<NotificationCreatedEvent>();
  private readonly reservationChangedSubject = new Subject<ReservationChangedEvent>();
  private readonly pointsChangedSubject = new Subject<PointsChangedEvent>();
  private readonly menuOrderChangedSubject = new Subject<MenuOrderChangedEvent>();

  readonly notificationCreated$: Observable<NotificationCreatedEvent> =
    this.notificationCreatedSubject.asObservable();
  readonly reservationChanged$: Observable<ReservationChangedEvent> =
    this.reservationChangedSubject.asObservable();
  readonly pointsChanged$: Observable<PointsChangedEvent> =
    this.pointsChangedSubject.asObservable();
  readonly menuOrderChanged$: Observable<MenuOrderChangedEvent> =
    this.menuOrderChangedSubject.asObservable();

  private readonly connectedSignal = signal(false);
  /** Conectado agora? Só para diagnóstico/futuro — a UI não mostra nada. */
  readonly connected = this.connectedSignal.asReadonly();

  /** Token que a conexão atual (ou a próxima tentativa) representa. */
  private desiredToken: string | null = null;
  /** Invalida callbacks de conexões antigas a cada troca de token. */
  private generation = 0;
  private connection: HubConnection | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Tentativas seguidas sem conectar (zera ao conectar/trocar token). */
  private failedAttempts = 0;
  /** Token recusado na negociação: não tentar de novo com ele. */
  private blockedToken: string | null = null;
  private modulePromise: Promise<SignalRModule> | null = null;

  constructor() {
    // Login, logout e troca de conta/token passam todos por aqui:
    // o signal do token muda e a conexão acompanha.
    effect(() => {
      const token = this.auth.currentToken();
      untracked(() => this.onTokenChanged(token));
    });

    this.destroyRef.onDestroy(() => {
      this.generation++;
      this.desiredToken = null;
      this.clearRetryTimer();
      this.stopCurrentConnection();
    });
  }

  private onTokenChanged(token: string | null): void {
    if (token === this.desiredToken) return;
    this.desiredToken = token;
    this.generation++;
    this.failedAttempts = 0;
    if (this.blockedToken !== token) this.blockedToken = null;
    this.clearRetryTimer();
    this.stopCurrentConnection();
    this.connectedSignal.set(false);

    if (token && token !== this.blockedToken) {
      void this.start(this.generation, token);
    }
  }

  private async start(generation: number, token: string): Promise<void> {
    let connection: HubConnection;
    try {
      const signalR = await this.loadModule();
      if (!this.isCurrent(generation, token)) return;
      connection = this.buildConnection(signalR, generation, token);
    } catch {
      // Nem o chunk carregou (offline na primeira vez?): mesma
      // política de uma falha de rede — tenta de novo com backoff.
      this.scheduleRetry(generation, token);
      return;
    }

    this.connection = connection;
    try {
      await connection.start();
    } catch (error) {
      if (!this.isCurrent(generation, token)) return;
      if (this.connection === connection) this.connection = null;
      this.connectedSignal.set(false);
      if (isNegotiationRefused(error)) {
        // Token recusado ou hub inexistente: insistir só geraria
        // loop de 401 no servidor. Para até o token mudar.
        this.blockedToken = token;
        return;
      }
      this.scheduleRetry(generation, token);
      return;
    }

    if (!this.isCurrent(generation, token)) {
      // Deslogou/trocou de conta enquanto conectava: fecha já.
      void connection.stop().catch(() => undefined);
      return;
    }
    this.failedAttempts = 0;
    this.connectedSignal.set(true);
  }

  private buildConnection(
    signalR: SignalRModule,
    generation: number,
    token: string,
  ): HubConnection {
    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${environment.apiUrl}/hubs/realtime`, {
        // Padrão SignalR: o JWT atual vai como access_token na query
        // da negociação e do WebSocket.
        accessTokenFactory: () => this.auth.token ?? '',
      })
      .withAutomaticReconnect(reconnectPolicy)
      // Silêncio no console: reconectar é rotina, não erro da tela.
      .configureLogging(signalR.LogLevel.None)
      .build();

    // Os handlers conferem a geração: evento de conexão antiga
    // (conta anterior ainda fechando) nunca chega à UI da nova.
    connection.on('notificationCreated', (payload: unknown) => {
      if (!this.isCurrent(generation, token)) return;
      this.notificationCreatedSubject.next(normalizeNotificationCreated(payload));
    });
    connection.on('reservationChanged', (payload: unknown) => {
      if (!this.isCurrent(generation, token)) return;
      this.reservationChangedSubject.next(normalizeReservationChanged(payload));
    });
    connection.on('pointsChanged', (payload: unknown) => {
      if (!this.isCurrent(generation, token)) return;
      this.pointsChangedSubject.next(normalizePointsChanged(payload));
    });
    connection.on('menuOrderChanged', (payload: unknown) => {
      if (!this.isCurrent(generation, token)) return;
      this.menuOrderChangedSubject.next(normalizeMenuOrderChanged(payload));
    });

    connection.onreconnecting(() => {
      if (this.isCurrent(generation, token)) this.connectedSignal.set(false);
    });
    connection.onreconnected(() => {
      if (!this.isCurrent(generation, token)) return;
      this.failedAttempts = 0;
      this.connectedSignal.set(true);
    });
    connection.onclose((error) => {
      if (!this.isCurrent(generation, token)) return;
      if (this.connection === connection) this.connection = null;
      this.connectedSignal.set(false);
      if (error && isNegotiationRefused(error)) {
        // A reconexão esbarrou em autenticação (ex.: token expirou
        // com a aba aberta): para, sem loop. O polling do sino e a
        // navegação seguem como rede de segurança.
        this.blockedToken = token;
        return;
      }
      // Fechou sem ser logout/troca de conta (servidor reiniciou e a
      // reconexão automática desistiu, rede caiu de vez...): volta a
      // tentar com backoff enquanto estiver logado.
      this.scheduleRetry(generation, token);
    });

    return connection;
  }

  private scheduleRetry(generation: number, token: string): void {
    if (!this.isCurrent(generation, token) || token === this.blockedToken) return;
    this.clearRetryTimer();
    // Primeira nova tentativa em 2s (o 0s da lista é da reconexão de
    // uma conexão que já estava de pé e caiu por um instante).
    const delay =
      RETRY_DELAYS_MS[Math.min(this.failedAttempts + 1, RETRY_DELAYS_MS.length - 1)];
    this.failedAttempts++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.isCurrent(generation, token)) void this.start(generation, token);
    }, delay);
  }

  private stopCurrentConnection(): void {
    const connection = this.connection;
    this.connection = null;
    if (connection) void connection.stop().catch(() => undefined);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private isCurrent(generation: number, token: string): boolean {
    return generation === this.generation && token === this.desiredToken;
  }

  private loadModule(): Promise<SignalRModule> {
    this.modulePromise ??= import('@microsoft/signalr').catch((error: unknown) => {
      // Falha de chunk não pode ficar cacheada para sempre.
      this.modulePromise = null;
      throw error;
    });
    return this.modulePromise;
  }
}

/**
 * Reconexão de conexão já estabelecida: mesmo backoff das primeiras
 * tentativas, repetindo 60s enquanto estiver logado — exceto erro de
 * autenticação/negociação recusada, que encerra na hora (null).
 */
const reconnectPolicy: IRetryPolicy = {
  nextRetryDelayInMilliseconds: (retryContext) => {
    if (isNegotiationRefused(retryContext.retryReason)) return null;
    const index = Math.min(retryContext.previousRetryCount, RETRY_DELAYS_MS.length - 1);
    return RETRY_DELAYS_MS[index];
  },
};

/**
 * A negociação foi recusada de um jeito que repetir não resolve?
 * 401/403 = token inválido/expirado/sem permissão; 404 = hub ainda
 * não publicado nesse backend; 400 = pedido recusado pelo servidor.
 * Rede fora do ar, 502/503 de proxy e timeout NÃO entram aqui: esses
 * são transitórios e o backoff cuida deles.
 */
function isNegotiationRefused(error: unknown): boolean {
  const statusCode = httpStatusCodeOf(error);
  if (statusCode !== null) return [400, 401, 403, 404].includes(statusCode);
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b(400|401|403|404)\b|unauthorized|forbidden/i.test(message);
}

/** Status HTTP do erro do SignalR (HttpError.statusCode), se houver. */
function httpStatusCodeOf(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as Record<string, unknown>;
  if (typeof record['statusCode'] === 'number') return record['statusCode'];
  // AggregateErrors: o status pode estar num erro interno.
  const inner = record['innerErrors'];
  if (Array.isArray(inner)) {
    for (const item of inner) {
      const statusCode = httpStatusCodeOf(item);
      if (statusCode !== null) return statusCode;
    }
  }
  return null;
}

/*
 * Normalização defensiva dos payloads: o contrato é camelCase (o
 * padrão do SignalR), mas aceitar também PascalCase custa pouco e
 * evita sino/saldo parados se o backend mudar a serialização.
 * Campo ausente ou de tipo errado vira null — quem consome decide
 * (buscar o valor pela API ou só recarregar a tela).
 */

function normalizeNotificationCreated(payload: unknown): NotificationCreatedEvent {
  const record = asRecord(payload);
  return {
    notificationId: textField(record, 'notificationId'),
    category: textField(record, 'category'),
    title: textField(record, 'title'),
    unreadCount: numberField(record, 'unreadCount'),
  };
}

function normalizeReservationChanged(payload: unknown): ReservationChangedEvent {
  const record = asRecord(payload);
  return {
    reservationId: textField(record, 'reservationId'),
    placeId: textField(record, 'placeId'),
    status: textField(record, 'status'),
  };
}

function normalizePointsChanged(payload: unknown): PointsChangedEvent {
  return { balance: numberField(asRecord(payload), 'balance') };
}

function normalizeMenuOrderChanged(payload: unknown): MenuOrderChangedEvent {
  const record = asRecord(payload);
  return {
    orderId: textField(record, 'orderId'),
    placeId: textField(record, 'placeId'),
    status: textField(record, 'status'),
  };
}

function asRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object'
    ? (payload as Record<string, unknown>)
    : {};
}

function textField(record: Record<string, unknown>, name: string): string | null {
  const value = record[name] ?? record[pascalCase(name)];
  return typeof value === 'string' && value !== '' ? value : null;
}

function numberField(record: Record<string, unknown>, name: string): number | null {
  const value = record[name] ?? record[pascalCase(name)];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function pascalCase(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}
