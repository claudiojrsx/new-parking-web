import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CreateMenuOrderRequest,
  MenuOrder,
  MenuOrderCodeResponse,
  MenuOrderSettings,
  MenuOrderStatus,
  MenuOrderTable,
  MenuOrderTableTokenResponse,
  MenuOrderValidation,
  MenuOrderValidationMode,
  MenuOrderingInfo,
  PixMode,
} from '../shared/menu-orders';

/** Ações do dono sobre um pedido (trecho final da rota). */
export type OwnerMenuOrderAction = 'accept' | 'ready' | 'deliver' | 'reject' | 'cancel';

/**
 * Comanda digital: pedido pelo cardápio com validação no local.
 *
 * Dono (autenticado; ligar/configurar é recurso do plano Pro):
 * - GET|PUT /parking-lots/{id}/menu-orders/settings
 *   { enabled, validationMode: 'code'|'tableQr'|'both', codeValidHours?,
 *     pixMode: 'off'|'optional'|'required', pixReceiverName?,
 *     pixReceiverCity?, pixKey? (omitido preserva a cadastrada),
 *     clearPixKey? }
 *   → settings + hasCode + codeExpiresAtUtc + hasPixKey + pixKeyMasked
 *   (código e chave em si nunca voltam na leitura).
 * - POST .../settings/code/regenerate → { code, codeExpiresAtUtc }
 *   (mostrar uma vez; o código anterior para de valer).
 * - Mesas: GET|POST|PUT|DELETE /parking-lots/{id}/menu-order-tables
 *   e POST /{tableId}/regenerate-token → { table, token, orderUrlPath }
 *   (o QR antigo da mesa para de valer). O link do QR é
 *   /local/{id}?mesa={token}.
 * - GET /parking-lots/{id}/menu-orders?status=&date=YYYY-MM-DD
 * - POST .../menu-orders/{orderId}/accept|ready|deliver|reject{reason}
 *   |cancel{reason?} → pedido atualizado.
 * - Pagamento do dono: POST .../menu-orders/{orderId}/payment/confirm
 *   (confirma o recebimento do Pix), .../payment/refund-manual
 *   (registra que estornou na mão) e
 *   .../menu-orders/{orderId}/split/{partId}/confirm (confirma uma
 *   parte da divisão) → pedido atualizado.
 *
 * Cliente (logado — o interceptor anexa o JWT nas rotas públicas de
 * escrita da comanda; ver core/auth.interceptor.ts):
 * - GET /public/parking-lots/{id}/menu-ordering
 *   → { enabled, validationMode, unavailableReason?, tablesEnabled,
 *       pixMode }
 *   (leitura pública: quem não entrou ainda vê que dá para pedir).
 * - POST .../menu-ordering/validate { code? | tableToken? }
 *   → { validUntilUtc, tableName? }.
 * - POST /public/parking-lots/{id}/menu-orders
 *   { items: [{ menuItemId, quantity, note?, optionIds? }], note?,
 *     paymentChoice: 'pix'|'payAtPlace' } → pedido (com pixPayload
 *   quando Pix).
 * - GET /me/menu-orders; POST /me/menu-orders/{id}/cancel
 *   (cancelar só antes do aceite).
 * - Pagamento do cliente: POST /me/menu-orders/{id}/payment/claim-paid
 *   ("já paguei" — o local confirma), POST /me/menu-orders/{id}/split
 *   { people } (divide em partes iguais, cada uma com seu Pix) e
 *   POST /me/menu-orders/{id}/split/{partId}/claim-paid.
 *
 * As listas aceitam tanto array puro quanto { items } na resposta —
 * normalizado aqui para as telas não precisarem saber.
 */
@Injectable({ providedIn: 'root' })
export class MenuOrdersService {
  private readonly http = inject(HttpClient);
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;
  private readonly meBaseUrl = `${environment.apiUrl}/me`;
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;

  // ----- cliente -----

  /** A comanda está ligada neste local? (leitura pública, sem login) */
  getOrderingInfo(placeId: string): Observable<MenuOrderingInfo> {
    return this.http.get<MenuOrderingInfo>(
      `${this.publicBaseUrl}/${placeId}/menu-ordering`,
    );
  }

  /** Valida presença no local pelo código digitado ou pelo QR da mesa. */
  validate(
    placeId: string,
    proof: { code?: string; tableToken?: string },
  ): Observable<MenuOrderValidation> {
    return this.http.post<MenuOrderValidation>(
      `${this.publicBaseUrl}/${placeId}/menu-ordering/validate`,
      proof,
    );
  }

