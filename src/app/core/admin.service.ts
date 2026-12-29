import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AdminApproveAllResponse,
  AdminOwnerRequestResponse,
  AdminPlaceResponse,
  AdminSummaryResponse,
  AdminUserResponse,
  ApprovalStatus,
  OwnerRequestStatusFilter,
  UpdateUserPlanRequest,
} from '../shared/models';

/**
 * Painel da administração (/admin-api — só conta isAdmin; a API
 * responde 403 para qualquer outra, e o interceptor já anexa o JWT
 * porque não é rota pública nem de autenticação).
 *
 * Contrato:
 * - GET /admin-api/summary
 * - GET /admin-api/places?status=&search=, GET /admin-api/places/{id}
 * - POST /admin-api/places/{id}/approve | /reject {reason} |
 *   /suspend {reason} | /reactivate
 * - GET /admin-api/users?search= (cada conta com plan/planExpiresAtUtc)
 * - PUT /admin-api/users/{id}/plan {plan, planExpiresAtUtc}
 *   (troca manual do plano — ativação pela equipe; validade null =
 *   sem validade)
 * - POST /admin-api/users/{id}/block | /unblock
 * - POST /admin-api/users/{id}/delete {confirmEmail} (irreversível;
 *   o servidor confere o e-mail e recusa excluir admin/a si mesmo)
 * - GET /admin-api/owner-requests?status=pending|approved|rejected
 *   (omitido = pending), POST .../owner-requests/{userId}/approve |
 *   /reject {reason} (motivo obrigatório)
 * - POST /admin-api/places/approve-all e
 *   POST /admin-api/owner-requests/approve-all → aprovação em lote
 *   da fila pendente: { approvedCount, failedCount, remainingCount,
 *   message } (remainingCount > 0 = restou item aguardando)
 */
