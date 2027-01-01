import { Component, computed, input } from '@angular/core';

/**
 * Tipos de local da plataforma (espelha o `type` da API). O nome Parking
 * continua sendo a marca; o local pode ser estacionamento, quiosque de
 * praia, bar, pizzaria, café, sorveteria, padaria, churrascaria,
 * estúdio de beleza ou perfumaria. O tipo é escolhido no cadastro e
 * não muda na edição.
 * Só o estacionamento tem vagas e preço por hora; os demais têm
 * descrição, faixa de preço, movimento agora, cardápio (no estúdio,
 * "Serviços"; na perfumaria, "Produtos"), agenda e cupons. Reserva é
 * de todos menos a perfumaria; comanda, só dos tipos de comida.
 */
export type PlaceType =
  | 'parking'
  | 'beachKiosk'
  | 'bar'
  | 'pizzeria'
  | 'cafe'
  | 'iceCreamShop'
  | 'bakery'
  | 'steakhouse'
  | 'beautyStudio'
  | 'perfumery';

/**
 * Grupo "Comer e beber" da busca: bar, pizzaria, café, sorveteria,
 * padaria e churrascaria dividem uma aba, com chips de subfiltro. Na
 * API, o grupo inteiro é
 * `type=bar,pizzeria,cafe,iceCreamShop,bakery,steakhouse` (lista por
 * vírgula).
 */
export const FOOD_AND_DRINK_TYPES: PlaceType[] = [
  'bar',
  'pizzeria',
  'cafe',
  'iceCreamShop',
  'bakery',
  'steakhouse',
];

/** Grupo "Beleza" da busca: estúdio de beleza e perfumaria dividem a aba. */
export const BEAUTY_TYPES: PlaceType[] = ['beautyStudio', 'perfumery'];

export function isBeautyType(
  type: PlaceType | null | undefined,
): type is PlaceType {
  return type != null && BEAUTY_TYPES.includes(type);
}

export function isFoodAndDrinkType(
  type: PlaceType | null | undefined,
): type is PlaceType {
  return type != null && FOOD_AND_DRINK_TYPES.includes(type);
}

/** Movimento agora (tipos que não são estacionamento), atualizado pelo dono em um toque. */
export type LiveStatus = 'unknown' | 'quiet' | 'moderate' | 'busy';

export interface PlaceTypeMeta {
  type: PlaceType;
  /** Singular: "Estacionamento", "Quiosque de praia", "Bar". */
  label: string;
  /** Plural curto das abas/cards: "Estacionamentos", "Quiosques", "Bares". */
  plural: string;
  /** Letra do pino no mapa. */
  pinLetter: string;
  /** Classe do pino (cor por tipo, no tema petróleo/champanhe). */
  pinClass: string;
  /** Descrição curta do cartão de escolha no cadastro. */
  hint: string;
  /** Exemplo de nome no formulário. */
  namePlaceholder: string;
}

