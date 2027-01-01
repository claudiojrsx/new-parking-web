import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';
import type { PlaceType } from './place-type';

/** Códigos de comodidade da API (lista fechada, espelha o backend). */
export type AmenityCode =
  | 'covered'
  | 'cameras'
  | 'valet'
  | 'motorcycles'
  | 'evCharging'
  | 'accessible'
  | 'pix'
  | 'creditCard'
  | 'beachService'
  | 'showers'
  | 'wifi'
  | 'liveMusic'
  | 'outdoorArea'
  | 'petFriendly'
  | 'kidsArea'
  | 'tvSports'
  | 'delivery'
  | 'allYouCanEat'
  | 'woodFiredOven'
  | 'remoteWork'
  | 'onlineBooking'
  | 'onSiteParking'
  | 'selfService'
  | 'acai'
  | 'breakfast'
  | 'customOrders'
  | 'samples'
  | 'giftWrap'
  | 'saladBar'
  | 'airConditioning';

export interface AmenityOption {
  code: AmenityCode;
  label: string;
}

/** Catálogo na ordem de exibição (mesma ordem das respostas da API). */
export const AMENITIES: AmenityOption[] = [
  { code: 'covered', label: 'Coberto' },
  { code: 'cameras', label: 'Câmeras' },
  { code: 'valet', label: 'Manobrista' },
  { code: 'motorcycles', label: 'Aceita moto' },
  { code: 'evCharging', label: 'Carregador elétrico' },
  { code: 'accessible', label: 'Acessível' },
  { code: 'pix', label: 'Aceita Pix' },
  { code: 'creditCard', label: 'Aceita cartão' },
  { code: 'beachService', label: 'Atendimento na areia' },
  { code: 'showers', label: 'Ducha' },
  { code: 'wifi', label: 'Wi-Fi' },
  { code: 'liveMusic', label: 'Música ao vivo' },
  { code: 'outdoorArea', label: 'Área externa' },
  { code: 'petFriendly', label: 'Pet friendly' },
  { code: 'kidsArea', label: 'Espaço kids' },
  { code: 'tvSports', label: 'TV com jogos' },
  { code: 'delivery', label: 'Delivery' },
  { code: 'allYouCanEat', label: 'Rodízio' },
  { code: 'woodFiredOven', label: 'Forno a lenha' },
  { code: 'remoteWork', label: 'Bom para trabalhar' },
  { code: 'onlineBooking', label: 'Agendamento online' },
  { code: 'onSiteParking', label: 'Estacionamento no local' },
  { code: 'selfService', label: 'Self-service' },
  { code: 'acai', label: 'Açaí' },
  { code: 'breakfast', label: 'Café da manhã' },
  { code: 'customOrders', label: 'Encomendas' },
  { code: 'samples', label: 'Amostras/tester' },
  { code: 'giftWrap', label: 'Embalagem para presente' },
  { code: 'saladBar', label: 'Buffet de saladas' },
  { code: 'airConditioning', label: 'Ar-condicionado' },
];

/** Códigos de comodidade que cada tipo de local pode oferecer (espelha a API). */
export const AMENITY_CODES_BY_TYPE: Record<PlaceType, AmenityCode[]> = {
  parking: ['covered', 'cameras', 'valet', 'motorcycles', 'evCharging', 'accessible', 'pix', 'creditCard'],
  beachKiosk: ['beachService', 'showers', 'wifi', 'liveMusic', 'outdoorArea', 'petFriendly', 'kidsArea', 'accessible', 'pix', 'creditCard'],
  bar: ['wifi', 'liveMusic', 'outdoorArea', 'petFriendly', 'kidsArea', 'tvSports', 'accessible', 'pix', 'creditCard'],
  pizzeria: ['delivery', 'allYouCanEat', 'woodFiredOven', 'wifi', 'outdoorArea', 'petFriendly', 'kidsArea', 'accessible', 'pix', 'creditCard'],
  cafe: ['wifi', 'remoteWork', 'petFriendly', 'outdoorArea', 'kidsArea', 'accessible', 'pix', 'creditCard'],
  iceCreamShop: ['selfService', 'acai', 'delivery', 'outdoorArea', 'petFriendly', 'kidsArea', 'accessible', 'wifi', 'pix', 'creditCard'],
  bakery: ['breakfast', 'customOrders', 'delivery', 'wifi', 'outdoorArea', 'petFriendly', 'kidsArea', 'accessible', 'pix', 'creditCard'],
  beautyStudio: ['onlineBooking', 'onSiteParking', 'accessible', 'wifi', 'pix', 'creditCard'],
  perfumery: ['samples', 'giftWrap', 'customOrders', 'accessible', 'wifi', 'pix', 'creditCard'],
  steakhouse: ['allYouCanEat', 'saladBar', 'airConditioning', 'outdoorArea', 'onSiteParking', 'accessible', 'wifi', 'liveMusic', 'petFriendly', 'kidsArea', 'pix', 'creditCard'],
};

