import { Component, input } from '@angular/core';

/**
 * Badge "Aberto agora / Fechado" com o rótulo que a API calculou
 * (ex.: "Aberto agora · fecha às 22:00"). Sem horário cadastrado
 * (isOpenNow null), não renderiza nada.
 */
@Component({
  selector: 'app-opening-badge',
  template: `
    @if (isOpenNow() !== null) {
      <span class="opening-badge" [class.is-open]="isOpenNow()" [class.is-closed]="!isOpenNow()">
        <span class="opening-dot" aria-hidden="true"></span>
        {{ label() ?? (isOpenNow() ? 'Aberto agora' : 'Fechado') }}
      </span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      max-width: 100%;
      min-width: 0;
    }

    .opening-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      font-size: 0.83rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }

    .opening-dot {
      width: 7px;
      height: 7px;
      flex: none;
      border-radius: 50%;
      background: currentColor;
    }

    .is-open {
      background: var(--success-soft);
      border: 1px solid var(--success-border);
      color: var(--success);
    }

    .is-closed {
      background: var(--danger-soft);
      border: 1px solid var(--danger-border);
      color: var(--danger);
    }
  `,
})
export class OpeningBadge {
  readonly isOpenNow = input<boolean | null>(null);
  readonly label = input<string | null>(null);
}
