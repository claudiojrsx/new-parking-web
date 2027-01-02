import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { PublicCityResponse, PublicParkingLotResponse, PublicParkingSearchParams } from '../shared/models';

/** Ponto do mapa de calor do movimento (GET /public/parking-lots/heatmap). */
export interface HeatmapPoint {
  latitude: number;
  longitude: number;
  /** 0.35 tranquilo · 0.65 moderado · 1.0 movimentado (relato do dono). */
  intensity: number;
  source: string;
  liveStatus: string | null;
  updatedAt: string | null;
}

export interface LiveSummaryResponse {
  generatedAt: string;
  cityName: string | null;
  totalPlaces: number;
  openNow: number;
  eventsToday: number;
  liveMusicOpen: number;
  couponPlaces: number;
  busyNow: number;
}

export interface HeatmapResponse {
  generatedAt: string;
  maxAgeHours: number;
  totalPoints: number;
  points: HeatmapPoint[];
}

/** Busca pública de locais (sem login): GET /public/parking-lots. */
@Injectable({ providedIn: 'root' })
export class PublicParkingService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/public/parking-lots`;

  search(params: PublicParkingSearchParams): Observable<PublicParkingLotResponse[]> {
    let httpParams = new HttpParams();
    if (params.type) httpParams = httpParams.set('type', params.type);
    if (params.search?.trim()) httpParams = httpParams.set('search', params.search.trim());
    if (params.neighborhood?.trim())
      httpParams = httpParams.set('neighborhood', params.neighborhood.trim());
    if (params.city?.trim()) httpParams = httpParams.set('city', params.city.trim());
    if (params.latitude !== undefined && params.longitude !== undefined) {
      httpParams = httpParams
        .set('latitude', params.latitude)
        .set('longitude', params.longitude);
    }
    if (params.radiusKm !== undefined) httpParams = httpParams.set('radiusKm', params.radiusKm);
    if (params.limit !== undefined) httpParams = httpParams.set('limit', params.limit);
    if (params.onlyAvailable) httpParams = httpParams.set('onlyAvailable', true);
    if (params.onlyOpenNow) httpParams = httpParams.set('onlyOpenNow', true);
    if (params.onlyWithCoupon) httpParams = httpParams.set('onlyWithCoupon', true);
    if (params.onlyHappeningToday)
      httpParams = httpParams.set('onlyHappeningToday', true);
    if (params.amenities?.length)
      httpParams = httpParams.set('amenities', params.amenities.join(','));
    if (params.sort) httpParams = httpParams.set('sort', params.sort);
    if (params.minRating !== undefined) httpParams = httpParams.set('minRating', params.minRating);

    return this.http.get<PublicParkingLotResponse[]>(this.baseUrl, { params: httpParams });
  }

  /**
   * Favoritos do aparelho (GET /public/parking-lots/by-ids): os ativos da
   * lista de ids, na ordem pedida. Id que não volta = desativado/excluído
   * (o chamador limpa o favorito morto).
   */
  getByIds(ids: string[]): Observable<PublicParkingLotResponse[]> {
    const params = new HttpParams().set('ids', ids.join(','));
    return this.http.get<PublicParkingLotResponse[]>(`${this.baseUrl}/by-ids`, { params });
  }

  /** Faixa "Ao vivo na cidade": contagens reais agregadas do recorte. */
  live(params: { city?: string; latitude?: number; longitude?: number }): Observable<LiveSummaryResponse> {
    let httpParams = new HttpParams();
    if (params.city) httpParams = httpParams.set('city', params.city);
    else if (params.latitude !== undefined && params.longitude !== undefined) {
      httpParams = httpParams.set('latitude', params.latitude).set('longitude', params.longitude);
    }
    return this.http.get<LiveSummaryResponse>(`${this.baseUrl}/live`, { params: httpParams });
  }

  /** Cidades com locais aprovados, para o seletor principal da busca. */
  cities(): Observable<PublicCityResponse[]> {
    return this.http.get<PublicCityResponse[]>(`${this.baseUrl}/cities`);
  }

  /**
   * Mapa de calor do movimento relatado pelos donos na janela pedida.
   * Hoje é esparso: a tela rotula a janela e o frescor, e vazio vira
   * aviso discreto (nunca calor inventado).
   */
  heatmap(maxAgeHours: number): Observable<HeatmapResponse> {
    const params = new HttpParams().set('maxAgeHours', maxAgeHours);
    return this.http.get<HeatmapResponse>(`${this.baseUrl}/heatmap`, { params });
  }

  /** Detalhe público compartilhável (GET /public/parking-lots/{id}); 404 se inativo/inexistente. */
  getById(id: string): Observable<PublicParkingLotResponse> {
    return this.http.get<PublicParkingLotResponse>(`${this.baseUrl}/${id}`);
  }
}