  /** Envia o pedido (exige login + validação vigente no servidor). */
  createOrder(placeId: string, request: CreateMenuOrderRequest): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(
      `${this.publicBaseUrl}/${placeId}/menu-orders`,
      request,
    );
  }

  /** Meus pedidos (ativos e histórico, como o servidor ordenar). */
  listMine(): Observable<MenuOrder[]> {
    return this.http
      .get<MenuOrder[] | { items: MenuOrder[] }>(`${this.meBaseUrl}/menu-orders`)
      .pipe(map(normalizeList));
  }

  /** Cancelar o próprio pedido (só antes de o local aceitar). */
  cancelMine(orderId: string): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(`${this.meBaseUrl}/menu-orders/${orderId}/cancel`, {});
  }

  /** "Já paguei" do Pix do pedido inteiro; o local confirma o recebimento. */
  claimPaidMine(orderId: string): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(
      `${this.meBaseUrl}/menu-orders/${orderId}/payment/claim-paid`,
      {},
    );
  }

  /** Divide a conta em N partes iguais, cada uma com seu Pix. */
  splitMine(orderId: string, people: number): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(`${this.meBaseUrl}/menu-orders/${orderId}/split`, {
      people,
    });
  }

  /** "Já paguei" de uma parte da divisão. */
  claimSplitPartMine(orderId: string, partId: string): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(
      `${this.meBaseUrl}/menu-orders/${orderId}/split/${partId}/claim-paid`,
      {},
    );
  }

  // ----- dono: configuração -----

  getSettings(placeId: string): Observable<MenuOrderSettings> {
    return this.http.get<MenuOrderSettings>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/settings`,
    );
  }

  updateSettings(
    placeId: string,
    request: {
      enabled: boolean;
      validationMode: MenuOrderValidationMode;
      codeValidHours?: number;
      pixMode: PixMode;
      pixReceiverName?: string | null;
      pixReceiverCity?: string | null;
      /** Omitido preserva a chave cadastrada; só manda quando digitada. */
      pixKey?: string;
      /** true remove a chave cadastrada. */
      clearPixKey?: boolean;
    },
  ): Observable<MenuOrderSettings> {
    return this.http.put<MenuOrderSettings>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/settings`,
      request,
    );
  }

  /** Gera/troca o código do local; o valor só volta nesta resposta. */
  regenerateCode(placeId: string): Observable<MenuOrderCodeResponse> {
    return this.http.post<MenuOrderCodeResponse>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/settings/code/regenerate`,
      {},
    );
  }

  // ----- dono: mesas -----

  listTables(placeId: string): Observable<MenuOrderTable[]> {
    return this.http
      .get<MenuOrderTable[] | { items: MenuOrderTable[] }>(
        `${this.ownerBaseUrl}/${placeId}/menu-order-tables`,
      )
      .pipe(map(normalizeList));
  }

  createTable(placeId: string, name: string): Observable<MenuOrderTable> {
    return this.http.post<MenuOrderTable>(
      `${this.ownerBaseUrl}/${placeId}/menu-order-tables`,
      { name },
    );
  }

  renameTable(placeId: string, tableId: string, name: string): Observable<MenuOrderTable> {
    return this.http.put<MenuOrderTable>(
      `${this.ownerBaseUrl}/${placeId}/menu-order-tables/${tableId}`,
      { name },
    );
  }

  deleteTable(placeId: string, tableId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${placeId}/menu-order-tables/${tableId}`,
    );
  }

  /** Troca o token da mesa: o QR impresso antigo para de valer. */
  regenerateTableToken(
    placeId: string,
    tableId: string,
  ): Observable<MenuOrderTableTokenResponse> {
    return this.http.post<MenuOrderTableTokenResponse>(
      `${this.ownerBaseUrl}/${placeId}/menu-order-tables/${tableId}/regenerate-token`,
      {},
    );
  }

  // ----- dono: fila -----

  listForPlace(
    placeId: string,
    status: MenuOrderStatus | '',
    date: string,
  ): Observable<MenuOrder[]> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    if (date) params = params.set('date', date);
    return this.http
      .get<MenuOrder[] | { items: MenuOrder[] }>(
        `${this.ownerBaseUrl}/${placeId}/menu-orders`,
        { params },
      )
      .pipe(map(normalizeList));
  }

  /**
   * Decisão do dono sobre um pedido. reject exige reason; cancel
   * aceita reason opcional; as demais vão sem corpo útil.
   */
  ownerAction(
    placeId: string,
    orderId: string,
    action: OwnerMenuOrderAction,
    reason?: string,
  ): Observable<MenuOrder> {
    const body =
      action === 'reject' || (action === 'cancel' && reason)
        ? { reason: reason ?? '' }
        : {};
    return this.http.post<MenuOrder>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/${orderId}/${action}`,
      body,
    );
  }

  /** Dono confirma que o Pix do pedido caiu na conta. */
  confirmPayment(placeId: string, orderId: string): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/${orderId}/payment/confirm`,
      {},
    );
  }

  /** Dono registra que estornou o Pix na mão (refundPending). */
  refundManual(placeId: string, orderId: string): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/${orderId}/payment/refund-manual`,
      {},
    );
  }

  /** Dono confirma o recebimento de uma parte da divisão. */
  confirmSplitPart(placeId: string, orderId: string, partId: string): Observable<MenuOrder> {
    return this.http.post<MenuOrder>(
      `${this.ownerBaseUrl}/${placeId}/menu-orders/${orderId}/split/${partId}/confirm`,
      {},
    );
  }
}

/** Array puro ou { items }: devolve sempre o array. */
function normalizeList<T>(response: T[] | { items: T[] }): T[] {
  if (Array.isArray(response)) return response;
  return response?.items ?? [];
}
