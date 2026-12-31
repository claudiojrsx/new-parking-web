import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AvatarResponse,
  ChangePasswordRequest,
  CouponStatusResponse,
  DeleteMeRequest,
  FavoriteResponse,
  MeResponse,
  MyReviewResponse,
  OwnerRequestRequest,
  UpdateMeRequest,
  UpdateMyReviewRequest,
} from '../shared/models';

/**
 * Conta do visitante/dono — endpoints /me (sempre autenticados; o
 * interceptor anexa o JWT). Uma conta só: quem só visita guarda
 * cupons/favoritos/avaliações, quem tem local também gerencia os locais.
 *
 * Contrato:
 * - GET /me, PATCH /me {name} (perfil/login trazem avatarUrl),
 *   POST /me/avatar (multipart, campo `file`, JPEG/PNG/WebP até 5 MB;
 *   responde o perfil ou { avatarUrl } — os dois formatos valem),
 *   DELETE /me/avatar (remove a foto), POST /me/owner-request
 *   {establishmentName, placeType, city, phone} (pedir acesso de dono;
 *   400 se já pending/approved), POST /me/change-password,
 *   DELETE /me {password, confirmDeletePlaces} (409 {error, placesCount}
 *   se houver locais sem confirmação), GET /me/export (JSON)
 * - GET /me/favorites, PUT/DELETE /me/favorites/{id},
 *   POST /me/favorites/merge {parkingLotIds} → lista final
 * - GET /me/coupons (formato de status dos cupons),
 *   POST /me/coupons/merge {deviceToken}
 * - GET /me/reviews, PATCH/DELETE /me/reviews/{id},
 *   POST /me/reviews/merge {deviceToken}
 *
 * Os merges ligam à conta o que foi feito anônimo neste aparelho
 * (favoritos pelos ids; cupons/avaliações pelo token do aparelho, do
 * qual o servidor só guarda o hash). São idempotentes: repetir não
 * duplica nada.
 */
@Injectable({ providedIn: 'root' })
export class AccountService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/me`;

  // ----- perfil -----

  getMe(): Observable<MeResponse> {
    return this.http.get<MeResponse>(this.baseUrl);
  }

  /**
   * Pede acesso de dono (visitante virando dono, ou reenvio depois de
   * recusa). Devolve o perfil atualizado, já com a solicitação em
   * análise (ownerAccessStatus pending).
   */
  requestOwnerAccess(request: OwnerRequestRequest): Observable<MeResponse> {
    return this.http.post<MeResponse>(`${this.baseUrl}/owner-request`, request);
  }

  updateName(name: string): Observable<MeResponse> {
    const request: UpdateMeRequest = { name: name.trim() };
    return this.http.patch<MeResponse>(this.baseUrl, request);
  }

  /**
   * Envia a foto de perfil (multipart, campo `file`). A resposta pode
   * ser o perfil inteiro ou só `{ avatarUrl }`: quem chama trata os
   * dois formatos. Sem header Content-Type: o navegador define o
   * multipart/form-data com o boundary correto.
   */
  uploadAvatar(file: File): Observable<MeResponse | AvatarResponse> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<MeResponse | AvatarResponse>(`${this.baseUrl}/avatar`, formData);
  }

  /** Remove a foto de perfil (volta para as iniciais do nome). */
  removeAvatar(): Observable<MeResponse | AvatarResponse | null> {
    return this.http.delete<MeResponse | AvatarResponse | null>(`${this.baseUrl}/avatar`);
  }

  changePassword(request: ChangePasswordRequest): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/change-password`, request);
  }

  deleteAccount(request: DeleteMeRequest): Observable<unknown> {
    return this.http.delete(this.baseUrl, { body: request });
  }

  /** Exportação dos dados da conta (JSON cru, para baixar como arquivo). */
  exportData(): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/export`, { responseType: 'blob' });
  }

  // ----- favoritos -----

  listFavorites(): Observable<FavoriteResponse[]> {
    return this.http.get<FavoriteResponse[]>(`${this.baseUrl}/favorites`);
  }

  addFavorite(parkingLotId: string): Observable<unknown> {
    return this.http.put(`${this.baseUrl}/favorites/${parkingLotId}`, {});
  }

  removeFavorite(parkingLotId: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/favorites/${parkingLotId}`);
  }

  /** Junta os favoritos do aparelho aos da conta; devolve a lista final. */
  mergeFavorites(parkingLotIds: string[]): Observable<FavoriteResponse[]> {
    return this.http.post<FavoriteResponse[]>(`${this.baseUrl}/favorites/merge`, {
      parkingLotIds,
    });
  }

  // ----- cupons -----

  /** Cupons ligados à conta, no mesmo formato de status do aparelho. */
  listMyCoupons(): Observable<CouponStatusResponse[]> {
    return this.http.get<CouponStatusResponse[]>(`${this.baseUrl}/coupons`);
  }

  /** Liga à conta os cupons pegos anônimo neste aparelho. */
  mergeCoupons(deviceToken: string): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/coupons/merge`, { deviceToken });
  }

  // ----- avaliações -----

  listMyReviews(): Observable<MyReviewResponse[]> {
    return this.http.get<MyReviewResponse[]>(`${this.baseUrl}/reviews`);
  }

  updateMyReview(id: string, request: UpdateMyReviewRequest): Observable<MyReviewResponse> {
    return this.http.patch<MyReviewResponse>(`${this.baseUrl}/reviews/${id}`, request);
  }

  deleteMyReview(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/reviews/${id}`);
  }

  /** Liga à conta as avaliações feitas anônimo neste aparelho. */
  mergeReviews(deviceToken: string): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/reviews/merge`, { deviceToken });
  }
}