export const PLACE_TYPES: PlaceTypeMeta[] = [
  {
    type: 'parking',
    label: 'Estacionamento',
    plural: 'Estacionamentos',
    pinLetter: 'P',
    pinClass: 'is-parking',
    hint: 'Vagas, tabela de preços por hora e disponibilidade em tempo real.',
    namePlaceholder: 'Ex.: Estacionamento Central',
  },
  {
    type: 'beachKiosk',
    label: 'Quiosque de praia',
    plural: 'Quiosques',
    pinLetter: 'Q',
    pinClass: 'is-kiosk',
    hint: 'Pé na areia: faixa de preço, movimento agora e atendimento na praia.',
    namePlaceholder: 'Ex.: Quiosque Brisa do Mar',
  },
  {
    type: 'bar',
    label: 'Bar',
    plural: 'Bares',
    pinLetter: 'B',
    pinClass: 'is-bar',
    hint: 'Faixa de preço, movimento agora, música ao vivo e área externa.',
    namePlaceholder: 'Ex.: Bar do Porto',
  },
  {
    type: 'pizzeria',
    label: 'Pizzaria',
    plural: 'Pizzarias',
    pinLetter: 'Pz',
    pinClass: 'is-pizzeria',
    hint: 'Faixa de preço, movimento agora, cardápio e reserva de mesa.',
    namePlaceholder: 'Ex.: Pizzaria Forno Alto',
  },
  {
    type: 'cafe',
    label: 'Café',
    plural: 'Cafés',
    pinLetter: 'C',
    pinClass: 'is-cafe',
    hint: 'Faixa de preço, movimento agora, cardápio e reserva de mesa.',
    namePlaceholder: 'Ex.: Café da Praça',
  },
  {
    type: 'iceCreamShop',
    label: 'Sorveteria',
    plural: 'Sorveterias',
    pinLetter: 'S',
    pinClass: 'is-ice-cream',
    hint: 'Faixa de preço, movimento agora, cardápio e reserva de mesa.',
    namePlaceholder: 'Ex.: Sorveteria Doce Maré',
  },
  {
    type: 'bakery',
    label: 'Padaria',
    plural: 'Padarias',
    pinLetter: 'Pa',
    pinClass: 'is-bakery',
    hint: 'Faixa de preço, movimento agora, café da manhã, encomendas e cardápio.',
    namePlaceholder: 'Ex.: Padaria Pão da Orla',
  },
  {
    type: 'steakhouse',
    label: 'Churrascaria',
    plural: 'Churrascarias',
    pinLetter: 'Ch',
    pinClass: 'is-steakhouse',
    hint: 'Faixa de preço, movimento agora, rodízio, cardápio e reserva de mesa.',
    namePlaceholder: 'Ex.: Churrascaria Brasa Viva',
  },
  {
    type: 'beautyStudio',
    label: 'Estúdio de beleza',
    plural: 'Estúdios de beleza',
    pinLetter: 'E',
    pinClass: 'is-beauty',
    hint: 'Faixa de preço, movimento agora, serviços e reserva de horário.',
    namePlaceholder: 'Ex.: Estúdio Bella',
  },
  {
    type: 'perfumery',
    label: 'Perfumaria',
    plural: 'Perfumarias',
    pinLetter: 'Pe',
    pinClass: 'is-perfumery',
    hint: 'Lojinha de perfumes e cosméticos: catálogo de produtos com foto, preço e estoque, sem venda online.',
    namePlaceholder: 'Ex.: Perfumaria Essência',
  },
];

export function placeTypeMeta(type: PlaceType | null | undefined): PlaceTypeMeta {
  return PLACE_TYPES.find((meta) => meta.type === type) ?? PLACE_TYPES[0];
}

export function isPlaceType(value: string | null | undefined): value is PlaceType {
  return PLACE_TYPES.some((meta) => meta.type === value);
}

/**
 * Rótulo da lista de itens do local: "Cardápio" nos tipos de comida e
 * bebida, "Serviços" no estúdio de beleza e "Produtos" na perfumaria
 * (mesma estrutura na API — categorias e itens —, só o nome na tela
 * muda, para dono e visitante).
 */
export function menuLabel(type: PlaceType | null | undefined): string {
  if (type === 'beautyStudio') return 'Serviços';
  if (type === 'perfumery') return 'Produtos';
  return 'Cardápio';
}

/** O mesmo rótulo em minúsculas, para o meio da frase ("ver os serviços"). */
export function menuLabelLower(type: PlaceType | null | undefined): string {
  return menuLabel(type).toLowerCase();
}

/**
 * Frases prontas com o rótulo do cardápio/serviços/produtos, já com
 * artigo e preposição certos ("no cardápio" × "nos serviços" ×
 * "nos produtos"), para as telas não montarem concordância na mão.
 */
export interface MenuPhrases {
  /** "Cardápio" / "Serviços" / "Produtos" */
  label: string;
  /** "cardápio" / "serviços" / "produtos" */
  lower: string;
  /** "o cardápio" / "os serviços" / "os produtos" */
  the: string;
  /** "no cardápio" / "nos serviços" / "nos produtos" */
  inThe: string;
  /** "do cardápio" / "dos serviços" / "dos produtos" */
  ofThe: string;
  /** "ao cardápio" / "aos serviços" / "aos produtos" */
  toThe: string;
  /** "o cardápio inteiro" / "todos os serviços" / "todos os produtos" */
  whole: string;
}

export function menuPhrases(type: PlaceType | null | undefined): MenuPhrases {
  if (type === 'perfumery') {
    return {
      label: 'Produtos',
      lower: 'produtos',
      the: 'os produtos',
      inThe: 'nos produtos',
      ofThe: 'dos produtos',
      toThe: 'aos produtos',
      whole: 'todos os produtos',
    };
  }
  if (type === 'beautyStudio') {
    return {
      label: 'Serviços',
      lower: 'serviços',
      the: 'os serviços',
      inThe: 'nos serviços',
      ofThe: 'dos serviços',
      toThe: 'aos serviços',
      whole: 'todos os serviços',
    };
  }
  return {
    label: 'Cardápio',
    lower: 'cardápio',
    the: 'o cardápio',
    inThe: 'no cardápio',
    ofThe: 'do cardápio',
    toThe: 'ao cardápio',
    whole: 'o cardápio inteiro',
  };
}

