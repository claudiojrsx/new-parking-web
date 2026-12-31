import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  PlaceEventResponse,
  PublicPlaceEventsResponse,
  UpsertPlaceEventRequest,
} from '../shared/models';

/**
 * Agenda de eventos e happy hour (qualquer tipo de local).
 *
 * Dono (autenticado, o interceptor anexa o token):
 * GET/POST /parking-lots/{id}/events e PUT/DELETE
 * .../events/{eventId}. Pausar/ativar é o PUT completo com isActive
 * invertido (não há endpoint de toggle).
 *
 * Público (sem login): GET /public/parking-lots/{id}/events devolve
 * as ocorrências dos próximos 14 dias já expandidas (semanal vira
 * data), no fuso America/Sao_Paulo. Busca/detalhe/by-ids trazem só
 * hasEvents/eventCount/todayEvent para o selo do card.
 *
 * Todas as chamadas saem da apiUrl do environment (vazia em dev, com
 * proxy local; domínio do Render em produção), como o resto do front.
 */
@Injectable({ providedIn: 'root' })
export class EventsService {
  private readonly http = inject(HttpClient);
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;

  /** Eventos do local na visão do dono (ativos e pausados). */
  list(parkingLotId: string): Observable<PlaceEventResponse[]> {
    return this.http.get<PlaceEventResponse[]>(
      `${this.ownerBaseUrl}/${parkingLotId}/events`,
    );
  }

  create(
    parkingLotId: string,
    request: UpsertPlaceEventRequest,
  ): Observable<PlaceEventResponse> {
    return this.http.post<PlaceEventResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/events`,
      request,
    );
  }

  update(
    parkingLotId: string,
    eventId: string,
    request: UpsertPlaceEventRequest,
  ): Observable<PlaceEventResponse> {
    return this.http.put<PlaceEventResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/events/${eventId}`,
      request,
    );
  }

  /** Envia/troca o banner do evento (multipart campo "file"). */
  uploadImage(
    parkingLotId: string,
    eventId: string,
    file: File,
  ): Observable<PlaceEventResponse> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<PlaceEventResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/events/${eventId}/image`,
      form,
    );
  }

  /** Remove o banner do evento (idempotente no servidor). */
  removeImage(
    parkingLotId: string,
    eventId: string,
  ): Observable<PlaceEventResponse> {
    return this.http.delete<PlaceEventResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/events/${eventId}/image`,
    );
  }

  delete(parkingLotId: string, eventId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${parkingLotId}/events/${eventId}`,
    );
  }

  /** Agenda pública do local: ocorrências dos próximos 14 dias. */
  listPublic(parkingLotId: string): Observable<PublicPlaceEventsResponse> {
    return this.http.get<PublicPlaceEventsResponse>(
      `${this.publicBaseUrl}/${parkingLotId}/events`,
    );
  }
}
