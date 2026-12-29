/**
 * Preço e vagas de estacionamento com dado DESCONHECIDO.
 *
 * Convenção da API (cadastro de local real sem fonte pública do dado):
 * preço zerado (firstHour/additionalHour = 0, diária/mensal null ou 0)
 * significa "não informado", nunca "grátis"; totalSpots = 0 significa
 * "vagas não informadas", nunca "lotado". Quem exibe usa estes helpers
 * para não transformar ausência de dado em fato (R$ 0,00 / "Sem vagas").
 */

import type { AvailabilityResponse, PriceTableResponse } from './models';

export interface KnownPrice {
  /** Rótulo curto: "1ª hora", "Hora adicional", "Diária" ou "Mensal". */
  label: string;
  value: number;
}

/** Só os preços conhecidos (> 0), na ordem de exibição. */
export function knownPrices(priceTable: PriceTableResponse | null | undefined): KnownPrice[] {
  if (!priceTable) return [];
  const prices: KnownPrice[] = [];
  if (priceTable.firstHour > 0) prices.push({ label: '1ª hora', value: priceTable.firstHour });
  if (priceTable.additionalHour > 0)
    prices.push({ label: 'Hora adicional', value: priceTable.additionalHour });
  if (priceTable.dailyRate !== null && priceTable.dailyRate > 0)
    prices.push({ label: 'Diária', value: priceTable.dailyRate });
  if (priceTable.monthlyRate !== null && priceTable.monthlyRate > 0)
    prices.push({ label: 'Mensal', value: priceTable.monthlyRate });
  return prices;
}

/**
 * Preços para os chips compactos (card, Noite completa): 1ª hora e
 * diária quando conhecidos; sem nenhum dos dois, cai para o primeiro
 * preço conhecido (ex.: só mensal). Vazio = "Preço não informado".
 */
export function chipPrices(priceTable: PriceTableResponse | null | undefined): KnownPrice[] {
  const known = knownPrices(priceTable);
  const chips = known.filter((price) => price.label === '1ª hora' || price.label === 'Diária');
  return chips.length > 0 ? chips : known.slice(0, 1);
}

export type SpotsState = 'available' | 'full' | 'unknown';

/** unknown = sem dado (sem availability ou totalSpots = 0); full = lotado conhecido. */
export function spotsState(availability: AvailabilityResponse | null | undefined): SpotsState {
  if (!availability || availability.totalSpots <= 0) return 'unknown';
  return availability.availableSpots <= 0 ? 'full' : 'available';
}
