import { HttpClient, HttpParams } from '@angular/common/http';
import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Observable, filter, map, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  NotificationPreferencesResponse,
  NotificationsResponse,
  UnreadCountResponse,
} from '../shared/models';
import { AuthService } from './auth.service';
import { RealtimeService } from './realtime.service';

/**
 * Alertas da Maré — central de avisos da conta (/me/notifications,
 * sempre autenticado; o interceptor anexa o JWT). É a base interna
 * dos alertas: sino no header, página /avisos e preferências em
 * /conta. O push no celular (Web Push/VAPID) fica por cima disto,
 * em core/push.service.ts, respeitando as mesmas preferências.
 *
 * Contrato:
 * - GET /me/notifications?take=50 → { items, unreadCount }
 *   (recentes primeiro; abrir a lista NÃO marca nada como lido)
 * - GET /me/notifications/unread-count → { unreadCount }
 * - POST /me/notifications/{id}/read → { unreadCount }
 * - POST /me/notifications/read-all → { unreadCount: 0 }
 * - GET/PUT /me/notification-preferences
 *   → { coupons, movement, decisions, events, points, reservations, admin }
 *   (admin = avisos de administração, só conta admin recebe; o sino e
 *   o badge não distinguem categoria — aviso admin conta como os outros,
 *   pelo unreadCount do evento SignalR ou do polling de reserva)
 *
 * Badge do sino: com o tempo real conectado (core/realtime.service.ts),
 * aviso novo atualiza o badge na hora, pelo unreadCount do evento.
 * Sem conexão — ou para cobrir o que chegou com a aba fechada — segue
 * a rede de segurança de sempre, sem polling agressivo: atualiza ao
 * logar (e ao abrir o app já logado), ao navegar (com teto de 1x/15s),
 * ao abrir os menus do header (mesmo teto), quando a janela volta ao
 * foco / a aba volta a ficar visível e, de leve, a cada 60s só logado
 * e com a aba visível. Erro de rede não quebra o header: o badge
 * mantém o último valor conhecido (ou some, se nunca carregou).
 */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(RealtimeService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly baseUrl = `${environment.apiUrl}/me`;

  /** Não lidos conhecidos; null = ainda não carregou (badge escondido). */
  readonly unreadCount = signal<number | null>(null);
  /** Rótulo do badge com teto visual (99+); null = sem badge. */
  readonly unreadBadge = computed<string | null>(() => {
    const count = this.unreadCount();
    if (count === null || count <= 0) return null;
    return count > 99 ? '99+' : String(count);
  });

  private fetchedAt = 0;
  private fetching = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Logou (ou abriu já logado): busca a contagem e liga o intervalo
    // leve. Deslogou: badge some e o intervalo para.
    effect(() => {
      const authenticated = this.auth.isAuthenticated();
      untracked(() => {
        if (authenticated) {
          this.refreshUnreadCount(true);
          this.startInterval();
        } else {
          this.unreadCount.set(null);
          this.fetchedAt = 0;
          this.stopInterval();
        }
      });
    });

    // Tempo real: aviso novo traz o total de não lidos — badge na
    // hora, sem esperar o polling de 60s (que continua de reserva).
    // Se o evento vier sem a contagem, busca pela API.
    const realtime = this.realtime.notificationCreated$.subscribe((event) => {
      if (!this.auth.isAuthenticated()) return;
      if (event.unreadCount !== null) {
        this.fetchedAt = Date.now();
        this.noteUnreadCount(event.unreadCount);
      } else {
        this.refreshUnreadCount(true);
      }
    });

    // Navegar é um bom momento para conferir (teto no refresh).
    const navigation = this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => this.refreshUnreadCount());

    // Voltar para a aba/janela também.
    const onFocus = (): void => this.refreshUnreadCount();
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') this.refreshUnreadCount();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    this.destroyRef.onDestroy(() => {
      realtime.unsubscribe();
      navigation.unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      this.stopInterval();
    });
  }

  /**
   * Atualiza o badge buscando a contagem — no máximo 1x/15s
   * (force ignora o teto, ex.: logo depois de logar). Falha em
   * silêncio: badge é enfeite, não pode quebrar a navegação.
   */
  refreshUnreadCount(force = false): void {
    if (!this.auth.isAuthenticated() || this.fetching) return;
    if (!force && Date.now() - this.fetchedAt < 15_000) return;
    this.fetching = true;
    this.fetchedAt = Date.now();
    this.http.get<UnreadCountResponse>(`${this.baseUrl}/notifications/unread-count`).subscribe({
      next: (response) => {
        this.fetching = false;
        this.noteUnreadCount(response.unreadCount);
      },
      error: () => {
        // Mantém o último valor conhecido; a próxima navegação/foco tenta.
        this.fetching = false;
      },
    });
  }

  /** Lista os avisos recentes (não marca nada como lido). */
  list(take = 50): Observable<NotificationsResponse> {
    const params = new HttpParams().set('take', take);
    return this.http
      .get<NotificationsResponse>(`${this.baseUrl}/notifications`, { params })
      .pipe(
        tap((response) => {
          this.fetchedAt = Date.now();
          this.noteUnreadCount(response.unreadCount);
        }),
      );
  }

  /**
   * Marca um aviso como lido. Otimista no badge (se ele estava não
   * lido) e a resposta do servidor manda no valor final; em erro,
   * desfaz o otimismo e propaga para quem chamou decidir.
   */
  markRead(id: string, wasUnread = true): Observable<UnreadCountResponse> {
    const previous = this.unreadCount();
    if (wasUnread && previous !== null && previous > 0) {
      this.unreadCount.set(previous - 1);
    }
    return this.http
      .post<UnreadCountResponse>(`${this.baseUrl}/notifications/${id}/read`, {})
      .pipe(
        tap({
          next: (response) => this.noteUnreadCount(response.unreadCount),
          error: () => {
            if (wasUnread && previous !== null) this.unreadCount.set(previous);
          },
        }),
      );
  }

  /** Marca todos como lidos (otimista; erro desfaz e propaga). */
  markAllRead(): Observable<UnreadCountResponse> {
    const previous = this.unreadCount();
    this.unreadCount.set(0);
    return this.http
      .post<UnreadCountResponse>(`${this.baseUrl}/notifications/read-all`, {})
      .pipe(
        tap({
          next: (response) => this.noteUnreadCount(response.unreadCount),
          error: () => this.unreadCount.set(previous),
        }),
      );
  }

  getPreferences(): Observable<NotificationPreferencesResponse> {
    return this.http
      .get<NotificationPreferencesResponse>(`${this.baseUrl}/notification-preferences`)
      .pipe(map(normalizePreferences));
  }

  updatePreferences(
    preferences: NotificationPreferencesResponse,
  ): Observable<NotificationPreferencesResponse> {
    return this.http
      .put<NotificationPreferencesResponse>(
        `${this.baseUrl}/notification-preferences`,
        preferences,
      )
      .pipe(map(normalizePreferences));
  }

  private noteUnreadCount(count: number | null | undefined): void {
    if (typeof count === 'number' && Number.isFinite(count)) {
      this.unreadCount.set(Math.max(0, count));
    }
  }

  private startInterval(): void {
    if (this.intervalId !== null) return;
    this.intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') this.refreshUnreadCount(true);
    }, 60_000);
  }

  private stopInterval(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}

/**
 * API antiga (sem as categorias events/points/reservations/admin) não
 * manda o campo: o padrão é ligado, como as outras categorias, e o PUT
 * seguinte já leva os sete campos.
 */
function normalizePreferences(
  preferences: NotificationPreferencesResponse,
): NotificationPreferencesResponse {
  return {
    ...preferences,
    events: preferences.events ?? true,
    points: preferences.points ?? true,
    reservations: preferences.reservations ?? true,
    admin: preferences.admin ?? true,
  };
}
