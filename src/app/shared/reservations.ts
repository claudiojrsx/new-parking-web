import { PlaceType, ReservationResponse, ReservationStatus } from './models';

/**
 * Peças compartilhadas da reserva de mesa, vaga e horário: rótulos por
 * tipo de local (mesa em quiosque/bar/pizzaria/café/sorveteria/padaria/churrascaria, vaga em
 * estacionamento, horário no estúdio de beleza), selos de status
 * em pt-BR e formatação de data/hora no fuso America/Sao_Paulo (o
 * mesmo fuso do "aberto agora" e das métricas).
 *
 * Regra do produto (texto honesto na tela): a Maré só leva o pedido —
 * quem confirma é o local, e não há pagamento nem sinal pela Maré.
 */

/** Ícone de calendário (reservas), mesmo traço dos outros ícones. */
export const CALENDAR_ICON_PATHS = [
  'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  'M4 10h16',
  'M8 3v4M16 3v4',
  'm9.2 15.4 2 2 3.6-3.8',
];

/** Durações aceitas pelo servidor, com o rótulo do formulário. */
export const RESERVATION_DURATIONS: { minutes: number; label: string }[] = [
  { minutes: 60, label: '1 hora' },
  { minutes: 120, label: '2 horas' },
  { minutes: 180, label: '3 horas' },
  { minutes: 240, label: '4 horas' },
];

/** Rótulos da reserva conforme o tipo: mesa × vaga × horário (estúdio). */
export interface ReservationUnit {
  /** "mesa" / "vaga" / "horário" */
  singular: string;
  /** "mesas" / "vagas" / "horários" */
  plural: string;
  /** "sua mesa" / "sua vaga" / "seu horário" (gênero certo na frase) */
  possessive: string;
  /** "uma mesa" / "uma vaga" / "um horário" */
  indefinite: string;
  /** "a mesa" / "a vaga" / "o horário" */
  definite: string;
  /** "da mesa" / "da vaga" / "do horário" */
  ofDefinite: string;
  /** "Reservar uma mesa" / "Reservar uma vaga" / "Reservar um horário" */
  title: string;
  /** Campo de quantidade: "Pessoas" / "Veículos" */
  partyLabel: string;
  /** Ajuda da capacidade do dono. */
  capacityHint: string;
}

export function reservationUnit(type: PlaceType | null | undefined): ReservationUnit {
  if (type === 'parking') {
    return {
      singular: 'vaga',
      plural: 'vagas',
      possessive: 'sua vaga',
      indefinite: 'uma vaga',
      definite: 'a vaga',
      ofDefinite: 'da vaga',
      title: 'Reservar uma vaga',
      partyLabel: 'Veículos',
      capacityHint: 'Quantas vagas você guarda para reservas ao mesmo tempo.',
    };
  }
  if (type === 'beautyStudio') {
    return {
      singular: 'horário',
      plural: 'horários',
      possessive: 'seu horário',
      indefinite: 'um horário',
      definite: 'o horário',
      ofDefinite: 'do horário',
      title: 'Reservar um horário',
      partyLabel: 'Pessoas',
      capacityHint: 'Quantos horários você atende ao mesmo tempo.',
    };
  }
  return {
    singular: 'mesa',
    plural: 'mesas',
    possessive: 'sua mesa',
    indefinite: 'uma mesa',
    definite: 'a mesa',
    ofDefinite: 'da mesa',
    title: 'Reservar uma mesa',
    partyLabel: 'Pessoas',
    capacityHint: 'Quantas mesas você guarda para reservas ao mesmo tempo.',
  };
}

/** Status em pt-BR + classe do selo (cores no CSS de cada tela). */
export const RESERVATION_STATUS_META: Record<
  ReservationStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Aguardando confirmação', className: 'is-pending' },
  confirmed: { label: 'Confirmada', className: 'is-confirmed' },
  rejected: { label: 'Recusada', className: 'is-rejected' },
  cancelled: { label: 'Cancelada', className: 'is-cancelled' },
  completed: { label: 'Concluída', className: 'is-completed' },
  noShow: { label: 'Não compareceu', className: 'is-no-show' },
  expired: { label: 'Expirada', className: 'is-expired' },
};