@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/admin-api`;

  /**
   * Filas aguardando análise (badge do menu Administração = locais
   * pendentes + solicitações de dono pendentes). Atualizado sem
   * polling: ao entrar como admin, ao abrir o menu (com teto de
   * 1x/min) e depois de cada decisão no painel.
   */
  readonly pendingPlacesCount = signal<number | null>(null);
  readonly pendingOwnerRequestsCount = signal<number | null>(null);
  readonly pendingCount = computed<number | null>(() => {
    const places = this.pendingPlacesCount();
    const owners = this.pendingOwnerRequestsCount();
    if (places === null && owners === null) return null;
    return (places ?? 0) + (owners ?? 0);
  });
  private pendingFetchedAt = 0;

  summary(): Observable<AdminSummaryResponse> {
    return this.http.get<AdminSummaryResponse>(`${this.baseUrl}/summary`).pipe(
      tap((summary) => {
        this.notePending(summary.placesByStatus?.pending);
        // API antiga sem o campo: fila de donos não existe = zero.
        this.notePendingOwnerRequests(summary.pendingOwnerRequests ?? 0);
      }),
    );
  }

  places(status?: ApprovalStatus | '', search?: string): Observable<AdminPlaceResponse[]> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    if (search?.trim()) params = params.set('search', search.trim());
    return this.http.get<AdminPlaceResponse[]>(`${this.baseUrl}/places`, { params });
  }

  place(id: string): Observable<AdminPlaceResponse> {
    return this.http.get<AdminPlaceResponse>(`${this.baseUrl}/places/${id}`);
  }

  approve(id: string): Observable<AdminPlaceResponse> {
    return this.http.post<AdminPlaceResponse>(`${this.baseUrl}/places/${id}/approve`, {});
  }

  /** Aprova de uma vez todos os locais aguardando aprovação. */
  approveAllPlaces(): Observable<AdminApproveAllResponse> {
    return this.http.post<AdminApproveAllResponse>(`${this.baseUrl}/places/approve-all`, {});
  }

  reject(id: string, reason: string): Observable<AdminPlaceResponse> {
    return this.http.post<AdminPlaceResponse>(`${this.baseUrl}/places/${id}/reject`, {
      reason: reason.trim(),
    });
  }

  suspend(id: string, reason: string): Observable<AdminPlaceResponse> {
    return this.http.post<AdminPlaceResponse>(`${this.baseUrl}/places/${id}/suspend`, {
      reason: reason.trim() || null,
    });
  }

  reactivate(id: string): Observable<AdminPlaceResponse> {
    return this.http.post<AdminPlaceResponse>(`${this.baseUrl}/places/${id}/reactivate`, {});
  }

  users(search?: string): Observable<AdminUserResponse[]> {
    let params = new HttpParams();
    if (search?.trim()) params = params.set('search', search.trim());
    return this.http.get<AdminUserResponse[]>(`${this.baseUrl}/users`, { params });
  }

  /** Troca o plano da conta (ativação manual pela equipe). */
  updateUserPlan(id: string, request: UpdateUserPlanRequest): Observable<AdminUserResponse> {
    return this.http.put<AdminUserResponse>(`${this.baseUrl}/users/${id}/plan`, request);
  }

  blockUser(id: string): Observable<AdminUserResponse> {
    return this.http.post<AdminUserResponse>(`${this.baseUrl}/users/${id}/block`, {});
  }

  unblockUser(id: string): Observable<AdminUserResponse> {
    return this.http.post<AdminUserResponse>(`${this.baseUrl}/users/${id}/unblock`, {});
  }

  /**
   * Exclui a conta do usuário (irreversível). O e-mail digitado vai
   * junto e o servidor confere antes de apagar qualquer coisa.
   */
  deleteUser(id: string, confirmEmail: string): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/users/${id}/delete`, {
      confirmEmail: confirmEmail.trim(),
    });
  }

  // ----- solicitações de dono -----

  ownerRequests(
    status: OwnerRequestStatusFilter = 'pending',
  ): Observable<AdminOwnerRequestResponse[]> {
    const params = new HttpParams().set('status', status);
    return this.http.get<AdminOwnerRequestResponse[]>(`${this.baseUrl}/owner-requests`, {
      params,
    });
  }

  approveOwnerRequest(userId: string): Observable<AdminOwnerRequestResponse> {
    return this.http.post<AdminOwnerRequestResponse>(
      `${this.baseUrl}/owner-requests/${userId}/approve`,
      {},
    );
  }

  /** Aprova de uma vez todas as solicitações de dono pendentes. */
  approveAllOwnerRequests(): Observable<AdminApproveAllResponse> {
    return this.http.post<AdminApproveAllResponse>(
      `${this.baseUrl}/owner-requests/approve-all`,
      {},
    );
  }

  rejectOwnerRequest(
    userId: string,
    reason: string,
  ): Observable<AdminOwnerRequestResponse> {
    return this.http.post<AdminOwnerRequestResponse>(
      `${this.baseUrl}/owner-requests/${userId}/reject`,
      { reason: reason.trim() },
    );
  }

  /** Registra a fila de locais conhecida (summary/fila) p/ o badge. */
  notePending(count: number | null | undefined): void {
    if (typeof count === 'number' && Number.isFinite(count)) {
      this.pendingPlacesCount.set(Math.max(0, count));
      this.pendingFetchedAt = Date.now();
    }
  }

  /** Registra a fila de solicitações de dono conhecida p/ o badge. */
  notePendingOwnerRequests(count: number | null | undefined): void {
    if (typeof count === 'number' && Number.isFinite(count)) {
      this.pendingOwnerRequestsCount.set(Math.max(0, count));
      this.pendingFetchedAt = Date.now();
    }
  }

  /**
   * Atualiza o badge do menu buscando o summary — no máximo 1x/min
   * (force ignora o teto, ex.: depois de decidir no painel). Falha em
   * silêncio: badge é enfeite, não pode quebrar a navegação.
   */
  refreshPendingCount(force = false): void {
    if (!force && Date.now() - this.pendingFetchedAt < 60_000) return;
    this.pendingFetchedAt = Date.now();
    this.summary().subscribe({ error: () => undefined });
  }
}
