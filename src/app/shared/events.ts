import { Component, computed, input, signal } from '@angular/core';
import { resolvePhotoUrl } from './parking-photo';
import {
  PlaceEventCategory,
  PlaceEventResponse,
  TodayEventResponse,
} from './models';

/**
 * Peças compartilhadas da agenda de eventos e happy hour: categorias
 * com rótulo/ícone, formatação de horário e data em português e o
 * selo "Hoje/Agora" dos cards de busca/favoritos.
 */

export interface EventCategoryMeta {
  code: PlaceEventCategory;
  label: string;
}

/** Categorias na ordem do seletor do editor do dono. */
export const EVENT_CATEGORIES: EventCategoryMeta[] = [
  { code: 'liveMusic', label: 'Música ao vivo' },
  { code: 'happyHour', label: 'Happy hour' },
  { code: 'feijoada', label: 'Feijoada' },
  { code: 'sportsTv', label: 'Esporte na TV' },
  { code: 'party', label: 'Festa' },
  { code: 'promotion', label: 'Promoção' },
  { code: 'other', label: 'Outro' },
];

export function eventCategoryLabel(category: PlaceEventCategory): string {
  return EVENT_CATEGORIES.find((meta) => meta.code === category)?.label ?? 'Evento';
}

/** Ícone discreto da categoria (mesmo traço dos outros ícones do front). */
@Component({
  selector: 'app-event-category-icon',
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
      aria-hidden="true">
      @switch (category()) {
        @case ('liveMusic') {
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        }
        @case ('happyHour') {
          <path d="M4 4h16l-8 9Z" />
          <path d="M12 13v6" />
          <path d="M8.5 21h7" />
          <path d="m15.5 4.5 2.8-2.3" />
        }
        @case ('feijoada') {
          <path d="M3.5 12.5h17a8.5 8.5 0 0 1-17 0Z" />
          <path d="M8.5 9c0-1.6 1.2-1.8 1.2-3.4M13 9c0-1.6 1.2-1.8 1.2-3.4" />
        }
        @case ('sportsTv') {
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="m10.5 9.8 4 2.2-4 2.2Z" />
          <path d="M9.5 21h5" />
        }
        @case ('party') {
          <path d="M12 3.5 13.7 8.6 19 10l-5.3 1.4L12 16.5l-1.7-5.1L5 10l5.3-1.4Z" />
          <path d="M18.8 15.8l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7Z" />
        }
        @case ('promotion') {
          <path d="M19 5 5 19" />
          <circle cx="7" cy="7" r="2.6" />
          <circle cx="17" cy="17" r="2.6" />
        }
        @default {
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18" />
          <path d="M8 3v4M16 3v4" />
        }
      }
    </svg>
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
  `,
})
export class EventCategoryIcon {
  readonly category = input.required<PlaceEventCategory>();
  readonly size = input(15);
}

/**
 * Selo discreto do card quando o local tem evento hoje:
 * "Hoje: música ao vivo às 20h" ou, acontecendo, "Agora: happy hour
 * · até 21h" (verde, com ponto pulsante). Busca e favoritos usam o
 * mesmo card, então o selo aparece nos dois.
 */
@Component({
  selector: 'app-today-event-badge',
  imports: [EventCategoryIcon],
  template: `
    <span class="today-event-badge" [class.is-ongoing]="event().isOngoing">
      @if (thumbSrc(); as src) {
        <img class="today-event-thumb" [src]="src" alt="" loading="lazy" decoding="async" (error)="thumbFailed.set(true)" />
      } @else if (event().isOngoing) {
        <span class="ongoing-dot" aria-hidden="true"></span>
      } @else {
        <app-event-category-icon [category]="event().category" [size]="13" />
      }
      <span class="today-event-label">{{ label() }}</span>
    </span>
  `,
  styles: `
    :host { display: inline-flex; max-width: 100%; min-width: 0; }
    .today-event-badge {
      display: inline-flex; align-items: center; gap: 0.38rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem; border-radius: 999px;
      font-size: 0.83rem; font-weight: 700; white-space: nowrap;
      background: var(--accent-soft); color: var(--accent-ink);
      border: 1px solid var(--accent-border); font-variant-numeric: tabular-nums;
    }
    .today-event-label {
      min-width: 0; overflow: hidden; text-overflow: ellipsis;
    }
    .today-event-badge.is-ongoing {
      background: var(--success-soft); color: var(--success);
      border-color: var(--success-border);
    }
    .today-event-thumb {
      width: 20px; height: 20px; flex: none; border-radius: 50%;
      object-fit: cover; border: 1px solid var(--accent-border);
    }
    .ongoing-dot {
      width: 7px; height: 7px; flex: none; border-radius: 50%;
      background: currentColor;
      animation: event-pulse 1.6s ease-in-out infinite;
    }
    @keyframes event-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.35; }
    }
    @media (prefers-reduced-motion: reduce) {
      .ongoing-dot { animation: none; }
    }
  `,
})
export class TodayEventBadge {
  readonly event = input.required<TodayEventResponse>();
  protected readonly label = computed(() => todayEventLabel(this.event()));
  protected readonly thumbFailed = signal(false);
  /** Miniatura do banner no selo; sem banner/erro de carga = ícone como antes. */
  protected readonly thumbSrc = computed(() =>
    this.thumbFailed() ? null : resolvePhotoUrl(this.event().imageUrl),
  );
}

/** Texto do selo de hoje (card e popup do pino usam o mesmo). */
export function todayEventLabel(event: TodayEventResponse): string {
  const category = lowerFirst(eventCategoryLabel(event.category));
  return event.isOngoing
    ? `Agora: ${category} · até ${hourLabel(event.endTime)}`
    : `Hoje: ${category} às ${hourLabel(event.startTime)}`;
}

/** "20:00" -> "20h"; "20:30" -> "20h30"; "02:00" -> "2h". */
export function hourLabel(time: string): string {
  const [hour, minute] = time.split(':');
  const hourNumber = Number(hour);
  if (!Number.isFinite(hourNumber)) return time;
  return minute && minute !== '00' ? `${hourNumber}h${minute}` : `${hourNumber}h`;
}

/** "18:00" + "21:00" -> "18h–21h". */
export function timeRangeLabel(startTime: string, endTime: string): string {
  return `${hourLabel(startTime)}–${hourLabel(endTime)}`;
}

/** Fim antes do início = vira a madrugada ("HH:mm" compara como texto). */
export function crossesMidnightOf(startTime: string, endTime: string): boolean {
  return !!startTime && !!endTime && endTime < startTime;
}

/** "Toda sexta", "Todo sábado" (weekday: 0 = domingo … 6 = sábado). */
export function everyWeekdayLabel(weekday: number | null): string {
  switch (weekday) {
    case 0:
      return 'Todo domingo';
    case 1:
      return 'Toda segunda';
    case 2:
      return 'Toda terça';
    case 3:
      return 'Toda quarta';
    case 4:
      return 'Toda quinta';
    case 5:
      return 'Toda sexta';
    case 6:
      return 'Todo sábado';
    default:
      return 'Toda semana';
  }
}

/**
 * Quando o evento acontece, para a lista do dono:
 * semanal "Toda sexta · 18h–21h", único "sex, 26 de dez · 20h–23h".
 * A virada de madrugada vai em selo próprio na tela.
 */
export function eventScheduleLabel(event: PlaceEventResponse): string {
  const range = timeRangeLabel(event.startTime, event.endTime);
  return event.recurrence === 'weekly'
    ? `${everyWeekdayLabel(event.weekday)} · ${range}`
    : `${eventDateLabel(event.eventDate)} · ${range}`;
}

/** "2026-12-26" -> "sex, 26 de dez" (ano só quando não é o atual). */
export function eventDateLabel(isoDate: string | null): string {
  const date = parseIsoDate(isoDate);
  if (!date) return 'Data não informada';
  const weekday = shortPtBr(date, { weekday: 'short' });
  const month = shortPtBr(date, { month: 'short' });
  const year =
    date.getFullYear() !== new Date().getFullYear() ? ` de ${date.getFullYear()}` : '';
  return `${weekday}, ${date.getDate()} de ${month}${year}`;
}

/**
 * Rótulo do grupo de um dia na agenda pública: "Hoje", "Amanhã" ou
 * "Sex, 26 de dez". Hoje/amanhã contam no fuso America/Sao_Paulo,
 * igual ao servidor (isToday já vem pronto; amanhã é derivado).
 */
export function occurrenceDayLabel(isoDate: string, isToday: boolean): string {
  if (isToday) return 'Hoje';
  if (isoDate === tomorrowInSaoPaulo()) return 'Amanhã';
  const label = eventDateLabel(isoDate);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** "yyyy-MM-dd" -> Date local (sem deslocar o dia por fuso). */
function parseIsoDate(isoDate: string | null): Date | null {
  if (!isoDate) return null;
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Parte curta em pt-BR sem o ponto final ("sex." -> "sex"). */
function shortPtBr(date: Date, options: Intl.DateTimeFormatOptions): string {
  return date.toLocaleDateString('pt-BR', options).replace(/\.$/, '');
}

/** Amanhã em America/Sao_Paulo, como "yyyy-MM-dd". */
function tomorrowInSaoPaulo(): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const date = parseIsoDate(today);
  if (!date) return '';
  date.setDate(date.getDate() + 1);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