/**
 * Opções de comodidade de um tipo, na ordem de exibição do tipo.
 * Sem tipo (aba "Todos" da busca), devolve a união de todas.
 * Com uma lista de tipos (grupo "Comer e beber"/"Beleza" sem subfiltro),
 * devolve a união dos tipos na ordem dada, sem duplicar código.
 */
export function amenityOptionsFor(
  type: PlaceType | readonly PlaceType[] | null,
): AmenityOption[] {
  if (!type) return AMENITIES;
  const types: readonly PlaceType[] = Array.isArray(type) ? type : [type];
  const codes: AmenityCode[] = [];
  for (const item of types) {
    for (const code of AMENITY_CODES_BY_TYPE[item]) {
      if (!codes.includes(code)) codes.push(code);
    }
  }
  return codes.map(
    (code) => AMENITIES.find((amenity) => amenity.code === code)!,
  );
}

export function amenityLabel(code: string): string {
  return AMENITIES.find((amenity) => amenity.code === code)?.label ?? code;
}

/**
 * Chips de comodidades. Dois usos:
 * - exibição (cards/detalhe): spans com ícone + rótulo, `max` limita e
 *   mostra "+N" para o restante;
 * - seleção (formulário e filtro da busca): botões alternáveis com
 *   aria-pressed, emitindo o código clicado em `toggle`.
 */