export function reservationStatusLabel(status: ReservationStatus): string {
  return RESERVATION_STATUS_META[status]?.label ?? status;
}

export function reservationStatusClass(status: ReservationStatus): string {
  return RESERVATION_STATUS_META[status]?.className ?? '';
}

/** Opções do filtro de status do dono ('' = todos). */
export const RESERVATION_STATUS_FILTERS: { value: ReservationStatus | ''; label: string }[] = [
  { value: '', label: 'Todos os status' },
  { value: 'pending', label: 'Aguardando confirmação' },
  { value: 'confirmed', label: 'Confirmadas' },
  { value: 'completed', label: 'Concluídas' },
  { value: 'rejected', label: 'Recusadas' },
  { value: 'cancelled', label: 'Canceladas' },
  { value: 'noShow', label: 'Não compareceu' },
  { value: 'expired', label: 'Expiradas' },
];

/** "2h", "1h"; fora da lista, "90 min". */
export function reservationDurationLabel(minutes: number): string {
  if (minutes > 0 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes} min`;
}

/** "1 pessoa" / "4 pessoas" / "1 veículo" / "2 veículos". */
export function reservationPartyLabel(
  type: PlaceType | null | undefined,
  partySize: number,
): string {
  if (type === 'parking') {
    return partySize === 1 ? '1 veículo' : `${partySize} veículos`;
  }
  return partySize === 1 ? '1 pessoa' : `${partySize} pessoas`;
}

const SP = 'America/Sao_Paulo';

function spDateKey(date: Date): string {
  return date.toLocaleDateString('en-CA', { timeZone: SP });
}

function spTime(date: Date): string {
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: SP,
  });
}

/**
 * "sex., 02/01/2027 · 19:00–21:00" no fuso de São Paulo. Se o fim cai
 * em outro dia (virada de madrugada), o dia do fim aparece também.
 */
export function reservationWhenLabel(reservation: ReservationResponse): string {
  const start = new Date(reservation.startsAtUtc);
  const end = new Date(reservation.endsAtUtc);
  if (Number.isNaN(start.getTime())) return '';
  const day = start.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: SP,
  });
  if (Number.isNaN(end.getTime())) return `${day} · ${spTime(start)}`;
  const endLabel =
    spDateKey(end) === spDateKey(start)
      ? spTime(end)
      : `${end.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: SP })} ${spTime(end)}`;
  return `${day} · ${spTime(start)}–${endLabel}`;
}

/** "Pedido em 27/12/2026 às 20:15" (fuso de São Paulo). */
export function reservationCreatedLabel(reservation: ReservationResponse): string {
  const created = new Date(reservation.createdAtUtc);
  if (Number.isNaN(created.getTime())) return '';
  const day = created.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: SP,
  });
  return `Pedido em ${day} às ${spTime(created)}`;
}

/** Começa no futuro (ainda dá para cancelar/decidir). */
export function reservationIsFuture(reservation: ReservationResponse): boolean {
  return new Date(reservation.startsAtUtc).getTime() > Date.now();
}

/** Já começou (dono pode concluir/marcar não compareceu). */
export function reservationHasStarted(reservation: ReservationResponse): boolean {
  return new Date(reservation.startsAtUtc).getTime() <= Date.now();
}

/** Visitante pode cancelar: aguardando/confirmada e ainda não começou. */
export function visitorCanCancel(reservation: ReservationResponse): boolean {
  return (
    (reservation.status === 'pending' || reservation.status === 'confirmed') &&
    reservationIsFuture(reservation)
  );
}

/** Date -> "yyyy-MM-ddTHH:mm" local, formato do input datetime-local. */
export function toDateTimeLocalValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}
