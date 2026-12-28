import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { NightPlanResponse } from '../shared/models';

/**
 * Roteiro da "Noite completa"
 * (GET /public/parking-lots/{id}/night-plan?radiusKm=2&limit=5).
 *
 * Público, sem login: a rota /public/ não recebe JWT (o
 * auth.interceptor só anexa token nas exceções de
 * cupom/avaliação/reserva) e a API fica fora do cache do service
 * worker (ngsw-config.json não tem dataGroups e exclui /public/** da
 * navegação) — vaga e aberto agora são dado do momento, nunca
 * cacheado.
 *
 * Erros vêm com mensagem pt-BR no corpo: 400 se o destino for um
 * estacionamento, 404 genérico se ele não existir ou não estiver
 * aprovado; quem chama mostra a mensagem e oferece voltar ao local.
 */
@Injectable({ providedIn: 'root' })
export class NightPlanService {
  private readonly http = inject(HttpClient);

  getNightPlan(
    destinationId: string,
    radiusKm: number,
    limit = 5,
  ): Observable<NightPlanResponse> {
    const params = new HttpParams().set('radiusKm', radiusKm).set('limit', limit);
    return this.http.get<NightPlanResponse>(
      `${environment.apiUrl}/public/parking-lots/${encodeURIComponent(destinationId)}/night-plan`,
      { params },
    );
  }
}
