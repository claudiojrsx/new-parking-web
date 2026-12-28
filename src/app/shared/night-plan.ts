/**
 * "Noite completa" — formatação pt-BR e textos honestos da tela do
 * roteiro (bar/quiosque + estacionamento perto). Funções puras, sem
 * estado: a tela (features/night-plan) só monta o layout.
 */

import type {
  NightPlanReason,
  NightPlanSuggestion,
  PublicParkingLotResponse,
} from './models';

const oneDecimal = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

/**
 * Distância em pt-BR: abaixo de 1 km em metros ("350 m"), a partir de
 * 1 km com uma casa decimal e vírgula ("1,2 km", "2 km").
 */
export function formatDistanceKm(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return 'distância não informada';
  if (distanceKm < 1) return `${Math.round(distanceKm * 1000)} m`;
  return `${oneDecimal.format(distanceKm)} km`;
}

/**
 * Tempo a pé como estimativa — nunca como promessa de trajeto:
 * "≈ 6 min a pé (estimativa)". Mínimo de 1 min.
 */
export function walkingLabel(walkingMinutes: number): string {
  const minutes = Number.isFinite(walkingMinutes)
    ? Math.max(1, Math.round(walkingMinutes))
    : 1;
  return `≈ ${minutes} min a pé (estimativa)`;
}

/** Selo curto de cada motivo da sugestão (reasons da API). */
export function nightPlanReasonLabel(reason: NightPlanReason): string {
  switch (reason) {
    case 'nearby':
      return 'Pertinho';
    case 'spotsAvailable':
      return 'Com vagas agora';
    case 'openNow':
      return 'Aberto agora';
    case 'coupon':
      return 'Tem cupom';
    case 'reservation':
      return 'Aceita reserva';
  }
}

export type SpotsTone = 'available' | 'full' | 'unknown';

export interface SpotsLabel {
  text: string;
  tone: SpotsTone;
}

/**
 * Vagas honestas: com vaga, a quantidade; lotado conhecido
 * (totalSpots > 0 e availableSpots = 0), "Sem vagas agora"; sem dado
 * (availability null ou totalSpots = 0, convenção da API),
 * "Vagas não informadas" — nunca inventa disponibilidade nem lotação.
 */
export function spotsLabel(place: PublicParkingLotResponse): SpotsLabel {
  const availability = place.availability;
  if (!availability || availability.totalSpots <= 0)
    return { text: 'Vagas não informadas', tone: 'unknown' };
  if (availability.availableSpots <= 0) return { text: 'Sem vagas agora', tone: 'full' };
  if (availability.availableSpots === 1)
    return { text: '1 vaga livre agora', tone: 'available' };
  return {
    text: `${availability.availableSpots} vagas livres agora`,
    tone: 'available',
  };
}

/**
 * Texto do roteiro para compartilhar/copiar — sem nenhum dado pessoal,
 * só os nomes públicos, a caminhada estimada e os links públicos dos
 * dois locais (e o do roteiro, quando `includePlanLink`).
 */
export function nightPlanShareText(
  destination: PublicParkingLotResponse,
  suggestion: NightPlanSuggestion,
  origin: string,
  includePlanLink: boolean,
): string {
  const lines = [
    'Noite completa na Maré',
    `Destino: ${destination.name} — ${origin}/local/${destination.id}`,
    `Estacionamento: ${suggestion.place.name} (${formatDistanceKm(suggestion.distanceKm)} · ${walkingLabel(suggestion.walkingMinutes)}) — ${origin}/local/${suggestion.place.id}`,
  ];
  if (includePlanLink) {
    lines.push(`Roteiro: ${origin}/local/${destination.id}/noite-completa`);
  }
  return lines.join('\n');
}
