import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { ParkingLotCameraResponse, UpsertCameraRequest } from '../shared/models';

/**
 * Câmeras do local (qualquer tipo: estacionamento, quiosque ou bar).
 *
 * Dono (autenticado, o interceptor anexa o token):
 * GET/POST /parking-lots/{id}/cameras, PUT/DELETE .../cameras/{cameraId}
 * e PUT .../cameras/order — teto de 4 por local; tornar pública exige
 * consentAccepted: true no corpo (a API recusa sem o aceite).
 *
 * O público não tem endpoint próprio: as câmeras públicas vêm no detalhe
 * (GET /public/parking-lots/{id} → cameras[]), e busca/by-ids trazem só
 * hasLiveCamera/liveCameraCount para o selo do card.
 *
 * Todas as chamadas saem da apiUrl do environment (vazia em dev, com
 * proxy local; domínio do Render em produção), como o resto do front.
 */
@Injectable({ providedIn: 'root' })
export class CamerasService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/parking-lots`;

  /** Câmeras do local (públicas e privadas), já ordenadas. */
  list(parkingLotId: string): Observable<ParkingLotCameraResponse[]> {
    return this.http.get<ParkingLotCameraResponse[]>(`${this.baseUrl}/${parkingLotId}/cameras`);
  }

  create(
    parkingLotId: string,
    request: UpsertCameraRequest,
  ): Observable<ParkingLotCameraResponse> {
    return this.http.post<ParkingLotCameraResponse>(
      `${this.baseUrl}/${parkingLotId}/cameras`,
      request,
    );
  }

  update(
    parkingLotId: string,
    cameraId: string,
    request: UpsertCameraRequest,
  ): Observable<ParkingLotCameraResponse> {
    return this.http.put<ParkingLotCameraResponse>(
      `${this.baseUrl}/${parkingLotId}/cameras/${cameraId}`,
      request,
    );
  }

  delete(parkingLotId: string, cameraId: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${parkingLotId}/cameras/${cameraId}`);
  }

  /** Reordena as câmeras; devolve a lista inteira já ordenada. */
  reorder(
    parkingLotId: string,
    cameraIds: string[],
  ): Observable<ParkingLotCameraResponse[]> {
    return this.http.put<ParkingLotCameraResponse[]>(
      `${this.baseUrl}/${parkingLotId}/cameras/order`,
      { cameraIds },
    );
  }
}
