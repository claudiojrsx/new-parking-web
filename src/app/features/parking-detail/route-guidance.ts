import type { RouteStep, UserPosition } from '../../core/traffic.service';

/**
 * Lógica pura do passo a passo da rota no detalhe (sem Angular nem
 * Leaflet, para dar para conferir isolada): projeção da posição na
 * linha da rota, avanço automático da manobra, detecção de saída da
 * rota (com freio de recálculo), formatação de distância e ícone por
 * código de manobra da TomTom.
 *
 * A linha desenhada é [posição de partida, ...points, local]: a
 * origem da API vem arredondada (grade de cache), então o primeiro
 * trecho liga a posição real ao início da linha — sem ele, a pessoa
 * já nasceria "fora da rota". As distâncias dos passos
 * (distanceFromStartMeters) contam da origem da API; a projeção
 * desconta esse primeiro trecho e corrige a escala (a linha
 * amostrada corta curvas e fica um pouco mais curta que a distância
 * real da rota).
 */

/** Distância da linha acima disso = fora da rota. */
export const OFF_ROUTE_DISTANCE_METERS = 60;
/** Tempo contínuo fora da linha antes de recalcular. */
export const OFF_ROUTE_SUSTAINED_MS = 5000;
/** Freio mínimo entre recálculos (protege a cota da TomTom). */
export const RECALCULATE_MIN_INTERVAL_MS = 30000;
/**
 * GPS com precisão pior que isso não decide saída de rota: o erro do
 * aparelho sozinho passaria dos 60 m e recalcularia à toa.
 */
export const OFF_ROUTE_MAX_ACCURACY_METERS = 50;

export interface RouteGeometry {
  /** Linha desenhada: partida real, points da API e o local. */
  line: [number, number][];
  /** Distância acumulada (m) da linha até cada ponto dela. */
  cumulativeMeters: number[];
  /** Comprimento do trecho partida -> primeiro point da API. */
  originOffsetMeters: number;
  /** Correção linha amostrada -> distância real da rota. */
  scale: number;
}

export interface RouteProjection {
  /** Distância (m) da posição até o trecho mais perto da linha. */
  distanceToLineMeters: number;
  /**
   * Quanto já se andou (m) na escala dos passos: 0 na origem da API,
   * distanceKm*1000 na chegada. Negativo = ainda no trecho inicial.
   */
  alongMeters: number;
  /** Ponto projetado na linha (snap do marcador na via). */
  snapped: UserPosition;
  /** Rumo do trecho da via nesse ponto (graus, 0 = norte). */
  segmentBearingDeg: number;
}

