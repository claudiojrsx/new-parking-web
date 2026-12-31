import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, of, timeout } from 'rxjs';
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

  /**
   * Reserva direta na Open-Meteo pelo navegador (IP do visitante):
   * o IP compartilhado do Render bate no limite diário da fonte
   * gratuita e a API responde 503 parte do dia. Cache de 30 min por
   * grade de ~1,1 km, igual ao backend; sem mar (isso é do quiosque,
   * via API). Coordenada arredondada antes de sair do aparelho.
   */
  private readonly directCache = new Map<
    string,
    { expiresAt: number; response: PlaceWeatherResponse }
  >();

  getWeatherDirect(
    latitude: number,
    longitude: number,
  ): Observable<PlaceWeatherResponse> {
    const gridLat = Math.round(latitude * 100) / 100;
    const gridLng = Math.round(longitude * 100) / 100;
    const key = `${gridLat.toFixed(2)},${gridLng.toFixed(2)}`;
    const cached = this.directCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return of(cached.response);

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${gridLat}` +
      `&longitude=${gridLng}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,' +
      'weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,' +
      'precipitation_probability_max,wind_speed_10m_max' +
      '&forecast_days=3&timezone=America%2FSao_Paulo';
    return this.http.get<any>(url).pipe(
      timeout(8000),
      map((raw) => {
        const current = raw?.current ?? {};
        const daily = raw?.daily ?? {};
        const offsetSeconds = raw?.utc_offset_seconds ?? -10800;
        const observed = current.time
          ? new Date(
              new Date(`${current.time}:00Z`).getTime() - offsetSeconds * 1000,
            ).toISOString()
          : new Date().toISOString();
        const response: PlaceWeatherResponse = {
          observedAtUtc: observed,
          weather: {
            temperatureC: current.temperature_2m ?? null,
            apparentTemperatureC: current.apparent_temperature ?? null,
            relativeHumidityPercent: current.relative_humidity_2m ?? null,
            weatherCode: current.weather_code ?? null,
            isDay: current.is_day == null ? null : current.is_day !== 0,
            windSpeedKmh: current.wind_speed_10m ?? null,
            windDirectionDegrees: current.wind_direction_10m ?? null,
            windGustsKmh: current.wind_gusts_10m ?? null,
          },
          marine: null,
          dailyForecast: (daily.time ?? []).slice(0, 3).map(
            (date: string, i: number) => ({
              date,
              weatherCode: daily.weather_code?.[i] ?? null,
              temperatureMinC: daily.temperature_2m_min?.[i] ?? null,
              temperatureMaxC: daily.temperature_2m_max?.[i] ?? null,
              precipitationProbabilityPercent:
                daily.precipitation_probability_max?.[i] ?? null,
              windSpeedMaxKmh: daily.wind_speed_10m_max?.[i] ?? null,
            }),
          ),
          source: 'Open-Meteo',
        };
        this.directCache.set(key, {
          expiresAt: Date.now() + 30 * 60 * 1000,
          response,
        });
        return response;
      }),
    );
  }
}
