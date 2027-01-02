import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { environment } from '../../environments/environment';

/**
 * Alerta civil oficial (INMET/CEMADEN) já casado com a cidade ou
 * coordenada pedida. severityLevel: 1 amarelo/moderado (só chip no
 * Ao vivo), 2 laranja/alto e 3 vermelho/muito alto (chip + banner).
 */
export interface CivilAlert {
  id: string;
  source: 'inmet' | 'cemaden';
  sourceLabel: string;
  event: string;
  severityLabel: string;
  severityLevel: 1 | 2 | 3;
  municipality: string | null;
  state: string | null;
  startsAtUtc: string | null;
  endsAtUtc: string | null;
  updatedAtUtc: string | null;
  risks: string[];
  instructions: string[];
  sourceUrl: string;
}

export interface CivilAlertsResponse {
  alerts: CivilAlert[];
  fetchedAtUtc: string;
  inmetAvailable: boolean;
  cemadenAvailable: boolean;
  stale: boolean;
}

/**
 * Alertas civis via proxy da API (cache no servidor). Erro/timeout =
 * sem chip/banner, em silêncio — ausência nunca vira "sem risco".
 */
@Injectable({ providedIn: 'root' })
export class CivilAlertsService {
  private readonly http = inject(HttpClient);

  get(params: {
    city?: string;
    state?: string;
    lat?: number;
    lng?: number;
  }): Observable<CivilAlertsResponse> {
    let httpParams = new HttpParams();
    if (params.city) httpParams = httpParams.set('city', params.city);
    if (params.state) httpParams = httpParams.set('state', params.state);
    if (params.lat != null) {
      httpParams = httpParams.set('lat', params.lat.toFixed(3));
    }
    if (params.lng != null) {
      httpParams = httpParams.set('lng', params.lng.toFixed(3));
    }
    return this.http
      .get<CivilAlertsResponse>(`${environment.apiUrl}/public/civil-alerts`, {
        params: httpParams,
      })
      .pipe(timeout(10000));
  }
}
