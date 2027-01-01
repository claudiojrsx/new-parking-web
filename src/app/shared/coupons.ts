import { Component, effect, input, signal } from '@angular/core';
import QRCode from 'qrcode';
import { CouponCampaignStatus, MyCouponStatus } from './models';

/**
 * Peças compartilhadas de cupons: selo "Tem cupom" do card, QR code
 * gerado no aparelho (lib `qrcode`, nenhum serviço externo — o código
 * nunca sai do navegador) e rótulos/formatação de status e validade.
 */

/** Ícone de ticket (mesmo traço dos outros ícones do front). */
export const TICKET_ICON_PATH =
  'M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2.5 2.5 0 0 0 0 5v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2.5 2.5 0 0 0 0-5Z';

/** Selo "Tem cupom" dos cards de busca/favoritos (quando hasCoupon). */
@Component({
  selector: 'app-coupon-badge',
  template: `
    <span class="coupon-badge">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path [attr.d]="ticketPath" />
        <path d="M13 5v2M13 11v2M13 17v2" stroke-dasharray="0.1 3.4" />
      </svg>
      Tem cupom@if (count() > 1) { · {{ count() }} }
    </span>
  `,
  styles: `
    :host { display: inline-flex; max-width: 100%; min-width: 0; }
    .coupon-badge {
      display: inline-flex; align-items: center; gap: 0.35rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem; border-radius: 999px;
      font-size: 0.83rem; font-weight: 700; white-space: nowrap;
      background: var(--accent); color: var(--on-accent);
      border: 1px solid var(--accent-deep); font-variant-numeric: tabular-nums;
    }
  `,
})
export class CouponBadge {
  readonly count = input(0);
  protected readonly ticketPath = TICKET_ICON_PATH;
}

/**
 * QR code do código do cupom, gerado localmente como data URL.
 * Se a geração falhar por qualquer motivo, some em silêncio — o
 * código grande ao lado continua sendo o caminho principal.
 */
@Component({
  selector: 'app-coupon-qr',
  template: `
    @if (dataUrl(); as url) {
      <img class="coupon-qr" [src]="url" [width]="size()" [height]="size()"
           [alt]="'QR code do cupom ' + code()" />
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .coupon-qr {
      display: block; border-radius: var(--radius-sm);
      border: 1px solid var(--border); background: #fff;
    }
  `,
})
export class CouponQr {
  readonly code = input.required<string>();
  readonly size = input(148);
  protected readonly dataUrl = signal<string | null>(null);

  constructor() {
    effect(() => {
      const code = this.code();
      this.dataUrl.set(null);
      if (!code) return;
      QRCode.toDataURL(code, {
        margin: 1,
        width: 320,
        errorCorrectionLevel: 'M',
        color: { dark: '#13283a', light: '#ffffff' },
      })
        .then((url) => {
          // Só aplica se o código não trocou no meio da geração.
          if (this.code() === code) this.dataUrl.set(url);
        })
        .catch(() => this.dataUrl.set(null));
    });
  }
}

/** Rótulo curto do estado da campanha (editor do dono e detalhe público). */
export function campaignStatusLabel(status: CouponCampaignStatus): string {
  switch (status) {
    case 'active':
      return 'Ativa';
    case 'paused':
      return 'Pausada';
    case 'scheduled':
      return 'Agendada';
    case 'expired':
      return 'Expirada';
    case 'exhausted':
      return 'Esgotada';
  }
}

/** Classe de cor do chip de estado da campanha. */
export function campaignStatusClass(status: CouponCampaignStatus): string {
  switch (status) {
    case 'active':
      return 'is-active';
    case 'scheduled':
      return 'is-scheduled';
    case 'exhausted':
      return 'is-exhausted';
    case 'expired':
      return 'is-expired';
    case 'paused':
      return 'is-paused';
  }
}

/** Rótulo do estado de um cupom já pego (Meus cupons / detalhe). */
export function myCouponStatusLabel(status: MyCouponStatus): string {
  switch (status) {
    case 'claimed':
      return 'Válido';
    case 'redeemed':
      return 'Usado';
    case 'expired':
      return 'Expirado';
  }
}

/** "31/12/2026" a partir de um ISO; vazio se a data não parseia. */
export function couponDateLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo',
  });
}

/** "31/12/2026 às 23:59" (fuso de São Paulo) para validade com hora. */
export function couponDateTimeLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo',
  });
  const time = date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
  return `${day} às ${time}`;
}

/**
 * Normaliza um código digitado/lido pelo dono: sem espaços e em
 * maiúsculas (códigos são gerados assim; o QR já traz o exato).
 */
export function normalizeCouponCode(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}
