import { Component, computed, input, signal } from '@angular/core';
import { formatMenuPrice } from './menu';
import type { ReservationResponse } from './models';
import { resolvePhotoUrl } from './parking-photo';

/**
 * Peças compartilhadas da agenda de verdade do estúdio de beleza:
 * duração do serviço ("45 min"), avatar do profissional (foto ou
 * iniciais no tema) e os dias da grade no fuso America/Sao_Paulo
 * (o mesmo do "aberto agora" e das reservas).
 */

const SP = 'America/Sao_Paulo';

/** "45 min" / "90 min"; inválido/ausente cai no padrão de 30. */
export function serviceDurationLabel(minutes: number | null | undefined): string {
  const value = typeof minutes === 'number' && minutes > 0 ? Math.round(minutes) : 30;
  return `${value} min`;
}

/**
 * Linha dos serviços de um agendamento: "Corte + Barba · 75 min ·
 * R$ 80,00" (vários serviços somam duração e preço; preço total
 * zero/ausente é "consultar" e fica fora). API antiga sem a lista
 * cai no snapshot resumido (serviceName já vem unido). Null na
 * reserva genérica.
 */
export function reservationServicesLabel(
  reservation: ReservationResponse,
): string | null {
  const names = reservation.services?.length
    ? reservation.services.map((service) => service.name).join(' + ')
    : reservation.serviceName;
  if (!names) return null;
  const parts = [names];
  if (reservation.serviceDurationMinutes) {
    parts.push(serviceDurationLabel(reservation.serviceDurationMinutes));
  }
  if (reservation.servicePrice && reservation.servicePrice > 0) {
    parts.push(formatMenuPrice(reservation.servicePrice));
  }
  return parts.join(' · ');
}

/** Iniciais para o avatar sem foto: "Ana Paula" -> "AP", "Ana" -> "A". */
export function professionalInitials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

/**
 * Avatar do profissional: foto quando há (e carrega); senão iniciais
 * em azul-petróleo/champanhe. O tamanho quem manda é a classe do pai.
 */
@Component({
  selector: 'app-professional-avatar',
  template: `
    @if (src() && !failed()) {
      <img class="avatar-img" [src]="src()" [alt]="'Foto de ' + name()" loading="lazy" (error)="failed.set(true)" />
    } @else {
      <span class="avatar-initials" role="img" [attr.aria-label]="name()">{{ initials() }}</span>
    }
  `,
  styles: `
    :host { display: block; overflow: hidden; border-radius: 50%; background: var(--primary-soft); }
    .avatar-img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .avatar-initials {
      display: grid; place-items: center; width: 100%; height: 100%;
      font-weight: 800; color: var(--heading);
      background:
        radial-gradient(120% 140% at 85% 0%, rgb(198 165 107 / 0.45), transparent 55%),
        linear-gradient(135deg, var(--accent-soft) 0%, var(--primary-soft) 100%);
    }
  `,
})
export class ProfessionalAvatar {
  readonly photoUrl = input<string | null>(null);
  readonly name = input('');
  protected readonly failed = signal(false);
  protected readonly src = computed(() => resolvePhotoUrl(this.photoUrl()));
  protected readonly initials = computed(() => professionalInitials(this.name()));
}

/** Um dia da grade: chave "YYYY-MM-DD" (fuso SP) + rótulos dos chips. */
export interface StudioDayOption {
  /** "2027-01-02" — o que vai no ?date= da grade. */
  date: string;
  /** "sáb." */
  weekdayShort: string;
  /** "02" */
  dayLabel: string;
  /** "jan." */
  monthShort: string;
  /** "sábado, 2 de janeiro" (aria-label / resumo). */
  longLabel: string;
  isToday: boolean;
}

const WEEKDAY_SHORT = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];
const WEEKDAY_LONG = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];
const MONTH_SHORT = [
  'jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.',
  'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.',
];
const MONTH_LONG = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

/** Hoje em America/Sao_Paulo como "YYYY-MM-DD". */
export function todayKeyInSaoPaulo(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: SP });
}

/**
 * Próximos dias da grade a partir de hoje (SP), no máximo 30 e sem
 * passar da antecedência máxima do servidor. maxAdvanceDays ausente/
 * inválido (API antiga) = 14 dias.
 */
export function studioDayOptions(maxAdvanceDays: number | null | undefined): StudioDayOption[] {
  const parsed = typeof maxAdvanceDays === 'number' ? Math.floor(maxAdvanceDays) : NaN;
  const count = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 30) : 14;
  const [year, month, day] = todayKeyInSaoPaulo().split('-').map(Number);
  const days: StudioDayOption[] = [];
  for (let offset = 0; offset < count; offset++) {
    // Calendário puro em UTC: somar dias na chave não sofre com fuso.
    const date = new Date(Date.UTC(year, month - 1, day + offset));
    const key = [
      date.getUTCFullYear(),
      String(date.getUTCMonth() + 1).padStart(2, '0'),
      String(date.getUTCDate()).padStart(2, '0'),
    ].join('-');
    days.push({
      date: key,
      weekdayShort: WEEKDAY_SHORT[date.getUTCDay()],
      dayLabel: String(date.getUTCDate()).padStart(2, '0'),
      monthShort: MONTH_SHORT[date.getUTCMonth()],
      longLabel: `${WEEKDAY_LONG[date.getUTCDay()]}, ${date.getUTCDate()} de ${MONTH_LONG[date.getUTCMonth()]}`,
      isToday: offset === 0,
    });
  }
  return days;
}

/** "09:30" no fuso de São Paulo, a partir do ISO UTC do slot. */
export function studioSlotTimeLabel(startsAtUtc: string): string {
  const date = new Date(startsAtUtc);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: SP,
  });
}

/** "sábado, 2 de janeiro · 09:30–10:15" (resumo/confirmação, fuso SP). */
export function studioWhenLabel(startsAtUtc: string, endsAtUtc?: string | null): string {
  const start = new Date(startsAtUtc);
  if (Number.isNaN(start.getTime())) return '';
  const day = start.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: SP,
  });
  const end = endsAtUtc ? new Date(endsAtUtc) : null;
  const endLabel =
    end && !Number.isNaN(end.getTime()) ? `–${studioSlotTimeLabel(endsAtUtc!)}` : '';
  return `${day} · ${studioSlotTimeLabel(startsAtUtc)}${endLabel}`;
}
