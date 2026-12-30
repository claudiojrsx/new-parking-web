import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CreateReservationRequest,
  ReservationResponse,
  ReservationSettingsRequest,
  ReservationSettingsResponse,
  ReservationStatus,
  ReservationsResponse,
  RescheduleReservationRequest,
} from '../shared/models';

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
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;
  private readonly meBaseUrl = `${environment.apiUrl}/me`;
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;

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
