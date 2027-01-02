import type { UserPosition } from '../../core/traffic.service';
import { haversineMeters } from './route-guidance';

/**
 * Filtro de navegação da rota (puro, testável com GPS simulado).
 *
 * Lição do teste real de carro (02/01/2027): a bússola magnética do
 * aparelho competia com o rumo do GPS mesmo em movimento e o mapa
 * girava perdido. Aqui quem manda em movimento é o deslocamento
 * (course do GPS, direção entre posições filtradas e rumo do trecho
 * da rota quando há snap); a bússola do aparelho só orienta parado
 * ou bem devagar, com histerese para não girar em semáforo.
 */

export type HeadingSource = 'gps' | 'route' | 'compass';

export interface GpsSample {
  position: UserPosition;
  /** Precisão horizontal (m); null = desconhecida. */
  accuracyMeters: number | null;
  /** Velocidade do GPS (m/s); null = desconhecida. */
  speedMps: number | null;
  /** Course do GPS (graus, 0 = norte); null parado/sem dado. */
  headingDeg: number | null;
  timestamp: number;
}

export interface NavigationState {
  /** Posição filtrada (sem tremida nem salto). */
  position: UserPosition;
  /** Velocidade estimada (m/s). */
  speedMps: number;
  /** Rumo suavizado (graus) ou null sem referência ainda. */
  headingDeg: number | null;
  headingSource: HeadingSource | null;
  timestamp: number;
}

/** Acima disso o rumo é do deslocamento, nunca da bússola. */
export const MOVING_SPEED_MPS = 3; // ~11 km/h
/** Abaixo disso (parado/semáforo) a bússola pode orientar. */
export const STOPPED_SPEED_MPS = 1.2; // ~4 km/h
/** Salto implausível: velocidade aparente acima disso é ruído. */
const MAX_PLAUSIBLE_SPEED_MPS = 55; // ~198 km/h
/** Compass só gira o mapa se mudar isso e sustentar (histerese). */
const COMPASS_HYSTERESIS_DEG = 10;
const COMPASS_SUSTAIN_MS = 600;

export function normalizeDeg(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** Diferença angular pelo caminho curto (-180..180). */
export function shortestDeltaDeg(from: number, to: number): number {
  return ((to - from) % 360 + 540) % 360 - 180;
}

/** Mistura angular pelo caminho curto (nunca gira 360 à toa). */
export function blendDeg(from: number, to: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));
  return normalizeDeg(from + shortestDeltaDeg(from, to) * w);
}

/** Rumo (graus, 0 = norte) de um ponto a outro. */
export function bearingBetween(from: UserPosition, to: UserPosition): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const deltaLng = toRad(to.longitude - from.longitude);
  const y = Math.sin(deltaLng) * Math.cos(toRad(to.latitude));
  const x =
    Math.cos(toRad(from.latitude)) * Math.sin(toRad(to.latitude)) -
    Math.sin(toRad(from.latitude)) *
      Math.cos(toRad(to.latitude)) *
      Math.cos(deltaLng);
  return normalizeDeg((Math.atan2(y, x) * 180) / Math.PI);
}

/** Ponto a `meters` de distância no rumo dado (câmera à frente). */
export function destinationPoint(
  from: UserPosition,
  bearingDeg: number,
  meters: number,
): UserPosition {
  const earthRadius = 6371000;
  const angular = meters / earthRadius;
  const bearing = (bearingDeg * Math.PI) / 180;
  const lat1 = (from.latitude * Math.PI) / 180;
  const lng1 = (from.longitude * Math.PI) / 180;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) +
      Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return {
    latitude: (lat2 * 180) / Math.PI,
    longitude: (lng2 * 180) / Math.PI,
  };
}

/**
 * Zoom alvo por velocidade: perto devagar (ver a esquina), longe
 * rápido (ver o que vem). Degraus de 0,5 para não ficar pulsando.
 */
export function targetZoomForSpeed(speedMps: number): number {
  const kmh = speedMps * 3.6;
  if (kmh < 8) return 17;
  if (kmh < 30) return 16.5;
  if (kmh < 55) return 16;
  if (kmh < 85) return 15.5;
  return 15;
}

