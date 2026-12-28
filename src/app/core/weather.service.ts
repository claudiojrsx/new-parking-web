import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { PlaceWeatherResponse } from '../shared/models';

/**
 * Clima e condição do mar do quiosque (GET /public/parking-lots/{id}/weather).
 *
 * Público, sem login: a rota /public/ não recebe JWT (o auth.interceptor
 * só anexa token nas exceções de cupom/avaliação/reserva) e a API fica
 * fora do cache do service worker (ngsw-config.json não tem dataGroups e
 * exclui /public/** da navegação) — dado do momento, nunca cacheado.
 *
 * 503 (fonte indisponível), erro de rede ou timeout de 8s = a seção some
 * em silêncio no detalhe; quem chama trata qualquer erro como "sem seção".
 */
@Injectable({ providedIn: 'root' })
export class WeatherService {
  private readonly http = inject(HttpClient);

  getWeather(lotId: string): Observable<PlaceWeatherResponse> {
    return this.http
      .get<PlaceWeatherResponse>(
        `${environment.apiUrl}/public/parking-lots/${lotId}/weather`,
      )
      .pipe(timeout(8000));
  }
}
