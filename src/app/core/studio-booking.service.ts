import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CreateStudioBlockRequest,
  StudioBlockResponse,
  StudioBookingResponse,
  StudioBookingSlotsResponse,
  StudioProfessionalResponse,
  UpdateStudioWorkingHoursRequest,
  UpsertStudioProfessionalRequest,
} from '../shared/models';

/**
 * Agenda de verdade do estúdio de beleza (recurso Pro).
 *
 * Público (sem login):
 * - GET /public/parking-lots/{id}/studio-booking → serviços,
 *   profissionais e se a agenda está ligada (unavailableReason diz
 *   por que não). API antiga responde 404: a tela degrada para a
 *   reserva genérica.
 * - GET .../studio-booking/slots?serviceIds=id1,id2&professionalId=&date=
 *   → horários livres do dia para 1..N serviços (duração somada;
 *   professionalId omitido = qualquer um que atenda todos).
 * O agendamento em si é o POST de reserva de sempre, com
 * serviceIds/professionalId (core/reservations.service.ts).
 *
 * Dono (autenticado):
 * - GET/POST /parking-lots/{id}/studio-professionals,
 *   PUT/DELETE /{professionalId}, PUT /{professionalId}/working-hours
 *   ({ days: [] } limpa e volta ao horário do local).
 * - GET/POST /parking-lots/{id}/studio-blocks, DELETE /{blockId}.
 * Ligar/desligar e os parâmetros da grade vão no PUT de settings das
 * reservas (studioBookingEnabled/studioAutoConfirm/slotStepMinutes/
 * minLeadMinutes), também no reservations.service.ts.
 */
@Injectable({ providedIn: 'root' })
export class StudioBookingService {
  private readonly http = inject(HttpClient);
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;

  // ----- público -----

  /** Configuração pública da agenda (serviços/profissionais/ligada?). */
  getPublicBooking(placeId: string): Observable<StudioBookingResponse> {
    return this.http.get<StudioBookingResponse>(
      `${this.publicBaseUrl}/${placeId}/studio-booking`,
    );
  }

  /**
   * Horários livres de um dia para 1..N serviços (duração somada);
   * professionalId null = qualquer um que atenda todos.
   */
  getSlots(
    placeId: string,
    serviceIds: string[],
    professionalId: string | null,
    date: string,
  ): Observable<StudioBookingSlotsResponse> {
    let params = new HttpParams()
      .set('serviceIds', serviceIds.join(','))
      .set('date', date);
    if (professionalId) params = params.set('professionalId', professionalId);
    return this.http.get<StudioBookingSlotsResponse>(
      `${this.publicBaseUrl}/${placeId}/studio-booking/slots`,
      { params },
    );
  }

  // ----- dono: profissionais -----

  listProfessionals(placeId: string): Observable<StudioProfessionalResponse[]> {
    return this.http
      .get<StudioProfessionalResponse[] | { items: StudioProfessionalResponse[] }>(
        `${this.ownerBaseUrl}/${placeId}/studio-professionals`,
      )
      .pipe(map(asList));
  }

  createProfessional(
    placeId: string,
    request: UpsertStudioProfessionalRequest,
  ): Observable<StudioProfessionalResponse> {
    return this.http.post<StudioProfessionalResponse>(
      `${this.ownerBaseUrl}/${placeId}/studio-professionals`,
      request,
    );
  }

  updateProfessional(
    placeId: string,
    professionalId: string,
    request: UpsertStudioProfessionalRequest,
  ): Observable<StudioProfessionalResponse> {
    return this.http.put<StudioProfessionalResponse>(
      `${this.ownerBaseUrl}/${placeId}/studio-professionals/${professionalId}`,
      request,
    );
  }

  deleteProfessional(placeId: string, professionalId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${placeId}/studio-professionals/${professionalId}`,
    );
  }

  /** Jornada semanal; days vazio = usar o horário do local. */
  updateWorkingHours(
    placeId: string,
    professionalId: string,
    request: UpdateStudioWorkingHoursRequest,
  ): Observable<StudioProfessionalResponse> {
    return this.http.put<StudioProfessionalResponse>(
      `${this.ownerBaseUrl}/${placeId}/studio-professionals/${professionalId}/working-hours`,
      request,
    );
  }

  // ----- dono: bloqueios -----

  listBlocks(placeId: string): Observable<StudioBlockResponse[]> {
    return this.http
      .get<StudioBlockResponse[] | { items: StudioBlockResponse[] }>(
        `${this.ownerBaseUrl}/${placeId}/studio-blocks`,
      )
      .pipe(map(asList));
  }

  createBlock(
    placeId: string,
    request: CreateStudioBlockRequest,
  ): Observable<StudioBlockResponse> {
    return this.http.post<StudioBlockResponse>(
      `${this.ownerBaseUrl}/${placeId}/studio-blocks`,
      request,
    );
  }

  deleteBlock(placeId: string, blockId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${placeId}/studio-blocks/${blockId}`,
    );
  }
}

/** Lista pura ou { items }: os dois formatos viram lista (degrada sem quebrar). */
function asList<T>(response: T[] | { items: T[] } | null | undefined): T[] {
  if (Array.isArray(response)) return response;
  return response?.items ?? [];
}