interface PendingJump {
  position: UserPosition;
  timestamp: number;
}

export class NavigationFilter {
  private state: NavigationState | null = null;
  private pendingJump: PendingJump | null = null;
  private compassCandidate: { deg: number; since: number } | null = null;
  /** Última posição filtrada antes de parar (direção do deslocamento). */
  private anchor: UserPosition | null = null;

  reset(): void {
    this.state = null;
    this.pendingJump = null;
    this.compassCandidate = null;
    this.anchor = null;
  }

  current(): NavigationState | null {
    return this.state;
  }

  /**
   * Nova leitura do GPS. `routeBearingDeg` é o rumo do trecho da
   * rota quando a posição está snapada nela (null fora da rota).
   * Retorna null se a leitura foi descartada como salto implausível
   * (a próxima, se confirmar o lugar novo, é aceita).
   */
  update(sample: GpsSample, routeBearingDeg: number | null): NavigationState | null {
    const accuracy =
      sample.accuracyMeters !== null && Number.isFinite(sample.accuracyMeters)
        ? Math.max(3, sample.accuracyMeters)
        : 25;
    const previous = this.state;

    if (!previous) {
      this.state = {
        position: sample.position,
        speedMps: Math.max(0, sample.speedMps ?? 0),
        headingDeg:
          sample.headingDeg !== null && (sample.speedMps ?? 0) > MOVING_SPEED_MPS
            ? normalizeDeg(sample.headingDeg)
            : routeBearingDeg,
        headingSource:
          sample.headingDeg !== null && (sample.speedMps ?? 0) > MOVING_SPEED_MPS
            ? 'gps'
            : routeBearingDeg !== null
              ? 'route'
              : null,
        timestamp: sample.timestamp,
      };
      this.anchor = sample.position;
      return this.state;
    }

    const dtSeconds = Math.max(0.2, (sample.timestamp - previous.timestamp) / 1000);
    const rawDistance = haversineMeters(previous.position, sample.position);
    const impliedSpeed = rawDistance / dtSeconds;

    // Salto implausível (multipath/túnel): segura a posição e só
    // aceita se a leitura seguinte confirmar o lugar novo.
    if (
      impliedSpeed > MAX_PLAUSIBLE_SPEED_MPS &&
      rawDistance > Math.max(80, accuracy * 2) &&
      dtSeconds < 20
    ) {
      const pending = this.pendingJump;
      const confirmed =
        pending !== null &&
        haversineMeters(pending.position, sample.position) <=
          Math.max(60, accuracy * 2);
      this.pendingJump = { position: sample.position, timestamp: sample.timestamp };
      if (!confirmed) return null;
      this.pendingJump = null;
      // Lugar novo confirmado: reancora sem arrastar o filtro.
      this.state = {
        ...previous,
        position: sample.position,
        timestamp: sample.timestamp,
      };
      this.anchor = sample.position;
      return this.state;
    }
    this.pendingJump = null;

    // Peso pela precisão: GPS bom manda, GPS fraco só sugere.
    // Parado, tremida dentro do raio de precisão quase não move.
    const gpsSpeed = sample.speedMps !== null && Number.isFinite(sample.speedMps)
      ? Math.max(0, sample.speedMps)
      : null;
    let weight = accuracy <= 8 ? 0.85 : accuracy <= 20 ? 0.65 : accuracy <= 40 ? 0.45 : 0.3;
    if ((gpsSpeed ?? impliedSpeed) < STOPPED_SPEED_MPS && rawDistance < accuracy) {
      weight *= 0.25;
    }
    const filtered: UserPosition = {
      latitude:
        previous.position.latitude +
        (sample.position.latitude - previous.position.latitude) * weight,
      longitude:
        previous.position.longitude +
        (sample.position.longitude - previous.position.longitude) * weight,
    };

    const movedMeters = haversineMeters(previous.position, filtered);
    const displacementSpeed = movedMeters / dtSeconds;
    const speedMps =
      gpsSpeed !== null
        ? previous.speedMps * 0.4 + gpsSpeed * 0.6
        : previous.speedMps * 0.5 + displacementSpeed * 0.5;

    // Direção do deslocamento desde a âncora (precisa andar de
    // verdade para o rumo não virar ruído de poucos metros).
    let displacementBearing: number | null = null;
    if (this.anchor && haversineMeters(this.anchor, filtered) >= 10) {
      displacementBearing = bearingBetween(this.anchor, filtered);
      this.anchor = filtered;
    }

    let headingDeg = previous.headingDeg;
    let headingSource = previous.headingSource;

    if (speedMps >= MOVING_SPEED_MPS) {
      // Em movimento: course do GPS > deslocamento > trecho da rota.
      // A bússola magnética não entra (foi o que perdeu o rumo).
      const candidates: { deg: number; source: HeadingSource; weight: number }[] = [];
      if (sample.headingDeg !== null && Number.isFinite(sample.headingDeg)) {
        candidates.push({ deg: sample.headingDeg, source: 'gps', weight: 0.55 });
      }
      if (displacementBearing !== null) {
        candidates.push({ deg: displacementBearing, source: 'gps', weight: 0.5 });
      }
      if (routeBearingDeg !== null) {
        // Snap na via estabiliza, mas não segura contra uma curva
        // real para fora da rota (diferença grande = saindo dela).
        const reference = candidates[0]?.deg ?? headingDeg;
        if (
          reference === null ||
          Math.abs(shortestDeltaDeg(reference, routeBearingDeg)) <= 60
        ) {
          candidates.push({ deg: routeBearingDeg, source: 'route', weight: 0.4 });
        }
      }
      for (const candidate of candidates) {
        headingDeg =
          headingDeg === null
            ? normalizeDeg(candidate.deg)
            : blendDeg(headingDeg, candidate.deg, candidate.weight);
        headingSource = candidate.source;
      }
      if (candidates.length > 0 && routeBearingDeg !== null) {
        headingSource = 'route';
      }
      this.compassCandidate = null;
    } else if (speedMps >= STOPPED_SPEED_MPS && displacementBearing !== null) {
      headingDeg =
        headingDeg === null
          ? displacementBearing
          : blendDeg(headingDeg, displacementBearing, 0.35);
      headingSource = 'gps';
    }
    // Parado: mantém o último rumo; a bússola entra via
    // updateCompass(), com histerese.

    this.state = {
      position: filtered,
      speedMps,
      headingDeg,
      headingSource,
      timestamp: sample.timestamp,
    };
    return this.state;
  }