/** Rótulos do movimento agora (unknown = não informado, não polui a tela). */
export const LIVE_STATUS_OPTIONS: { status: LiveStatus; label: string }[] = [
  { status: 'quiet', label: 'Tranquilo' },
  { status: 'moderate', label: 'Moderado' },
  { status: 'busy', label: 'Cheio' },
];

export function liveStatusLabel(status: LiveStatus | null | undefined): string | null {
  return LIVE_STATUS_OPTIONS.find((option) => option.status === status)?.label ?? null;
}

/** Faixa de preço 1–4 como "$"–"$$$$"; null fora da faixa. */
export function priceLevelLabel(priceLevel: number | null | undefined): string | null {
  if (!priceLevel || priceLevel < 1 || priceLevel > 4) return null;
  return '$'.repeat(priceLevel);
}

/** "HH:mm" no fuso de São Paulo a partir de um ISO da API; null se inválido. */
export function timeLabelSaoPaulo(isoDate: string | null | undefined): string | null {
  if (!isoDate) return null;
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Sao_Paulo',
  });
}

/** Ícone do tipo (SVG inline currentColor, padrão dos ícones do app). */
@Component({
  selector: 'app-place-type-icon',
  template: `
    <svg
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.1"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      @switch (type()) {
        @case ('beachKiosk') {
          <path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9Z" />
          <path d="M12 12v6a2.5 2.5 0 0 0 5 0" />
        }
        @case ('bar') {
          <path d="M5 3h14l-1.6 7a5.5 5.5 0 0 1-10.8 0L5 3Z" />
          <path d="M12 15.5V20M8.5 21h7" />
        }
        @case ('pizzeria') {
          <path d="M4 5.5A15 15 0 0 1 20 5.5L12 20 4 5.5Z" />
          <path d="M4 5.5a15 15 0 0 1 16 0" />
          <circle cx="10" cy="9.5" r="1.1" /><circle cx="14.5" cy="11" r="1.1" />
          <circle cx="12" cy="14.5" r="1.1" />
        }
        @case ('cafe') {
          <path d="M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V9Z" />
          <path d="M16 10.5h1.8a3 3 0 0 1 0 6H16" />
          <path d="M8.5 3.5c0 1.2-1 1.6-1 2.8M12.5 3.5c0 1.2-1 1.6-1 2.8" />
        }
        @case ('iceCreamShop') {
          <path d="M7 10.5h10L12 21 7 10.5Z" />
          <path d="M7.5 10.5a4.5 4.5 0 1 1 9 0" />
          <path d="M9.8 14.5h4.4" />
        }
        @case ('bakery') {
          <path d="M4 10.5a5.5 4.5 0 0 1 5.5-4.2c.8-.5 1.7-.8 2.5-.8s1.7.3 2.5.8A5.5 4.5 0 0 1 20 10.5c0 1.7-1 2.7-2.4 3.1L17 20H7l-.6-6.4C5 13.2 4 12.2 4 10.5Z" />
          <path d="M9 9.5c.8.7 1.2 1.6 1.2 2.7M14.5 9.5c.8.7 1.2 1.6 1.2 2.7" />
        }
        @case ('steakhouse') {
          <path d="M3.5 20.5 9 15M15 9l5.5-5.5" />
          <circle cx="10.5" cy="13.5" r="3.1" /><circle cx="14.8" cy="9.2" r="2.7" />
        }
        @case ('beautyStudio') {
          <circle cx="6" cy="7" r="2.6" /><circle cx="6" cy="17" r="2.6" />
          <path d="M8.2 8.8 20 19M8.2 15.2 20 5" />
        }
        @case ('perfumery') {
          <path d="M10 10V7.5h4V10" />
          <path d="M10 7.5V4h5" />
          <rect x="7" y="10" width="10" height="10.5" rx="2.5" />
          <circle cx="12" cy="15.2" r="2" />
          <path d="M18.5 3.5v.01M20.5 6v.01" />
        }
        @default {
          <path d="M5 16 6.6 9.5A2 2 0 0 1 8.5 8h7a2 2 0 0 1 1.9 1.5L19 16" />
          <path d="M3.5 16h17v3.5h-2.3M3.5 19.5h2.3" />
          <circle cx="7.5" cy="17.8" r="1.4" /><circle cx="16.5" cy="17.8" r="1.4" />
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
  `,
})
export class PlaceTypeIcon {
  readonly type = input<PlaceType>('parking');
  readonly size = input(15);
}

