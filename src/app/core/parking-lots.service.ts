import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AvailabilityResponse,
  ModerateReviewRequest,
  OwnerMetricsSummaryResponse,
  ParkingLotReviewsResponse,
  ReviewResponse,
  ParkingLotMetricsResponse,
  ParkingLotResponse,
  TransferPlaceRequest,
  TransferPlaceResponse,
  UpdateAvailabilityRequest,
  UpdateLiveStatusRequest,
  UpsertParkingLotRequest,
} from '../shared/models';

@Injectable({ providedIn: 'root' })
export class ParkingLotsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/parking-lots`;

  listMine(): Observable<ParkingLotResponse[]> {
    return this.http.get<ParkingLotResponse[]>(this.baseUrl);
  }

  getById(id: string): Observable<ParkingLotResponse> {
    return this.http.get<ParkingLotResponse>(`${this.baseUrl}/${id}`);
  }

  create(request: UpsertParkingLotRequest): Observable<ParkingLotResponse> {
    return this.http.post<ParkingLotResponse>(this.baseUrl, request);
  }

  update(id: string, request: UpsertParkingLotRequest): Observable<ParkingLotResponse> {
    return this.http.put<ParkingLotResponse>(`${this.baseUrl}/${id}`, request);
  }

  /**
   * Reenvia um local recusado para aprovação
   * (POST /parking-lots/{id}/submit-review): volta a "aguardando
   * aprovação" e sai da busca até a administração decidir de novo.
   */
  submitReview(id: string): Observable<ParkingLotResponse> {
    return this.http.post<ParkingLotResponse>(`${this.baseUrl}/${id}/submit-review`, {});
  }

  /**
   * Transfere o local para outra conta dona existente, pelo e-mail
   * (POST /parking-lots/{id}/transfer; confirmEmail repete o e-mail).
   * Sai da conta de quem transfere na hora.
   */
  transfer(id: string, request: TransferPlaceRequest): Observable<TransferPlaceResponse> {
    return this.http.post<TransferPlaceResponse>(`${this.baseUrl}/${id}/transfer`, request);
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  updateAvailability(id: string, request: UpdateAvailabilityRequest): Observable<AvailabilityResponse> {
    return this.http.patch<AvailabilityResponse>(`${this.baseUrl}/${id}/availability`, request);
  }

  /**
   * Controle rápido do movimento agora (tipos que não são estacionamento). A resposta pode
   * trazer o local inteiro ou só os campos de movimento — o chamador
   * mescla o que vier sobre o estado atual.
   */
  updateLiveStatus(
    id: string,
    request: UpdateLiveStatusRequest,
  ): Observable<Partial<ParkingLotResponse>> {
    return this.http.patch<Partial<ParkingLotResponse>>(
      `${this.baseUrl}/${id}/live-status`,
      request,
    );
  }

  /**
   * Adiciona fotos ao fim da galeria (uma ou várias; JPEG, PNG ou WebP,
   * até 5 MB cada, no máximo 8 no total). A primeira da galeria é a capa.
   */
  uploadPhotos(id: string, files: File[]): Observable<ParkingLotResponse> {
    const formData = new FormData();
    for (const file of files) formData.append('files', file);
    // Sem header Content-Type: o HttpClient/navegador define o
    // multipart/form-data com o boundary correto.
    return this.http.post<ParkingLotResponse>(`${this.baseUrl}/${id}/photos`, formData);
  }

  /** Remove uma foto da galeria; se era a capa, a próxima assume. */
  deletePhoto(id: string, photoId: string): Observable<ParkingLotResponse> {
    return this.http.delete<ParkingLotResponse>(`${this.baseUrl}/${id}/photos/${photoId}`);
  }

  /** Reordena a galeria (ids de todas as fotos; a primeira vira a capa). */
  reorderPhotos(id: string, photoIds: string[]): Observable<ParkingLotResponse> {
    return this.http.put<ParkingLotResponse>(`${this.baseUrl}/${id}/photos/order`, { photoIds });
  }

  /** Atalho legado da API: remove só a capa (usado p/ capa antiga sem galeria). */
  removeCoverPhoto(id: string): Observable<ParkingLotResponse> {
    return this.http.delete<ParkingLotResponse>(`${this.baseUrl}/${id}/photo`);
  }

  /** Métricas de todos os locais do dono (days: 7 ou 30). */
  metricsSummary(days: number): Observable<OwnerMetricsSummaryResponse> {
    return this.http.get<OwnerMetricsSummaryResponse>(
      `${this.baseUrl}/metrics/summary?days=${days}`,
    );
  }

  /** Métricas de um local do dono (days: 7 ou 30). */
  lotMetrics(id: string, days: number): Observable<ParkingLotMetricsResponse> {
    return this.http.get<ParkingLotMetricsResponse>(
      `${this.baseUrl}/${id}/metrics?days=${days}`,
    );
  }

  /** Avaliações do lote do dono, incluindo ocultas (moderação). */
  lotReviews(id: string, page: number, pageSize: number): Observable<ParkingLotReviewsResponse> {
    return this.http.get<ParkingLotReviewsResponse>(
      `${this.baseUrl}/${id}/reviews?page=${page}&pageSize=${pageSize}`,
    );
  }

  /** Ocultar/reexibir e/ou responder uma avaliação (moderação do dono). */
  moderateReview(
    id: string,
    reviewId: string,
    request: ModerateReviewRequest,
  ): Observable<ReviewResponse> {
    return this.http.patch<ReviewResponse>(`${this.baseUrl}/${id}/reviews/${reviewId}`, request);
  }

}
