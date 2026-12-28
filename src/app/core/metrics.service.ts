import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { ParkingLotEventType } from '../shared/models';
import { AuthService } from './auth.service';
import { ParkingLotsService } from './parking-lots.service';

/**
 * Instrumentação das métricas do dono (impressões, detalhe, cliques).
 *
 * Regras de ouro:
 * - Métrica NUNCA quebra a experiência: tudo é fire-and-forget com
 *   fetch keepalive, erro é engolido em silêncio.
 * - Sem dado pessoal: só estacionamento + tipo do evento vão para a API
 *   (sem token — o endpoint é público e o fetch nem manda Authorization).
 * - Deduplicação por sessão: o mesmo lote não conta impressão/detalhe de
 *   novo em 30 minutos (sessionStorage), para refresh e vai-e-volta nos
 *   filtros não inflarem os números.
 * - O dono logado não conta nos próprios estacionamentos: se há sessão,
 *   os ids dos lotes dele são buscados uma vez e excluídos do registro.
 */
@Injectable({ providedIn: 'root' })
export class MetricsService {
  private readonly auth = inject(AuthService);
  private readonly parkingLots = inject(ParkingLotsService);

  private readonly baseUrl = `${environment.apiUrl}/public/parking-lots`;
  private ownLotIds: Promise<Set<string>> | null = null;
  private impressionsTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingImpressions = new Set<string>();

  private static readonly DEDUP_WINDOW_MS = 30 * 60 * 1000;

  /** Impressões da busca: acumula e envia em lote, com debounce. */
  recordImpressions(parkingLotIds: string[]): void {
    for (const id of parkingLotIds) {
      if (!this.recentlyCounted(`impression:${id}`)) this.pendingImpressions.add(id);
    }
    if (this.pendingImpressions.size === 0) return;
    if (this.impressionsTimer) clearTimeout(this.impressionsTimer);
    this.impressionsTimer = setTimeout(() => void this.flushImpressions(), 800);
  }

  /** Detalhe aberto (deduplicado por sessão/janela). */
  recordDetailView(parkingLotId: string): void {
    if (this.recentlyCounted(`detail:${parkingLotId}`)) return;
    this.markCounted(`detail:${parkingLotId}`);
    void this.record(parkingLotId, 'detailView');
  }

  /**
   * Seção Cardápio entrou na tela do detalhe (quiosque/bar).
   * Mesmo padrão do detailView: deduplicado por sessão/janela e o
   * dono logado não conta nos próprios locais.
   */
  recordMenuView(parkingLotId: string): void {
    if (this.recentlyCounted(`menu:${parkingLotId}`)) return;
    this.markCounted(`menu:${parkingLotId}`);
    void this.record(parkingLotId, 'menuView');
  }

  /**
   * Seção Ao vivo (câmeras) entrou na tela do detalhe.
   * Mesmo padrão do menuView: deduplicado por sessão/janela e o
   * dono logado não conta nos próprios locais.
   */
  recordCameraView(parkingLotId: string): void {
    if (this.recentlyCounted(`camera:${parkingLotId}`)) return;
    this.markCounted(`camera:${parkingLotId}`);
    void this.record(parkingLotId, 'cameraView');
  }

  /**
   * Seção Agenda entrou na tela do detalhe.
   * Mesmo padrão do menuView/cameraView: deduplicado por sessão/janela
   * e o dono logado não conta nos próprios locais.
   */
  recordEventView(parkingLotId: string): void {
    if (this.recentlyCounted(`event:${parkingLotId}`)) return;
    this.markCounted(`event:${parkingLotId}`);
    void this.record(parkingLotId, 'eventView');
  }

  /** Clique de intenção (como chegar, WhatsApp, ligar, compartilhar). */
  recordClick(parkingLotId: string, type: ParkingLotEventType): void {
    void this.record(parkingLotId, type);
  }

  private async flushImpressions(): Promise<void> {
    const ids = [...this.pendingImpressions];
    this.pendingImpressions.clear();
    const own = await this.ownIds();
    const toSend = ids.filter((id) => !own.has(id));
    if (toSend.length === 0) return;
    for (const id of toSend) this.markCounted(`impression:${id}`);
    this.post(`${this.baseUrl}/events/batch`, {
      parkingLotIds: toSend.slice(0, 100),
      type: 'searchImpression',
    });
  }

  private async record(parkingLotId: string, type: ParkingLotEventType): Promise<void> {
    const own = await this.ownIds();
    if (own.has(parkingLotId)) return;
    this.post(`${this.baseUrl}/${parkingLotId}/events`, { type });
  }

  /** Fire-and-forget: keepalive sobrevive à navegação; erro é ignorado. */
  private post(url: string, body: unknown): void {
    try {
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Métrica nunca quebra a experiência.
    }
  }

  /** Ids dos lotes do dono logado (buscados uma vez por sessão do app). */
  private ownIds(): Promise<Set<string>> {
    if (!this.auth.isAuthenticated()) return Promise.resolve(new Set());
    this.ownLotIds ??= new Promise<Set<string>>((resolve) => {
      this.parkingLots.listMine().subscribe({
        next: (lots) => resolve(new Set(lots.map((lot) => lot.id))),
        error: () => resolve(new Set()),
      });
    });
    return this.ownLotIds;
  }

  private recentlyCounted(key: string): boolean {
    try {
      const raw = sessionStorage.getItem(`parking.metrics.${key}`);
      if (!raw) return false;
      return Date.now() - Number(raw) < MetricsService.DEDUP_WINDOW_MS;
    } catch {
      return false;
    }
  }

  private markCounted(key: string): void {
    try {
      sessionStorage.setItem(`parking.metrics.${key}`, String(Date.now()));
    } catch {
      // sessionStorage indisponível: segue sem deduplicar.
    }
  }
}