/** Selo do tipo do local (ícone + rótulo), nos cards e no detalhe. */
@Component({
  selector: 'app-place-type-badge',
  imports: [PlaceTypeIcon],
  template: `
    <span class="type-badge" [class]="'type-badge ' + meta().pinClass">
      <app-place-type-icon [type]="meta().type" [size]="14" />
      {{ meta().label }}
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      max-width: 100%;
      min-width: 0;
    }

    .type-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.38rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      font-size: 0.83rem;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      background: var(--primary-soft);
      border: 1px solid var(--primary-border);
      color: var(--primary-ink);
    }

    .type-badge.is-kiosk {
      background: var(--accent-soft);
      border-color: var(--accent-border);
      color: var(--accent-ink);
    }

    .type-badge.is-bar {
      background: var(--type-neutral-bg);
      border-color: var(--type-neutral-border);
      color: var(--heading);
    }

    .type-badge.is-pizzeria {
      background: var(--type-pizza-bg);
      border-color: var(--type-pizza-border);
      color: var(--type-pizza-ink);
    }

    .type-badge.is-cafe {
      background: var(--type-cafe-bg);
      border-color: var(--type-cafe-border);
      color: var(--type-cafe-ink);
    }

    .type-badge.is-ice-cream {
      background: var(--type-ice-bg);
      border-color: var(--type-ice-border);
      color: var(--type-ice-ink);
    }

    .type-badge.is-bakery {
      background: var(--type-bakery-bg);
      border-color: var(--type-bakery-border);
      color: var(--type-bakery-ink);
    }

    .type-badge.is-beauty {
      background: var(--type-beauty-bg);
      border-color: var(--type-beauty-border);
      color: var(--type-beauty-ink);
    }

    .type-badge.is-steakhouse {
      background: var(--type-steakhouse-bg);
      border-color: var(--type-steakhouse-border);
      color: var(--type-steakhouse-ink);
    }

    .type-badge.is-perfumery {
      background: var(--type-perfumery-bg);
      border-color: var(--type-perfumery-border);
      color: var(--type-perfumery-ink);
    }
  `,
})
export class PlaceTypeBadge {
  readonly type = input<PlaceType>('parking');
  protected readonly meta = computed(() => placeTypeMeta(this.type()));
}

/**
 * Chip do movimento agora: "Tranquilo · atualizado às 14:32".
 * Status unknown (ou ausente) não renderiza nada.
 */
@Component({
  selector: 'app-live-status-chip',
  template: `
    @if (label(); as text) {
      <span class="live-chip" [class]="'live-chip is-' + status()">
        <span class="live-dot" aria-hidden="true"></span>
        {{ text }}
        @if (updatedTime(); as time) {
          <span class="live-time">· atualizado às {{ time }}</span>
        }
      </span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      max-width: 100%;
      min-width: 0;
    }

    .live-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      font-size: 0.83rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }

    .live-dot {
      width: 7px;
      height: 7px;
      flex: none;
      border-radius: 50%;
      background: currentColor;
    }

    .live-time {
      font-weight: 600;
      opacity: 0.85;
    }

    .is-quiet {
      background: var(--success-soft);
      border: 1px solid var(--success-border);
      color: var(--success);
    }

    .is-moderate {
      background: var(--accent-soft);
      border: 1px solid var(--accent-border);
      color: var(--accent-ink);
    }

    .is-busy {
      background: var(--danger-soft);
      border: 1px solid var(--danger-border);
      color: var(--danger);
    }
  `,
})
export class LiveStatusChip {
  readonly status = input<LiveStatus>('unknown');
  readonly updatedAt = input<string | null>(null);

  protected readonly label = computed(() => liveStatusLabel(this.status()));
  protected readonly updatedTime = computed(() => timeLabelSaoPaulo(this.updatedAt()));
}

/** Tags do local (chips discretos; `max` limita e o resto vira "+N"). */
@Component({
  selector: 'app-place-tags',
  template: `
    @for (tag of visible(); track tag) {
      <span class="tag-chip">{{ tag }}</span>
    }
    @if (hiddenCount() > 0) {
      <span class="tag-chip tag-more">+{{ hiddenCount() }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
    }

    .tag-chip {
      display: inline-flex;
      align-items: center;
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      background: var(--surface);
      border: 1px dashed var(--border-strong);
      color: var(--text-2);
      font-size: 0.83rem;
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .tag-more {
      color: var(--muted);
    }
  `,
})
export class PlaceTags {
  readonly tags = input<readonly string[]>([]);
  /** Limite de chips (0 = todas); o resto vira "+N". */
  readonly max = input(0);

  protected readonly visible = computed(() => {
    const all = this.tags();
    const max = this.max();
    return max > 0 ? all.slice(0, max) : all;
  });

  protected readonly hiddenCount = computed(() =>
    Math.max(0, this.tags().length - this.visible().length),
  );
}
