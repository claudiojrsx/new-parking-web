import { OpeningHourResponse } from './models';

/** Nomes dos dias (índice = dayOfWeek da API: 0 = domingo … 6 = sábado). */
export const DAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

/** Ordem de exibição da semana: segunda a domingo. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Rótulo de um dia: "08:00–22:00", "18:00–02:00", "24 horas" ou "Fechado". */
export function openingDayLabel(hour: OpeningHourResponse): string {
  if (hour.isClosed) return 'Fechado';
  if (hour.is24Hours) return '24 horas';
  return `${hour.opensAt}–${hour.closesAt}`;
}

/** Dia da semana de hoje em America/Sao_Paulo (0 = domingo), igual ao cálculo da API. */
export function todayInSaoPaulo(): number {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
  }).format(new Date());
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday);
}
