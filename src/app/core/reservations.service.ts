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
import { Observable, filter, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CreateReservationRequest,
  OwnerReservationPeriod,
  OwnerReservationsResponse,
  ReservationResponse,
  ReservationSettingsRequest,
  ReservationSettingsResponse,
  ReservationStatus,
  ReservationsResponse,
  RescheduleReservationRequest,
} from '../shared/models';
import { AccountSyncService } from './account-sync.service';
import { AuthService } from './auth.service';
import { RealtimeService } from './realtime.service';

/** Ações do dono sobre um pedido (trecho final da rota). */
export type OwnerReservationAction =
  | 'confirm'
  | 'reject'
  | 'cancel'
  | 'complete'
  | 'no-show';

/**
 * Reserva de mesa e vaga.
 *
 * Visitante (logado — reserva exige conta):
 * - POST /public/parking-lots/{id}/reservations → 201 com a reserva
 *   (o interceptor anexa o JWT nessa rota pública; ver
 *   core/auth.interceptor.ts). Erros { error } em pt-BR: desligado,
 *   lotado no horário, fora do horário de funcionamento, validação.
 * - GET /me/reservations → { items } (próximas e histórico).
 * - POST /me/reservations/{id}/cancel → reserva atualizada.
 *
 * Dono (autenticado):
 * - GET /parking-lots/{id}/reservations?status=&date=YYYY-MM-DD
 *   → { items } com visitorEmail (só o dono do local).
 * - PUT /parking-lots/{id}/reservations/settings { enabled, capacity,
 *   studioBookingEnabled?, studioAutoConfirm?, slotStepMinutes?,
 *   minLeadMinutes? } → { reservationsEnabled, reservationCapacity,
 *   studioBookingEnabled, studioAutoConfirm, slotStepMinutes,
 *   minLeadMinutes } (os de estúdio só na API nova).
 * - POST /parking-lots/{id}/reservations/{reservationId}/
 *   confirm|reject{reason}|cancel{reason?}|complete|no-show
 *   → reserva atualizada.
 * - GET /me/owner-reservations?placeId=&status=&period=today|
 *   upcoming|past|all&search= → { items, pendingCount, places }
 *   (central de reservas de todos os locais do dono; pendingCount e
 *   places globais, sem seguir os filtros). API antiga sem a rota
 *   responde 404 e a tela mostra o estado honesto.
 * - POST /parking-lots/{id}/reservations/{reservationId}/reschedule
 *   { startsAtUtc, professionalId? } → reserva reagendada (estúdio).
 *   Pedir com serviço/profissional é o mesmo POST público, com
 *   serviceId/professionalId opcionais no corpo.
 *
 * Todas as chamadas saem da apiUrl do environment (vazia em dev, com
 * proxy local; domínio do Render em produção), como o resto do front.
 */