  /**
   * Bússola do aparelho: só orienta parado/devagar e só depois de
   * sustentar uma mudança de verdade (semáforo não gira o mapa).
   * Em movimento é ignorada por completo.
   */
  updateCompass(degrees: number, now: number): NavigationState | null {
    const state = this.state;
    if (!state || !Number.isFinite(degrees)) return null;
    if (state.speedMps >= MOVING_SPEED_MPS) return null;
    const target = normalizeDeg(degrees);
    if (state.headingDeg !== null && state.speedMps >= STOPPED_SPEED_MPS) {
      return null; // devagar mas andando: rumo do deslocamento manda
    }
    if (
      state.headingDeg !== null &&
      Math.abs(shortestDeltaDeg(state.headingDeg, target)) < COMPASS_HYSTERESIS_DEG
    ) {
      this.compassCandidate = null;
      return null;
    }
    const candidate = this.compassCandidate;
    if (
      !candidate ||
      Math.abs(shortestDeltaDeg(candidate.deg, target)) > COMPASS_HYSTERESIS_DEG
    ) {
      this.compassCandidate = { deg: target, since: now };
      return null;
    }
    if (now - candidate.since < COMPASS_SUSTAIN_MS) return null;
    const headingDeg =
      state.headingDeg === null
        ? target
        : blendDeg(state.headingDeg, target, 0.25);
    this.state = { ...state, headingDeg, headingSource: 'compass' };
    return this.state;
  }
}
