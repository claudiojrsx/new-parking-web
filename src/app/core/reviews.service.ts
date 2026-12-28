import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  ParkingLotReviewsResponse,
  ReviewResponse,
  UpsertReviewRequest,
} from '../shared/models';

const REVIEWER_TOKEN_KEY = 'parking.reviewerToken';
const REVIEWER_NAME_KEY = 'parking.reviewerName';

/**
 * Avaliações do visitante (conta opcional): uma por aparelho por
 * local. O token aleatório do aparelho fica no localStorage e vai nas
 * escritas; o servidor grava só o hash SHA-256 dele — nunca o token,
 * nunca IP/user-agent. Reenviar com o mesmo token atualiza a própria
 * avaliação; apagar a própria usa o header X-Reviewer-Token.
 * Logado, o interceptor anexa o JWT só nestas escritas públicas e a
 * avaliação nasce ligada à conta (ver AccountService p/ /me/reviews).
 */
@Injectable({ providedIn: 'root' })
export class ReviewsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/public/parking-lots`;

  /** Token aleatório deste aparelho (gerado uma vez e guardado). */
  reviewerToken(): string {
    try {
      const existing = localStorage.getItem(REVIEWER_TOKEN_KEY);
      if (existing && existing.length >= 16) return existing;
      const token = this.randomToken();
      localStorage.setItem(REVIEWER_TOKEN_KEY, token);
      return token;
    } catch {
      // localStorage indisponível (modo privado antigo): token de sessão.
      return this.randomToken();
    }
  }

  /** Nome de exibição usado da última vez, para pré-preencher o formulário. */
  rememberedName(): string {
    try {
      return localStorage.getItem(REVIEWER_NAME_KEY) ?? '';
    } catch {
      return '';
    }
  }

  rememberName(name: string): void {
    try {
      localStorage.setItem(REVIEWER_NAME_KEY, name.trim());
    } catch {
      // Sem localStorage: segue sem lembrar.
    }
  }

  /** Avaliações visíveis + média/distribuição (paginado, recentes primeiro). */
  list(lotId: string, page: number, pageSize: number): Observable<ParkingLotReviewsResponse> {
    return this.http.get<ParkingLotReviewsResponse>(
      `${this.baseUrl}/${lotId}/reviews?page=${page}&pageSize=${pageSize}`,
    );
  }

  /** Publica ou atualiza a avaliação deste aparelho (201 na 1ª vez, 200 editando). */
  upsert(
    lotId: string,
    rating: number,
    authorName: string,
    comment: string | null,
  ): Observable<ReviewResponse> {
    const request: UpsertReviewRequest = {
      rating,
      authorName: authorName.trim(),
      comment: comment?.trim() ? comment.trim() : null,
      reviewerToken: this.reviewerToken(),
    };
    return this.http.post<ReviewResponse>(`${this.baseUrl}/${lotId}/reviews`, request);
  }

  /** A avaliação deste aparelho; 404 se ainda não avaliou. */
  mine(lotId: string): Observable<ReviewResponse> {
    return this.http.get<ReviewResponse>(`${this.baseUrl}/${lotId}/reviews/mine`, {
      headers: this.tokenHeader(),
    });
  }

  /** Apaga a avaliação deste aparelho. */
  deleteMine(lotId: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${lotId}/reviews/mine`, {
      headers: this.tokenHeader(),
    });
  }

  private tokenHeader(): HttpHeaders {
    return new HttpHeaders({ 'X-Reviewer-Token': this.reviewerToken() });
  }

  private randomToken(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
}
