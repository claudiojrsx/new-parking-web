import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, ReplaySubject, map, share, timeout } from 'rxjs';
import { environment } from '../../environments/environment';

/** Resposta de GET /public/traffic/config. */
interface TrafficConfigResponse {
  enabled: boolean;
}

/** Resposta de GET /public/traffic/drive-time. */
export interface DriveTimeResponse {
  /** Tempo de carro agora, em minutos. */
  minutes: number;
  /** Atraso pelo trânsito, em minutos (quando a fonte informa). */
  delayMinutes?: number | null;
  /** Distância do trajeto, em km. */
  distanceKm: number;
}

/** Resposta de GET /public/traffic/route (resumo + linha da rota). */
export interface RouteResponse extends DriveTimeResponse {
  /** Linha da rota como pares [latitude, longitude]. */
  points: [number, number][];
}

export interface UserPosition {
  latitude: number;
  longitude: number;
}

/** Preferência da camada de trânsito no mapa da busca (aparelho). */
const TRAFFIC_LAYER_KEY = 'mare.trafficLayer';
/**
 * Última posição conhecida nesta sessão (sessionStorage: some ao fechar
 * a aba). Serve para o detalhe reusar a posição já obtida na busca sem
 * pedir permissão de novo só para mostrar o tempo de carro.
 */
const SESSION_POSITION_KEY = 'mare.userPosition.session';
/** Posição de sessão mais velha que isso não serve para tempo de carro. */
const SESSION_POSITION_MAX_AGE_MS = 30 * 60 * 1000;

/**
 * Trânsito TomTom via API própria — a chave fica SÓ no backend.
 *
 * Contrato:
 * - GET {apiUrl}/public/traffic/config -> { enabled }
 * - tiles {apiUrl}/public/traffic/tiles/flow/{z}/{x}/{y}.png e
 *   .../tiles/incidents/{z}/{x}/{y}.png (proxy da API)
 * - GET {apiUrl}/public/traffic/drive-time?fromLat&fromLng&toLat&toLng
 *   -> { minutes, delayMinutes?, distanceKm }
 *
 * Sem chave no backend, config vem enabled=false (ou a rota nem existe
 * numa API antiga) e a interface some gracioso: sem botão no mapa, sem
 * tempo de carro no detalhe. Público, sem login: /public/ não recebe
 * JWT (auth.interceptor) e fica fora do cache do service worker —
 * trânsito é dado do momento, nunca cacheado.
 */
@Injectable({ providedIn: 'root' })
export class TrafficService {
  private readonly http = inject(HttpClient);

  /**
   * Config compartilhada entre busca e detalhe (uma chamada por sessão
   * do app). Erro não fica cacheado: a próxima tela tenta de novo.
   */
  private readonly config$: Observable<boolean> = this.http
    .get<TrafficConfigResponse>(`${environment.apiUrl}/public/traffic/config`)
    .pipe(
      timeout(8000),
      map((config) => config?.enabled === true),
      share({
        connector: () => new ReplaySubject<boolean>(1),
        resetOnError: true,
        resetOnComplete: false,
        resetOnRefCountZero: false,
      }),
    );

  /** true só se o backend tem a chave e ligou o trânsito. */
  isEnabled(): Observable<boolean> {
    return this.config$;
  }

  /** URL dos tiles de fluxo (velocidade nas vias), via proxy da API. */
  flowTileUrl(): string {
    return `${environment.apiUrl}/public/traffic/tiles/flow/{z}/{x}/{y}.png`;
  }

  /** URL dos tiles de incidentes (obras, acidentes...), via proxy. */
  incidentsTileUrl(): string {
    return `${environment.apiUrl}/public/traffic/tiles/incidents/{z}/{x}/{y}.png`;
  }

  /** Tempo de carro agora da pessoa até o local. */
  driveTime(from: UserPosition, to: UserPosition): Observable<DriveTimeResponse> {
    const params = new HttpParams()
      .set('fromLat', String(from.latitude))
      .set('fromLng', String(from.longitude))
      .set('toLat', String(to.latitude))
      .set('toLng', String(to.longitude));
    return this.http
      .get<DriveTimeResponse>(`${environment.apiUrl}/public/traffic/drive-time`, { params })
      .pipe(timeout(10000));
  }

  /** Rota de carro com trânsito (resumo + geometria) até o local. */
  route(from: UserPosition, to: UserPosition): Observable<RouteResponse> {
    const params = new HttpParams()
      .set('fromLat', String(from.latitude))
      .set('fromLng', String(from.longitude))
      .set('toLat', String(to.latitude))
      .set('toLng', String(to.longitude));
    return this.http
      .get<RouteResponse>(`${environment.apiUrl}/public/traffic/route`, { params })
      .pipe(timeout(15000));
  }

  // ----- preferência da camada (localStorage do aparelho) -----

  /** Camada ligada na última vez? Padrão desligada (discreta). */
  layerPreference(): boolean {
    try {
      return localStorage.getItem(TRAFFIC_LAYER_KEY) === '1';
    } catch {
      return false;
    }
  }

  saveLayerPreference(on: boolean): void {
    try {
      localStorage.setItem(TRAFFIC_LAYER_KEY, on ? '1' : '0');
    } catch {
      // Sem localStorage: a preferência vale só nesta sessão.
    }
  }

  // ----- posição da pessoa nesta sessão -----

  private sessionPosition: (UserPosition & { at: number }) | null = null;

  /** Guarda a posição já obtida (busca/detalhe) para reuso na sessão. */
  rememberPosition(position: UserPosition): void {
    if (!Number.isFinite(position.latitude) || !Number.isFinite(position.longitude)) return;
    this.sessionPosition = { ...position, at: Date.now() };
    try {
      sessionStorage.setItem(SESSION_POSITION_KEY, JSON.stringify(this.sessionPosition));
    } catch {
      // Sem sessionStorage: vale o retrato em memória desta sessão.
    }
  }

  /**
   * Posição conhecida desta sessão, se ainda fresca; null = não há
   * (quem chama NÃO deve pedir permissão só por isso).
   */
  lastKnownPosition(): UserPosition | null {
    let known = this.sessionPosition;
    if (!known) {
      try {
        const parsed = JSON.parse(
          sessionStorage.getItem(SESSION_POSITION_KEY) ?? 'null',
        ) as (UserPosition & { at: number }) | null;
        if (
          parsed &&
          Number.isFinite(parsed.latitude) &&
          Number.isFinite(parsed.longitude) &&
          Number.isFinite(parsed.at)
        ) {
          known = parsed;
          this.sessionPosition = parsed;
        }
      } catch {
        // Retrato ilegível: trata como sem posição.
      }
    }
    if (!known || Date.now() - known.at > SESSION_POSITION_MAX_AGE_MS) return null;
    return { latitude: known.latitude, longitude: known.longitude };
  }
}
