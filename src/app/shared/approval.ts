import { Component, computed, input } from '@angular/core';
import type { ApprovalStatus } from './models';

export type { ApprovalStatus };

/**
 * Aprovação de locais: rótulos/orientações por status e os selos
 * compartilhados — status do dono/admin e "Local verificado" do
 * público. Tema claro azul-petróleo/champanhe, sem emoji.
 */

export interface ApprovalMeta {
  status: ApprovalStatus;
  /** Selo curto no card do dono ("No ar", "Recusado"...). */
  ownerLabel: string;
  /** Selo no painel da administração. */
  adminLabel: string;
  /** Orientação curta para o dono, embaixo do selo. */
  ownerHint: string;
}

export const APPROVAL_META: Record<ApprovalStatus, ApprovalMeta> = {
  pending: {
    status: 'pending',
    ownerLabel: 'Aguardando aprovação',
    adminLabel: 'Aguardando aprovação',
    ownerHint:
      'Ainda não aparece na busca pública. A administração vai conferir o cadastro; você pode continuar editando enquanto espera.',
  },
  approved: {
    status: 'approved',
    ownerLabel: 'No ar',
    adminLabel: 'Aprovado · no ar',
    ownerHint: 'Visível na busca pública, com o selo de local verificado.',
  },
  rejected: {
    status: 'rejected',
    ownerLabel: 'Recusado',
    adminLabel: 'Recusado',
    ownerHint:
      'Não aparece na busca pública. Corrija o que foi apontado e reenvie para uma nova análise.',
  },
  suspended: {
    status: 'suspended',
    ownerLabel: 'Suspenso',
    adminLabel: 'Suspenso',
    ownerHint:
      'Suspenso pela administração e fora da busca pública. Corrija o que for necessário e fale com a administração para pedir a reativação.',
  },
};

export const APPROVAL_STATUSES: ApprovalStatus[] = [
  'pending',
  'approved',
  'rejected',
  'suspended',
];

export function isApprovalStatus(value: unknown): value is ApprovalStatus {
  return (
    value === 'pending' ||
    value === 'approved' ||
    value === 'rejected' ||
    value === 'suspended'
  );
}

/**
 * Status de um local do dono. API antiga (sem o campo) = local que já
 * estava no ar antes da aprovação existir; não inventamos um "pendente".
 */
export function approvalStatusOf(place: {
  approvalStatus?: ApprovalStatus | null;
}): ApprovalStatus {
  return isApprovalStatus(place.approvalStatus) ? place.approvalStatus : 'approved';
}

/** Está visível para o público (aprovado e ativo)? */
export function isPlaceLive(place: {
  approvalStatus?: ApprovalStatus | null;
  isActive?: boolean;
}): boolean {
  return approvalStatusOf(place) === 'approved' && place.isActive !== false;
}

/** Selo de status (dono e administração), na cor de cada estado. */
@Component({
  selector: 'app-approval-badge',
  template: `
    <span class="approval-badge" [class]="'approval-badge is-' + meta().status">
      <span class="approval-dot" aria-hidden="true"></span>
      {{ admin() ? meta().adminLabel : meta().ownerLabel }}
    </span>
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    .approval-badge {
      display: inline-flex; align-items: center; gap: 0.4rem;
      padding: 0.28rem 0.7rem; border-radius: 999px;
      font-size: 0.78rem; font-weight: 700; line-height: 1.25;
      border: 1px solid var(--border); background: var(--surface-2);
      color: var(--muted); white-space: nowrap;
    }
    .approval-dot {
      width: 7px; height: 7px; flex: none; border-radius: 50%;
      background: currentColor;
    }
    .is-pending {
      background: var(--accent-soft); border-color: var(--accent-border);
      color: var(--accent-ink);
    }
    .is-approved {
      background: var(--success-soft); border-color: var(--success-border);
      color: var(--success);
    }
    .is-rejected, .is-suspended {
      background: var(--danger-soft); border-color: var(--danger-border);
      color: var(--danger);
    }
  `,
})
export class ApprovalBadge {
  readonly status = input.required<ApprovalStatus>();
  /** Rótulo da administração ("Aprovado · no ar") em vez do do dono. */
  readonly admin = input(false);
  protected readonly meta = computed(() => APPROVAL_META[this.status()]);
}

/**
 * Selo discreto "Local verificado" do público (busca, favoritos e
 * detalhe), quando a API marca isVerified (local aprovado).
 */
@Component({
  selector: 'app-verified-badge',
  template: `
    <span class="verified-badge" title="Local aprovado pela administração da Maré">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3l7 2.6v5.2c0 4.6-3 7.7-7 9.2-4-1.5-7-4.6-7-9.2V5.6Z" />
        <path d="m9 11.6 2.1 2.1L15.4 9.4" />
      </svg>
      Local verificado
    </span>
  `,
  styles: `
    :host { display: inline-flex; max-width: 100%; min-width: 0; }
    .verified-badge {
      display: inline-flex; align-items: center; gap: 0.35rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem; border-radius: 999px;
      font-size: 0.83rem; font-weight: 700; white-space: nowrap;
      background: var(--primary-soft); color: var(--primary-ink);
      border: 1px solid var(--primary-border);
    }
    .verified-badge svg { color: var(--accent-ink); flex: none; }
  `,
})
export class VerifiedBadge {}
