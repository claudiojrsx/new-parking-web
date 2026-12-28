import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { CouponsService } from '../../core/coupons.service';
import { PointsService } from '../../core/points.service';
import { RealtimeService } from '../../core/realtime.service';
import {
  ClaimedCouponResponse,
  MyPointsResponse,
  PointTransactionResponse,
  PointsRewardResponse,
} from '../../shared/models';
import { CouponQr, couponDateLabel, couponDateTimeLabel } from '../../shared/coupons';
import { STAR_ICON_PATH, formatPoints, pointsLabel } from '../../shared/points';

type MyPointsState = 'loading' | 'ready' | 'error';

/**
 * Página Meus pontos (/meus-pontos, só logado): saldo em destaque,
 * progresso até a recompensa mais barata disponível, recompensas
 * trocáveis e o histórico de ganhos/gastos (GET /me/points).
 *
 * Trocar reusa o claim público de cupom de sempre
 * (POST /public/parking-lots/{placeId}/coupons/{campaignId}/claim,
 * com JWT): o servidor debita os pontos e devolve o código, que
 * aparece aqui com QR e fica guardado em Meus cupons. Saldo
 * insuficiente desabilita o botão já mostrando quantos faltam — e se
 * o servidor recusar mesmo assim (saldo mudou em outro aparelho), a
 * mensagem dele aparece no card e a página recarrega em silêncio.
 *
 * Com a página aberta, pointsChanged do tempo real troca o saldo na
 * hora e recarrega histórico/progresso/recompensas em silêncio —
 * cupom validado no balcão rende os pontos com a tela aberta. O
 * atalho em /conta e o menu leem o mesmo saldo do PointsService.
 * Sem conexão, vale recarregar ao abrir/trocar, como antes.
 */
@Component({
  selector: 'app-my-points',
  imports: [RouterLink, CouponQr],
  templateUrl: './my-points.html',
  styleUrl: './my-points.css',
})
export class MyPoints implements OnInit {
  private readonly pointsService = inject(PointsService);
  private readonly couponsService = inject(CouponsService);
  private readonly realtime = inject(RealtimeService);
  private readonly destroyRef = inject(DestroyRef);
  private silentReloadTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly starPath = STAR_ICON_PATH;

  readonly state = signal<MyPointsState>('loading');
  readonly error = signal<string | null>(null);
  readonly data = signal<MyPointsResponse | null>(null);

  /** Recompensas com troca em andamento. */
  readonly exchangingIds = signal<ReadonlySet<string>>(new Set());
  /** Erro da última troca, por recompensa. */
  readonly exchangeErrors = signal<ReadonlyMap<string, string>>(new Map());
  /** Última recompensa trocada nesta visita (código + QR no topo). */
  readonly exchanged = signal<ClaimedCouponResponse | null>(null);
  readonly copiedCode = signal<string | null>(null);
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  readonly balance = computed(() => this.data()?.balance ?? 0);
  /** Recompensas da mais barata para a mais cara (a próxima troca primeiro). */
  readonly rewards = computed<PointsRewardResponse[]>(() =>
    [...(this.data()?.rewards ?? [])].sort(
      (a, b) =>
        a.pointsCost - b.pointsCost ||
        new Date(a.endsAtUtc).getTime() - new Date(b.endsAtUtc).getTime(),
    ),
  );
  readonly transactions = computed<PointTransactionResponse[]>(
    () => this.data()?.transactions ?? [],
  );
  /** A recompensa mais barata disponível — alvo da barra de progresso. */
  readonly cheapestReward = computed<PointsRewardResponse | null>(
    () => this.rewards()[0] ?? null,
  );
  /** Quantos pontos faltam para a mais barata (0 = já pode trocar). */
  readonly missingForCheapest = computed(() => {
    const cheapest = this.cheapestReward();
    if (!cheapest) return 0;
    return Math.max(0, cheapest.pointsCost - this.balance());
  });
  readonly progressPercent = computed(() => {
    const cheapest = this.cheapestReward();
    if (!cheapest || cheapest.pointsCost <= 0) return 0;
    return Math.min(100, Math.round((this.balance() / cheapest.pointsCost) * 100));
  });