@Component({
  selector: 'app-amenity-chips',
  template: `
    @if (selectable()) {
      @for (option of options(); track option.code) {
        <button
          type="button"
          class="amenity-chip is-toggle"
          [class.is-selected]="isSelected(option.code)"
          [attr.aria-pressed]="isSelected(option.code)"
          (click)="toggle.emit(option.code)"
        >
          <ng-container [ngTemplateOutlet]="icon" [ngTemplateOutletContext]="{ code: option.code }" />
          {{ option.label }}
        </button>
      }
    } @else {
      @for (code of visible(); track code) {
        <span class="amenity-chip">
          <ng-container [ngTemplateOutlet]="icon" [ngTemplateOutletContext]="{ code }" />
          {{ amenityLabel(code) }}
        </span>
      }
      @if (hiddenCount() > 0) {
        <span class="amenity-chip amenity-more">+{{ hiddenCount() }}</span>
      }
    }

    <ng-template #icon let-code="code">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.1"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        @switch (code) {
          @case ('covered') {
            <path d="M3 11 12 4l9 7" /><path d="M5 10v9M19 10v9M5 19h14" />
          }
          @case ('cameras') {
            <path d="m3 8 13-3 2 6-13 3z" /><path d="M8 12v4M5 20h7" />
          }
          @case ('valet') {
            <circle cx="8" cy="15" r="4.5" /><path d="m11.2 11.8 8.3-8.3M16 6l3 3M13.5 8.5l2.5 2.5" />
          }
          @case ('motorcycles') {
            <circle cx="5.5" cy="16.5" r="3" /><circle cx="18.5" cy="16.5" r="3" />
            <path d="M5.5 16.5 9 10h4l2.5 6.5M13 10l1.5-3H17" />
          }
          @case ('evCharging') {
            <path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z" />
          }
          @case ('accessible') {
            <circle cx="13" cy="4.5" r="1.8" />
            <path d="M13 8v5h5l2 5M13 11H9.5M15.5 16.5a5 5 0 1 1-6.8-5" />
          }
          @case ('pix') {
            <path d="M12 3.5 20.5 12 12 20.5 3.5 12z" /><circle cx="12" cy="12" r="2.6" />
          }
          @case ('creditCard') {
            <rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" />
          }
          @case ('beachService') {
            <path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9Z" /><path d="M12 12v6a2.5 2.5 0 0 0 5 0" />
          }
          @case ('showers') {
            <path d="M5 21V6a3 3 0 0 1 3-3h7" /><path d="M11 7h8" />
            <path d="M13 11v.01M17 11v.01M15 14v.01M13 17v.01M17 17v.01" />
          }
          @case ('wifi') {
            <path d="M2.5 9a15 15 0 0 1 19 0" /><path d="M5.5 12.5a10 10 0 0 1 13 0" />
            <path d="M8.6 16a5 5 0 0 1 6.8 0" /><path d="M12 19.5v.01" />
          }
          @case ('liveMusic') {
            <path d="M9 18V6l10-2v11" /><circle cx="6.5" cy="18" r="2.5" />
            <circle cx="16.5" cy="15" r="2.5" />
          }
          @case ('outdoorArea') {
            <circle cx="17" cy="6" r="3" /><path d="M3 20h18" />
            <path d="M6 20v-6M6 14l-2.5-3M6 14l2.5-3" />
          }
          @case ('petFriendly') {
            <circle cx="7" cy="8" r="1.8" /><circle cx="12" cy="6" r="1.8" />
            <circle cx="17" cy="8" r="1.8" />
            <path d="M12 11c3 0 5.5 2.6 5.5 5.2 0 1.8-1.3 3-3.2 3-1 0-1.5-.4-2.3-.4s-1.3.4-2.3.4c-1.9 0-3.2-1.2-3.2-3C6.5 13.6 9 11 12 11Z" />
          }
          @case ('kidsArea') {
            <path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8L12 3Z" />
          }
          @case ('tvSports') {
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <circle cx="12" cy="12" r="3" /><path d="M9 21h6" />
          }
          @case ('delivery') {
            <circle cx="5.5" cy="17" r="2.8" /><circle cx="18.5" cy="17" r="2.8" />
            <path d="M5.5 17 9 10h5l2 7M14 10l1.2-3.5H18" />
            <path d="M3 7h4M2 10.5h3.5" />
          }
          @case ('allYouCanEat') {
            <path d="M4 17h16" /><path d="M5 17a7 7 0 0 1 14 0" />
            <path d="M12 10V8.5M10 8.5h4" /><path d="M3 20.5h18" />
          }
          @case ('woodFiredOven') {
            <path d="M12 3c1 3-2.5 4.5-2.5 7a2.8 2.8 0 0 0 5.6 0c0-1-.5-1.8-1-2.6 2 1.2 3.4 3.2 3.4 5.6a5.5 5.5 0 0 1-11 0C6.5 8.5 10.5 6.5 12 3Z" />
          }
          @case ('remoteWork') {
            <rect x="4" y="5" width="16" height="11" rx="1.5" />
            <path d="M2.5 19.5h19" />
          }
          @case ('onlineBooking') {
            <rect x="4" y="5.5" width="16" height="15" rx="2" />
            <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
            <path d="m9.5 15.2 2 2 3.5-3.7" />
          }
          @case ('onSiteParking') {
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M10 17V7.5h3.2a3 3 0 0 1 0 6H10" />
          }
          @case ('selfService') {
            <path d="M4 12h16a8 8 0 0 1-16 0Z" />
            <path d="M8.5 12a3.5 3.5 0 0 1 7 0" />
            <path d="M15.5 8.5 19 4" />
          }
          @case ('acai') {
            <path d="M4 13h16a8 8 0 0 1-16 0Z" />
            <circle cx="9" cy="10" r="2" /><circle cx="13.5" cy="9" r="2" />
            <path d="M15.5 7.5c1.8-2 4-2.4 5.5-2-.3 1.6-1.6 3.4-4 3.8" />
          }
          @case ('breakfast') {
            <path d="M5 10h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5v-5Z" />
            <path d="M16 11.5h1.8a3 3 0 0 1 0 6H16" />
            <path d="M8.5 3.5c0 1.2-1 1.6-1 2.8M12.5 3.5c0 1.2-1 1.6-1 2.8" />
          }
          @case ('customOrders') {
            <path d="M4 8 12 4l8 4v8l-8 4-8-4V8Z" />
            <path d="M4 8l8 4 8-4M12 12v8" />
          }
          @case ('samples') {
            <path d="M10.5 9V6.5h3V9" />
            <path d="M10.5 6.5V4h4" />
            <rect x="8.5" y="9" width="7" height="11.5" rx="2" />
            <path d="M17.5 3.5v.01M19.5 6v.01" />
          }
          @case ('saladBar') {
            <path d="M3.5 13.5h17a8.5 8.5 0 0 1-17 0Z" />
            <path d="M8 13.5c-1.6-1.2-1.8-3.4-.6-5 1.6.2 2.8 1.4 3 3" />
            <path d="M13.5 11c.2-2 1.6-3.6 3.6-4 .4 2-.8 3.8-2.6 4.4" />
          }
          @case ('airConditioning') {
            <rect x="3" y="5" width="18" height="7" rx="2" />
            <path d="M6.5 9h11" />
            <path d="M7 15.5c0 1.4-1.2 1.8-1.2 3.2M12 15.5c0 1.4-1.2 1.8-1.2 3.2M17 15.5c0 1.4-1.2 1.8-1.2 3.2" />
          }
          @case ('giftWrap') {
            <rect x="4" y="10" width="16" height="10.5" rx="1" />
            <path d="M12 10v10.5M4 14.5h16" />
            <path d="M12 10c-3.6 0-4.8-1.4-4.8-2.9 0-1.4 1.2-2.3 2.4-1.8C11 6 12 8 12 10Zm0 0c3.6 0 4.8-1.4 4.8-2.9 0-1.4-1.2-2.3-2.4-1.8C13 6 12 8 12 10Z" />
          }
        }
      </svg>
    </ng-template>
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
    }

    .amenity-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.38rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--text-2);
      font-size: 0.83rem;
      font-weight: 600;
      overflow-wrap: anywhere;
      text-align: left;
    }

    .amenity-chip svg {
      flex: none;
      color: var(--primary-ink);
    }

    .amenity-more {
      color: var(--muted);
    }

    button.amenity-chip.is-toggle {
      min-height: 42px;
      padding: 0.4rem 0.85rem;
      font: inherit;
      font-size: 0.88rem;
      cursor: pointer;
      background: var(--surface);
      transition:
        border-color 0.15s ease,
        background-color 0.15s ease,
        color 0.15s ease;
      -webkit-tap-highlight-color: transparent;
    }

    button.amenity-chip.is-toggle:hover {
      border-color: var(--border-strong);
    }

    button.amenity-chip.is-toggle.is-selected {
      background: var(--primary);
      border-color: var(--primary-ink);
      color: #fff;
    }

    button.amenity-chip.is-toggle.is-selected svg {
      color: var(--accent);
    }
  `,
  imports: [NgTemplateOutlet],
})
export class AmenityChips {
  protected readonly amenityLabel = amenityLabel;

  /** Códigos exibidos (exibição) ou selecionados (seleção). */
  readonly amenities = input<readonly string[]>([]);
  /** true = botões alternáveis com as opções de `options`. */
  readonly selectable = input(false);
  /** Opções oferecidas na seleção (padrão: catálogo inteiro). */
  readonly options = input<readonly AmenityOption[]>(AMENITIES);
  /** Limite de chips na exibição (0 = todos); o resto vira "+N". */
  readonly max = input(0);

  readonly toggle = output<AmenityCode>();

  protected readonly visible = computed(() => {
    const all = this.amenities();
    const max = this.max();
    return max > 0 ? all.slice(0, max) : all;
  });

  protected readonly hiddenCount = computed(() =>
    Math.max(0, this.amenities().length - this.visible().length),
  );

  protected isSelected(code: AmenityCode): boolean {
    return this.amenities().includes(code);
  }
}
