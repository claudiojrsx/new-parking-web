import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { PlanId } from '../shared/plans.config';
import { SKIP_SESSION_EXPIRED_HANDLING } from './auth.interceptor';

/**
 * Pagamento de plano por Pix (Mercado Pago) — endpoints
 * /me/plan-payments (autenticados; o interceptor anexa o JWT).
 * Nenhuma chave do provedor mora no front: quem cria a cobrança,
 * confirma o pagamento e libera o plano é o backend.
 *
 * Contrato:
 * - GET /me/plan-payments/config → { enabled } — Pix ligado no
 *   servidor? Desligado (ou API antiga sem a rota), a página
 *   /planos mantém o CTA de WhatsApp de sempre.
 * - POST /me/plan-payments { plan } → cobrança criada, com QR
 *   (qrCodeBase64), copia-e-cola (qrCode) e validade. Plus/Pro são
 *   por local: placesCount diz quantos locais entraram no valor;
 *   Multi é por conta.
 * - GET /me/plan-payments/{id} → status ao vivo da cobrança;
 *   quando paid, planExpiresAtUtc traz a nova validade do plano.
 */

export type PlanPaymentStatus =
  | 'pending'
  | 'paid'
  | 'expired'
  | 'cancelled'
  | 'rejected'
  | 'refunded';

export interface PlanPaymentConfig {
  enabled: boolean;
}

/** Cobrança recém-criada (POST /me/plan-payments). */
export interface PlanPaymentCreated {
  id: string;
  plan: PlanId;
  amount: number;
  placesCount: number;
  status: PlanPaymentStatus;
  /** Pix copia-e-cola. */
  qrCode: string;
  /** PNG do QR em base64 (sem o prefixo data:). */
  qrCodeBase64: string;
  /** Página de pagamento do provedor, se houver. */
  ticketUrl?: string | null;
  expiresAtUtc: string;
  createdAtUtc: string;
}

/** Status ao vivo (GET /me/plan-payments/{id}). */
export interface PlanPaymentStatusResponse {
  id: string;
  plan: PlanId;
  amount: number;
  placesCount: number;
  status: PlanPaymentStatus;
  expiresAtUtc: string;
  paidAtUtc?: string | null;
  /** Nova validade do plano quando o pagamento confirma. */
  planExpiresAtUtc?: string | null;
}

@Injectable({ providedIn: 'root' })
export class PlanPaymentService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/me/plan-payments`;

  /**
   * Pix de planos ligado no servidor? Consulta pública da página
   * /planos: um 401 aqui nunca desloga nem joga a pessoa para o
   * login — no máximo a página cai para o CTA de WhatsApp.
   */
  config(): Observable<PlanPaymentConfig> {
    return this.http.get<PlanPaymentConfig>(`${this.baseUrl}/config`, {
      context: new HttpContext().set(SKIP_SESSION_EXPIRED_HANDLING, true),
    });
  }

  /** Cria a cobrança Pix do plano para a conta logada. */
  create(plan: PlanId): Observable<PlanPaymentCreated> {
    return this.http.post<PlanPaymentCreated>(this.baseUrl, { plan });
  }

  /** Status atual de uma cobrança da conta logada. */
  status(id: string): Observable<PlanPaymentStatusResponse> {
    return this.http.get<PlanPaymentStatusResponse>(`${this.baseUrl}/${id}`);
  }
}