/** Distância em linha reta entre dois pontos, em metros. */
export function haversineMeters(from: UserPosition, to: UserPosition): number {
  const earthRadiusMeters = 6371000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLatitude = toRadians(to.latitude - from.latitude);
  const deltaLongitude = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(deltaLongitude / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function buildRouteGeometry(
  from: UserPosition,
  points: [number, number][],
  destination: UserPosition,
  distanceKm: number,
): RouteGeometry {
  const line: [number, number][] = [
    [from.latitude, from.longitude],
    ...points,
    [destination.latitude, destination.longitude],
  ];
  const cumulativeMeters = [0];
  for (let i = 1; i < line.length; i++) {
    const segment = haversineMeters(
      { latitude: line[i - 1][0], longitude: line[i - 1][1] },
      { latitude: line[i][0], longitude: line[i][1] },
    );
    cumulativeMeters.push(cumulativeMeters[i - 1] + segment);
  }
  const originOffsetMeters = cumulativeMeters[1] ?? 0;
  // Só os points da API (sem partida/local) representam a rota cuja
  // distância real é distanceKm.
  const pointsLengthMeters =
    (cumulativeMeters[cumulativeMeters.length - 2] ?? 0) - originOffsetMeters;
  const realMeters =
    Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm * 1000 : 0;
  const rawScale =
    pointsLengthMeters > 0 && realMeters > 0
      ? realMeters / pointsLengthMeters
      : 1;
  // Escala fora dessa faixa é dado estranho (rota curtíssima, origem
  // longe da linha): melhor não corrigir do que distorcer o avanço.
  const scale = rawScale >= 0.85 && rawScale <= 1.2 ? rawScale : 1;
  return { line, cumulativeMeters, originOffsetMeters, scale };
}

/**
 * Projeta a posição no trecho mais perto da linha (busca na linha
 * inteira: no máximo ~1.500 pontos, barato a cada atualização do
 * GPS). Rota que passa perto de si mesma pode projetar no trecho
 * errado — o avanço da manobra é monotônico e segura o pior caso.
 */
export function projectOnRoute(
  geometry: RouteGeometry,
  position: UserPosition,
): RouteProjection {
  const { line, cumulativeMeters, originOffsetMeters, scale } = geometry;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestAlong = 0;
  let bestSnapped: UserPosition = position;
  let bestBearing = 0;
  for (let i = 1; i < line.length; i++) {
    const [latA, lngA] = line[i - 1];
    const [latB, lngB] = line[i];
    // Metros locais a partir de A (equiretangular; trecho curto).
    const metersPerDegreeLat = 111132.92;
    const metersPerDegreeLng =
      111319.49 * Math.cos((latA * Math.PI) / 180);
    const bx = (lngB - lngA) * metersPerDegreeLng;
    const by = (latB - latA) * metersPerDegreeLat;
    const px = (position.longitude - lngA) * metersPerDegreeLng;
    const py = (position.latitude - latA) * metersPerDegreeLat;
    const lengthSquared = bx * bx + by * by;
    const t =
      lengthSquared === 0
        ? 0
        : Math.min(1, Math.max(0, (px * bx + py * by) / lengthSquared));
    const dx = px - t * bx;
    const dy = py - t * by;
    const distance = Math.hypot(dx, dy);
    if (distance < bestDistance) {
      bestDistance = distance;
      const segmentMeters = cumulativeMeters[i] - cumulativeMeters[i - 1];
      bestAlong = cumulativeMeters[i - 1] + t * segmentMeters;
      bestSnapped = {
        latitude: latA + t * (latB - latA),
        longitude: lngA + t * (lngB - lngA),
      };
      bestBearing = ((Math.atan2(bx, by) * 180) / Math.PI + 360) % 360;
    }
  }
  return {
    distanceToLineMeters: bestDistance,
    alongMeters: (bestAlong - originOffsetMeters) * scale,
    snapped: bestSnapped,
    segmentBearingDeg: bestBearing,
  };
}

/**
 * Índice inicial do cartão: a partida (DEPART) já é o agora, então a
 * próxima manobra é o passo seguinte. Rota de um passo só fica nele.
 */
export function initialStepIndex(steps: RouteStep[]): number {
  if (steps.length > 1 && steps[0].maneuver === 'DEPART') return 1;
  return 0;
}

/**
 * Avanço automático: a manobra atual é dada como feita quando a
 * posição projetada passa do ponto dela (com folga de 15 m, para o
 * cartão virar logo depois da esquina, não antes) ou quando a
 * pessoa chega a até 20 m do ponto já na altura dele na rota.
 * Nunca volta e nunca passa da última (a chegada fica no cartão).
 */
export function advanceStepIndex(
  steps: RouteStep[],
  currentIndex: number,
  alongMeters: number,
  position: UserPosition,
): number {
  let index = Math.min(Math.max(currentIndex, 0), Math.max(steps.length - 1, 0));
  while (index < steps.length - 1) {
    const step = steps[index];
    const offset = step.distanceFromStartMeters;
    const passedAlong = Number.isFinite(offset) && alongMeters >= offset + 15;
    const reachedPoint =
      Number.isFinite(offset) &&
      alongMeters >= offset - 20 &&
      typeof step.latitude === 'number' &&
      typeof step.longitude === 'number' &&
      haversineMeters(position, {
        latitude: step.latitude,
        longitude: step.longitude,
      }) <= 20;
    if (!passedAlong && !reachedPoint) break;
    index++;
  }
  return index;
}

/**
 * Distância da posição atual até o ponto da manobra (linha reta, é o
 * "em X m" do cartão). Sem ponto na manobra, estima pelo que falta
 * na rota (offset do passo menos o já andado); sem nada, null.
 */
export function distanceToStepMeters(
  step: RouteStep,
  position: UserPosition | null,
  alongMeters: number | null,
): number | null {
  if (
    position &&
    typeof step.latitude === 'number' &&
    typeof step.longitude === 'number' &&
    Number.isFinite(step.latitude) &&
    Number.isFinite(step.longitude)
  ) {
    return haversineMeters(position, {
      latitude: step.latitude,
      longitude: step.longitude,
    });
  }
  if (alongMeters !== null && Number.isFinite(step.distanceFromStartMeters)) {
    return Math.max(0, step.distanceFromStartMeters - alongMeters);
  }
  return null;
}

/** "300 m" / "1,2 km" (metros arredondados de 10 em 10). */
export function formatDistanceMeters(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) {
    return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  }
  const km = meters / 1000;
  return `${km.toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} km`;
}

export interface OffRouteDecision {
  /** Desde quando está fora da linha (null = dentro dela). */
  offRouteSince: number | null;
  /** Recalcular agora? */
  recalculate: boolean;
}

/**
 * Saída da rota: só recalcula depois de ficar mais de 60 m da linha
 * por alguns segundos seguidos, com o freio mínimo entre recálculos
 * e GPS preciso o bastante para a decisão valer. Chegou, já está
 * recalculando ou voltou para a linha: nada acontece (e o relógio
 * da saída zera ao voltar).
 */
export function offRouteDecision(input: {
  distanceToLineMeters: number;
  accuracyMeters: number | null;
  now: number;
  offRouteSince: number | null;
  lastRouteFetchAt: number;
  recalculating: boolean;
  arrived: boolean;
}): OffRouteDecision {
  const {
    distanceToLineMeters,
    accuracyMeters,
    now,
    offRouteSince,
    lastRouteFetchAt,
    recalculating,
    arrived,
  } = input;
  if (
    arrived ||
    recalculating ||
    !Number.isFinite(distanceToLineMeters) ||
    distanceToLineMeters <= OFF_ROUTE_DISTANCE_METERS
  ) {
    return { offRouteSince: null, recalculate: false };
  }
  if (
    accuracyMeters !== null &&
    Number.isFinite(accuracyMeters) &&
    accuracyMeters > OFF_ROUTE_MAX_ACCURACY_METERS
  ) {
    // GPS impreciso: nem começa a contar a saída.
    return { offRouteSince: null, recalculate: false };
  }
  const since = offRouteSince ?? now;
  const sustained = now - since >= OFF_ROUTE_SUSTAINED_MS;
  const brakeReleased = now - lastRouteFetchAt >= RECALCULATE_MIN_INTERVAL_MS;
  return { offRouteSince: since, recalculate: sustained && brakeReleased };
}

/** Ícone da manobra: caminho SVG (viewBox 24) + transformação. */
export interface ManeuverIcon {
  path: string;
  transform: string | null;
}

const STRAIGHT_PATH = 'M12 21 V5.5 M6 11 L12 5 L18 11';
const TURN_RIGHT_PATH =
  'M6 21 V11 a4 4 0 0 1 4 -4 h6.5 M13.5 3.5 L17 7 L13.5 10.5';
const MIRROR = 'translate(24 0) scale(-1 1)';

/**
 * Código da TomTom -> seta. Esquerda é o espelho da direita; código
 * desconhecido/ausente vira "seguir em frente" (a TomTom pode criar
 * códigos novos e o cartão não pode quebrar por isso).
 */
export function maneuverIcon(maneuver: string | null | undefined): ManeuverIcon {
  switch (maneuver) {
    case 'DEPART':
      // Seta de navegação (partida).
      return { path: 'M12 3 L19 21 L12 16.5 L5 21 Z', transform: null };
    case 'KEEP_RIGHT':
      return { path: STRAIGHT_PATH, transform: 'rotate(22 12 12)' };
    case 'KEEP_LEFT':
      return { path: STRAIGHT_PATH, transform: 'rotate(-22 12 12)' };
    case 'BEAR_RIGHT':
    case 'SWITCH_PARALLEL_ROAD':
      return { path: STRAIGHT_PATH, transform: 'rotate(42 12 12)' };
    case 'BEAR_LEFT':
      return { path: STRAIGHT_PATH, transform: 'rotate(-42 12 12)' };
    case 'TURN_RIGHT':
    case 'TAKE_EXIT':
    case 'MOTORWAY_EXIT_RIGHT':
      return { path: TURN_RIGHT_PATH, transform: null };
    case 'TURN_LEFT':
    case 'MOTORWAY_EXIT_LEFT':
      return { path: TURN_RIGHT_PATH, transform: MIRROR };
    case 'SHARP_RIGHT':
      return { path: STRAIGHT_PATH, transform: 'rotate(128 12 12)' };
    case 'SHARP_LEFT':
      return { path: STRAIGHT_PATH, transform: 'rotate(-128 12 12)' };
    case 'MAKE_UTURN':
    case 'TRY_MAKE_UTURN':
      return {
        path: 'M17 21 V10 a5 5 0 0 0 -10 0 v2.5 M3.5 9.5 L7 13 L10.5 9.5',
        transform: null,
      };
    case 'ENTER_MOTORWAY':
    case 'ENTER_FREEWAY':
    case 'ENTER_HIGHWAY':
    case 'ENTRANCE_RAMP':
    case 'SWITCH_MAIN_ROAD':
      // Confluência: via lateral entrando na principal.
      return {
        path: 'M6 21 v-4.5 c0 -5 6 -6 10 -9.5 M12.5 4 L16.5 6.8 L13.8 11',
        transform: null,
      };
    case 'ROUNDABOUT_CROSS':
    case 'ROUNDABOUT_RIGHT':
    case 'ROUNDABOUT_LEFT':
    case 'ROUNDABOUT_BACK': {
      const rotate =
        maneuver === 'ROUNDABOUT_RIGHT'
          ? 'rotate(45 12 12)'
          : maneuver === 'ROUNDABOUT_LEFT'
            ? 'rotate(-45 12 12)'
            : maneuver === 'ROUNDABOUT_BACK'
              ? 'rotate(160 12 12)'
              : null;
      return {
        path: 'M20 12.5 a8 8 0 1 1 -2.4 -5.7 M20.8 3.2 v4.2 h-4.2',
        transform: rotate,
      };
    }
    case 'ARRIVE':
    case 'ARRIVE_LEFT':
    case 'ARRIVE_RIGHT':
    case 'WAYPOINT_LEFT':
    case 'WAYPOINT_RIGHT':
    case 'WAYPOINT_REACHED':
      // Bandeira de chegada (inclinada para o lado do destino).
      return {
        path: 'M5.5 21 V4 M5.5 4.5 H17 L14.2 8.2 L17 12 H5.5',
        transform:
          maneuver === 'ARRIVE_LEFT' || maneuver === 'WAYPOINT_LEFT'
            ? 'rotate(-14 12 12)'
            : maneuver === 'ARRIVE_RIGHT' || maneuver === 'WAYPOINT_RIGHT'
              ? 'rotate(14 12 12)'
              : null,
      };
    case 'TAKE_FERRY':
      return {
        path: 'M3 14.5 c2 -2 4 -2 6 0 s4 2 6 0 4 -2 6 0 M3 19.5 c2 -2 4 -2 6 0 s4 2 6 0 4 -2 6 0',
        transform: null,
      };
    case 'STRAIGHT':
    case 'FOLLOW':
    default:
      return { path: STRAIGHT_PATH, transform: null };
  }
}
