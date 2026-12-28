/**
 * Peças compartilhadas de pontos e fidelidade: ícone de estrela (mesmo
 * traço dos outros ícones do front) e formatação pt-BR dos valores.
 *
 * Regra do programa (texto fechado com o produto): usar um cupom
 * vinculado à conta rende 10 pontos; recompensa é campanha com
 * pointsCost > 0, trocada pelo claim de cupom de sempre.
 */

/** Ícone de estrela (pontos/fidelidade). */
export const STAR_ICON_PATH =
  'M12 3.6l2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4-4 5.6-.8Z';

/** "1.250" — número de pontos com separador de milhar pt-BR. */
export function formatPoints(points: number): string {
  return Math.trunc(points).toLocaleString('pt-BR');
}

/** "1 ponto" / "30 pontos", já formatado. */
export function pointsLabel(points: number): string {
  return `${formatPoints(points)} ${points === 1 ? 'ponto' : 'pontos'}`;
}