@Injectable({ providedIn: 'root' })
export class ReservationsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly realtime = inject(RealtimeService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /**
   * Pendentes de todos os locais (badge do menu "Reservas
   * recebidas"); null = ainda não carregou/sem local (badge some).
   * Atualiza ao logar com local, ao navegar (teto 1x/15s), quando o
   * tempo real avisa reserva mudada e quando a central recarrega —
   * sem polling. Falha (inclusive 404 de API antiga) mantém o
   * último valor conhecido, sem quebrar o header.
   */
  readonly ownerPendingCount = signal<number | null>(null);
  readonly ownerPendingBadge = computed<string | null>(() => {
    const count = this.ownerPendingCount();
    if (count === null || count <= 0) return null;
    return count > 99 ? '99+' : String(count);
  });
  private pendingFetchedAt = 0;
  private pendingFetching = false;
  private pendingRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;
  private readonly meBaseUrl = `${environment.apiUrl}/me`;
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;

  constructor() {
    // Logou e tem local (ou o perfil chegou confirmando): busca o
    // badge. Deslogou/sem local: badge some.
    effect(() => {
      const show = this.auth.isAuthenticated() && this.accountSync.hasPlaces();
      untracked(() => {
        if (show) this.refreshOwnerPendingCount(true);
        else {
          this.ownerPendingCount.set(null);
          this.pendingFetchedAt = 0;
        }
      });
    });
    // Navegar confere de leve (teto no refresh).
    const navigation = this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => this.refreshOwnerPendingCount());
    // Reserva nova/decidida em qualquer local: badge na hora
    // (rajada agrupada num refresh só).
    const realtime = this.realtime.reservationChanged$.subscribe(() => {
      if (!this.auth.isAuthenticated() || !this.accountSync.hasPlaces()) return;
      if (this.pendingRefreshTimer) return;
      this.pendingRefreshTimer = setTimeout(() => {
        this.pendingRefreshTimer = null;
        this.refreshOwnerPendingCount(true);
      }, 300);
    });
    this.destroyRef.onDestroy(() => {
      navigation.unsubscribe();
      realtime.unsubscribe();
      if (this.pendingRefreshTimer) clearTimeout(this.pendingRefreshTimer);
    });
  }

  /**
   * Central do dono: reservas de todos os locais dele, com filtros
   * opcionais. A resposta também alimenta o badge de pendentes.
   */
  listOwner(filters: {
    placeId?: string;
    status?: ReservationStatus | '';
    period?: OwnerReservationPeriod;
    search?: string;
  }): Observable<OwnerReservationsResponse> {
    let params = new HttpParams();
    if (filters.placeId) params = params.set('placeId', filters.placeId);
    if (filters.status) params = params.set('status', filters.status);
    if (filters.period) params = params.set('period', filters.period);
    if (filters.search?.trim()) params = params.set('search', filters.search.trim());
    return this.http
      .get<OwnerReservationsResponse>(`${this.meBaseUrl}/owner-reservations`, { params })
      .pipe(tap((response) => this.noteOwnerPendingCount(response.pendingCount)));
  }

  /** Registra o total de pendentes vindo de uma resposta da central. */
  noteOwnerPendingCount(count: number | null | undefined): void {
    if (typeof count === 'number' && Number.isFinite(count)) {
      this.pendingFetchedAt = Date.now();
      this.ownerPendingCount.set(Math.max(0, count));
    }
  }

  /**
   * Atualiza o badge buscando só o contador (period=today traz
   * poucos itens e o pendingCount global) — no máximo 1x/15s, salvo
   * force. Só quem tem local; falha em silêncio.
   */
  refreshOwnerPendingCount(force = false): void {
    if (!this.auth.isAuthenticated() || !this.accountSync.hasPlaces()) return;
    if (this.pendingFetching) return;
    if (!force && Date.now() - this.pendingFetchedAt < 15_000) return;
    this.pendingFetching = true;
    this.pendingFetchedAt = Date.now();
    this.listOwner({ period: 'today' }).subscribe({
      next: () => {
        this.pendingFetching = false;
      },
      error: () => {
        this.pendingFetching = false;
      },
    });
  }

  /** Pedir reserva num local (exige login; nasce aguardando o local). */
  create(placeId: string, request: CreateReservationRequest): Observable<ReservationResponse> {
    return this.http.post<ReservationResponse>(
      `${this.publicBaseUrl}/${placeId}/reservations`,
      request,
    );
  }

  /** Minhas reservas (próximas e histórico, como o servidor ordenar). */
  listMine(): Observable<ReservationsResponse> {
    return this.http.get<ReservationsResponse>(`${this.meBaseUrl}/reservations`);
  }

  /** Cancelar a própria reserva (aguardando/confirmada, futura). */
  cancelMine(reservationId: string): Observable<ReservationResponse> {
    return this.http.post<ReservationResponse>(
      `${this.meBaseUrl}/reservations/${reservationId}/cancel`,
      {},
    );
  }

  /** Reservas do local na visão do dono, com filtro opcional. */
  listForPlace(
    placeId: string,
    status: ReservationStatus | '',
    date: string,
  ): Observable<ReservationsResponse> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    if (date) params = params.set('date', date);
    return this.http.get<ReservationsResponse>(
      `${this.ownerBaseUrl}/${placeId}/reservations`,
      { params },
    );
  }

  /**
   * Liga/desliga as reservas do local, define a capacidade e, no
   * estúdio, os parâmetros da agenda (campos opcionais do request).
   */
  updateSettings(
    placeId: string,
    request: ReservationSettingsRequest,
  ): Observable<ReservationSettingsResponse> {
    return this.http.put<ReservationSettingsResponse>(
      `${this.ownerBaseUrl}/${placeId}/reservations/settings`,
      request,
    );
  }

  /** Reagendar um pedido do estúdio para outro horário da grade. */
  reschedule(
    placeId: string,
    reservationId: string,
    request: RescheduleReservationRequest,
  ): Observable<ReservationResponse> {
    return this.http.post<ReservationResponse>(
      `${this.ownerBaseUrl}/${placeId}/reservations/${reservationId}/reschedule`,
      request,
    );
  }

  /**
   * Decisão do dono sobre um pedido. reject exige reason; cancel
   * aceita reason opcional; as demais vão sem corpo útil.
   */
  ownerAction(
    placeId: string,
    reservationId: string,
    action: OwnerReservationAction,
    reason?: string,
  ): Observable<ReservationResponse> {
    const body =
      action === 'reject' || (action === 'cancel' && reason)
        ? { reason: reason ?? '' }
        : {};
    return this.http.post<ReservationResponse>(
      `${this.ownerBaseUrl}/${placeId}/reservations/${reservationId}/${action}`,
      body,
    );
  }
}
