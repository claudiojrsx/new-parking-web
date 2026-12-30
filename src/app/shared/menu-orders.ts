import { Component, input } from '@angular/core';
import { PlaceType } from './place-type';

/**
 * Comanda digital (pedido pelo cardápio com validação no local).
 *
 * Tipos e rótulos compartilhados entre o detalhe público (carrinho),
 * a tela do dono (fila + configuração) e Meus pedidos. O contrato com
 * a API está documentado em core/menu-orders.service.ts.
 *
 * Regras da v1: sem pagamento pelo app (a conta fecha no local),
 * item com preço 0 ("Consultar") não entra no carrinho e pedir exige
 * login + validação de presença (código do local e/ou QR da mesa).
 */

/** Tipos que podem ligar a comanda (comida e bebida). */
export const MENU_ORDERING_TYPES: PlaceType[] = [
  'beachKiosk',
  'bar',
  'pizzeria',
  'cafe',
  'iceCreamShop',
];

export function isMenuOrderingType(
  type: PlaceType | null | undefined,
): boolean {
  return type != null && MENU_ORDERING_TYPES.includes(type);
}

/** Como o cliente prova que está no local. */
export type MenuOrderValidationMode = 'code' | 'tableQr' | 'both';

export const VALIDATION_MODE_OPTIONS: {
  id: MenuOrderValidationMode;
  label: string;
  hint: string;
}[] = [
  {
    id: 'code',
    label: 'Código do local',
    hint: 'Você gera um código e mostra no balcão ou nas mesas; o cliente digita para pedir.',
  },
  {
    id: 'tableQr',
    label: 'QR code da mesa',
    hint: 'Cada mesa tem um QR próprio; o cliente aponta a câmera e já pede vinculado à mesa.',
  },
  {
    id: 'both',
    label: 'Os dois',
    hint: 'Vale o código do local ou o QR da mesa — o cliente usa o que estiver à mão.',
  },
];

export function validationModeLabel(
  mode: MenuOrderValidationMode | null | undefined,
): string {
  return VALIDATION_MODE_OPTIONS.find((option) => option.id === mode)?.label ?? 'Código do local';
}

/** Configuração da comanda do local (visão do dono). */
export interface MenuOrderSettings {
  enabled: boolean;
  validationMode: MenuOrderValidationMode;
  /** Por quantas horas o código do local vale depois de gerado. */
  codeValidHours?: number | null;
  /** Já existe um código gerado? (o valor nunca volta na leitura) */
  hasCode: boolean;
  codeExpiresAtUtc?: string | null;
}

/** Resposta de gerar/trocar o código: o valor só aparece aqui, uma vez. */
export interface MenuOrderCodeResponse {
  code: string;
  codeExpiresAtUtc: string;
}

/** Mesa do local com QR próprio. */
export interface MenuOrderTable {
  id: string;
  name: string;
  isActive?: boolean;
  /** Caminho do link do QR (ex.: /local/{id}?mesa={token}), quando a API devolve. */
  orderUrlPath?: string | null;
  /** Token da mesa, quando a API devolve na listagem. */
  token?: string | null;
}

/** Resposta de regenerar o token: o QR antigo para de valer. */
export interface MenuOrderTableTokenResponse {
  table: MenuOrderTable;
  token: string;
  orderUrlPath: string;
}

/** O que o cliente vê antes de pedir (GET público de menu-ordering). */
export interface MenuOrderingInfo {
  enabled: boolean;
  validationMode: MenuOrderValidationMode;
  /** Motivo de não estar aceitando agora (ex.: fechado), quando houver. */
  unavailableReason?: string | null;
  tablesEnabled: boolean;
}

/** Validação de presença aceita: vale até validUntilUtc. */
export interface MenuOrderValidation {
  validUntilUtc: string;
  tableName?: string | null;
}

export type MenuOrderStatus =
  | 'received'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'delivered'
  | 'rejected'
  | 'cancelled';

export interface MenuOrderItem {
  name: string;
  unitPrice: number;
  quantity: number;
  note?: string | null;
  lineTotal: number;
}

export interface MenuOrder {
  id: string;
  placeId: string;
  placeName: string;
  tableName?: string | null;
  status: MenuOrderStatus;
  items: MenuOrderItem[];
  total: number;
  note?: string | null;
  rejectionReason?: string | null;
  createdAtUtc: string;
  /** Só na visão do dono. */
  customerName?: string | null;
}