  ngOnInit(): void {
    this.load();
    const realtime = this.realtime.pointsChanged$.subscribe((event) => {
      // Saldo novo na hora (progresso acompanha); histórico e
      // recompensas vêm na recarga silenciosa logo em seguida.
      const balance = event.balance;
      if (balance !== null) {
        this.data.update((data) => (data ? { ...data, balance } : data));
      }
      this.scheduleSilentReload();
    });
    this.destroyRef.onDestroy(() => {
      realtime.unsubscribe();
      if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
    });
  }

  retry(): void {
    this.load();
  }

  format(points: number): string {
    return formatPoints(points);
  }

  label(points: number): string {
    return pointsLabel(points);
  }

  /** Quantos faltam para esta recompensa (0 = saldo suficiente). */
  missingFor(reward: PointsRewardResponse): number {
    return Math.max(0, reward.pointsCost - this.balance());
  }

  isExchanging(campaignId: string): boolean {
    return this.exchangingIds().has(campaignId);
  }

  exchangeError(campaignId: string): string | undefined {
    return this.exchangeErrors().get(campaignId);
  }

  validityLabel(reward: PointsRewardResponse): string {
    return couponDateLabel(reward.endsAtUtc);
  }

  transactionDateLabel(transaction: PointTransactionResponse): string {
    return couponDateTimeLabel(transaction.createdAtUtc);
  }

  /** "+10" no ganho, "−30" no gasto (sinal de menos tipográfico). */
  transactionPointsLabel(transaction: PointTransactionResponse): string {
    const sign = transaction.type === 'earn' ? '+' : '−';
    return `${sign}${formatPoints(transaction.points)}`;
  }

  exchange(reward: PointsRewardResponse): void {
    if (this.isExchanging(reward.campaignId) || this.missingFor(reward) > 0) return;
    this.setExchanging(reward.campaignId, true);
    this.setExchangeError(reward.campaignId, null);
    this.couponsService.claim(reward.placeId, reward.campaignId).subscribe({
      next: (claimed) => {
        this.setExchanging(reward.campaignId, false);
        this.exchanged.set(claimed);
        // Saldo, histórico e restantes mudaram: recarrega em silêncio.
        this.load(true);
      },
      error: (err: unknown) => {
        this.setExchanging(reward.campaignId, false);
        this.setExchangeError(
          reward.campaignId,
          apiErrorMessage(err, 'Não foi possível trocar agora. Tente de novo.'),
        );
        // O saldo pode ter mudado em outro aparelho: mostra o atual.
        this.load(true);
      },
    });
  }

  async copyCode(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      window.prompt('Copie o código da recompensa:', code);
      return;
    }
    this.copiedCode.set(code);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copiedCode.set(null), 2500);
  }

  /** Agrupa rajadas de eventos numa recarga silenciosa só. */
  private scheduleSilentReload(): void {
    if (this.silentReloadTimer) return;
    this.silentReloadTimer = setTimeout(() => {
      this.silentReloadTimer = null;
      if (this.state() === 'loading') return; // a carga inicial já traz
      if (this.state() === 'error') this.load();
      else this.load(true);
    }, 250);
  }

  private load(silent = false): void {
    if (!silent) {
      this.state.set('loading');
      this.error.set(null);
    }
    this.pointsService.getMyPoints().subscribe({
      next: (response) => {
        this.data.set({
          balance: response.balance ?? 0,
          transactions: response.transactions ?? [],
          rewards: response.rewards ?? [],
        });
        this.state.set('ready');
      },
      error: (err: unknown) => {
        // Recarregamento silencioso falhou: mantém o que já está na tela.
        if (silent && this.data()) return;
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar seus pontos agora.'));
      },
    });
  }

  private setExchanging(campaignId: string, exchanging: boolean): void {
    this.exchangingIds.update((ids) => {
      const next = new Set(ids);
      if (exchanging) next.add(campaignId);
      else next.delete(campaignId);
      return next;
    });
  }

  private setExchangeError(campaignId: string, message: string | null): void {
    this.exchangeErrors.update((errors) => {
      const next = new Map(errors);
      if (message) next.set(campaignId, message);
      else next.delete(campaignId);
      return next;
    });
  }
}