export interface CreateMenuOrderRequest {
  items: { menuItemId: string; quantity: number; note?: string }[];
  note?: string;
}

/** Pedido ainda em andamento (fila do dono / destaque do cliente). */
export function isActiveMenuOrder(order: MenuOrder): boolean {
  return (
    order.status === 'received' ||
    order.status === 'accepted' ||
    order.status === 'preparing' ||
    order.status === 'ready'
  );
}

export function menuOrderStatusLabel(status: MenuOrderStatus): string {
  switch (status) {
    case 'received':
      return 'Recebido';
    case 'accepted':
      return 'Aceito';
    case 'preparing':
      return 'Preparando';
    case 'ready':
      return 'Pronto';
    case 'delivered':
      return 'Entregue';
    case 'rejected':
      return 'Recusado';
    case 'cancelled':
      return 'Cancelado';
  }
}

/** Classe de cor do selo de status (estilos em styles.css). */
export function menuOrderStatusClass(status: MenuOrderStatus): string {
  switch (status) {
    case 'received':
      return 'is-received';
    case 'accepted':
    case 'preparing':
      return 'is-preparing';
    case 'ready':
      return 'is-ready';
    case 'delivered':
      return 'is-delivered';
    case 'rejected':
    case 'cancelled':
      return 'is-closed';
  }
}

/** Etapas da linha do tempo do cliente (accepted e preparing são a mesma). */
export const MENU_ORDER_STEPS = ['Recebido', 'Preparando', 'Pronto', 'Entregue'] as const;

/** Índice da etapa atual (0–3); -1 = recusado/cancelado (sem linha do tempo). */
export function menuOrderStepIndex(status: MenuOrderStatus): number {
  switch (status) {
    case 'received':
      return 0;
    case 'accepted':
    case 'preparing':
      return 1;
    case 'ready':
      return 2;
    case 'delivered':
      return 3;
    default:
      return -1;
  }
}

/** Selo de status do pedido (dono, cliente e detalhe usam o mesmo). */
@Component({
  selector: 'app-menu-order-status',
  template: `<span class="menu-order-status" [class]="statusClass()">{{ label() }}</span>`,
  styles: `
    :host { display: inline-flex; }
    .menu-order-status {
      padding: 0.14rem 0.65rem;
      border-radius: 999px;
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text-2);
      font-size: 0.8rem;
      font-weight: 800;
      white-space: nowrap;
    }
    .menu-order-status.is-received {
      background: var(--accent-soft);
      border-color: var(--accent-border);
      color: var(--accent-ink-strong);
    }
    .menu-order-status.is-preparing {
      background: var(--primary-soft);
      border-color: var(--primary-border);
      color: var(--primary-ink);
    }
    .menu-order-status.is-ready {
      background: var(--success-soft);
      border-color: var(--success-border);
      color: var(--success-ink);
    }
    .menu-order-status.is-delivered {
      background: var(--success-soft-2);
      border-color: var(--success-border);
      color: var(--success-ink-strong);
    }
    .menu-order-status.is-closed {
      background: var(--danger-soft);
      border-color: var(--danger-border);
      color: var(--danger-ink);
    }
  `,
})
export class MenuOrderStatusChip {
  readonly status = input.required<MenuOrderStatus>();

  protected label(): string {
    return menuOrderStatusLabel(this.status());
  }

  protected statusClass(): string {
    return `menu-order-status ${menuOrderStatusClass(this.status())}`;
  }
}

/** "R$ 45,00" (pt-BR). */
export function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** "hoje às 19:42" / "ontem às 21:05" / "28/12 às 19:42" (fuso do aparelho). */
export function menuOrderWhenLabel(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (diffDays === 0) return `hoje às ${time}`;
  if (diffDays === 1) return `ontem às ${time}`;
  const day = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `${day} às ${time}`;
}

/** "válido até 23:30" / "válido até 31/12 às 01:00". */
export function validUntilLabel(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const sameDay = date.toDateString() === new Date().toDateString();
  if (sameDay) return `válido até ${time}`;
  const day = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `válido até ${day} às ${time}`;
}

/** Data local "YYYY-MM-DD" (filtro de dia da fila do dono). */
export function localDateKey(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
