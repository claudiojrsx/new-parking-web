import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { AccountSyncService } from '../../core/account-sync.service';
import { apiErrorMessage } from '../../core/api-error';
import { ParkingLotsService } from '../../core/parking-lots.service';
import {
  MetricsDailyResponse,
  MetricsTotalsResponse,
  MetricsVariationResponse,
  OwnerMetricsSummaryResponse,
  ParkingLotMetricsResponse,
} from '../../shared/models';
import { PlanLock } from '../../shared/plan-lock';

type MetricsState = 'loading' | 'ready' | 'error';

interface MetricCard {
  key: string;
  label: string;
  hint: string;
  value: number;
  variation: number | null;
}

/**
 * Painel de métricas do dono (/metricas): quantas vezes os
 * estacionamentos apareceram na busca, quantos abriram o detalhe e
 * quantos tocaram em como chegar/WhatsApp/ligar/compartilhar/favoritar — nos
 * últimos 7 ou 30 dias, com variação vs. período anterior, conversão
 * e gráfico diário. Seletor "todos" usa o resumo; um lote específico
 * usa as métricas dele.
 */
@Component({
  selector: 'app-metrics',
  imports: [RouterLink, PlanLock],
  templateUrl: './metrics.html',
  styleUrl: './metrics.css',
})
export class Metrics implements OnInit {
  private readonly accountSync = inject(AccountSyncService);
  private readonly parkingLots = inject(ParkingLotsService);
  private subscription: Subscription | null = null;

  /**
   * Cadeado de plano: métricas são do Pro para cima. Sabendo que
   * está travado (planFeatures do /me), nem chama a API e mostra o
   * convite de upgrade. Se o perfil ainda não confirmou e o servidor
   * responder 403, a mensagem pt-BR dele aparece junto do cadeado.
   */
  readonly serverLocked = signal(false);
  readonly metricsLocked = computed(
    () => this.serverLocked() || this.accountSync.isPlanLocked('metrics'),
  );

  readonly state = signal<MetricsState>('loading');
  readonly error = signal<string | null>(null);
  readonly days = signal<7 | 30>(30);
  /** '' = todos os estacionamentos; senão o id do lote. */
  readonly selectedLotId = signal('');
  readonly summary = signal<OwnerMetricsSummaryResponse | null>(null);
  readonly lotMetrics = signal<ParkingLotMetricsResponse | null>(null);

  readonly lots = computed(() => this.summary()?.lots ?? []);

  private readonly current = computed(() =>
    this.selectedLotId() ? this.lotMetrics() : this.summary(),
  );

  readonly totals = computed(() => this.current()?.totals ?? null);
  readonly daily = computed(() => this.current()?.daily ?? []);
  readonly conversionRate = computed(() => this.current()?.conversionRate ?? null);

  readonly hasData = computed(() => {
    const totals = this.totals();
    return !!totals && totals.searchImpressions + totals.detailViews
      + totals.contactClicks + totals.shareClicks + totals.favoriteClicks
      + (totals.menuViews ?? 0) + (totals.cameraViews ?? 0)
      + (couponTotal(totals, 'claims') ?? 0)
      + (couponTotal(totals, 'redeems') ?? 0)
      + (totals.eventViews ?? 0)
      + (totals.reservationRequests ?? 0) > 0;
  });

  readonly cards = computed<MetricCard[]>(() => {
    const totals = this.totals();
    const variation = this.current()?.variationPercent;
    if (!totals || !variation) return [];
    const cards: MetricCard[] = [
      { key: 'searchImpressions', label: 'Apareceu na busca', hint: 'impressões nos resultados',
        value: totals.searchImpressions, variation: variation.searchImpressions },
      { key: 'detailViews', label: 'Visualizações', hint: 'abriram a página do local',
        value: totals.detailViews, variation: variation.detailViews },
      { key: 'directionsClicks', label: 'Como chegar', hint: 'toques para abrir a rota',
        value: totals.directionsClicks, variation: variation.directionsClicks },
      { key: 'whatsAppClicks', label: 'WhatsApp', hint: 'toques para chamar no WhatsApp',
        value: totals.whatsAppClicks, variation: variation.whatsAppClicks },
      { key: 'callClicks', label: 'Ligações', hint: 'toques em Ligar',
        value: totals.callClicks, variation: variation.callClicks },
      { key: 'shareClicks', label: 'Compartilhamentos', hint: 'compartilhar ou copiar o link',
        value: totals.shareClicks, variation: variation.shareClicks },
      { key: 'favoriteClicks', label: 'Favoritos', hint: 'salvaram nos favoritos do aparelho',
        value: totals.favoriteClicks, variation: variation.favoriteClicks },
      { key: 'menuViews', label: 'Cardápio/serviços/produtos', hint: 'viram o cardápio, os serviços ou os produtos na página do local',
        value: totals.menuViews ?? 0, variation: variation.menuViews ?? null },
      { key: 'cameraViews', label: 'Câmeras', hint: 'viram a câmera ao vivo na página do local',
        value: totals.cameraViews ?? 0, variation: variation.cameraViews ?? null },
    ];
    // Cupons: só entram se o DTO trouxer os campos (API com cupons).
    const couponClaims = couponTotal(totals, 'claims');
    if (couponClaims !== null) {
      cards.push({ key: 'couponClaims', label: 'Cupons pegos',
        hint: 'pegaram um cupom na página do local',
        value: couponClaims, variation: couponVariation(variation, 'claims') });
    }
    const couponRedeems = couponTotal(totals, 'redeems');
    if (couponRedeems !== null) {
      cards.push({ key: 'couponRedeems', label: 'Cupons usados',
        hint: 'validaram o cupom no local',
        value: couponRedeems, variation: couponVariation(variation, 'redeems') });
    }
    // Agenda: só entra se o DTO trouxer o campo (API com agenda).
    if (typeof totals.eventViews === 'number') {
      cards.push({ key: 'eventViews', label: 'Agenda',
        hint: 'viram a agenda de eventos na página do local',
        value: totals.eventViews, variation: variation.eventViews ?? null });
    }
    // Reservas: só entra se o DTO trouxer o campo (API com reservas).
    if (typeof totals.reservationRequests === 'number') {
      cards.push({ key: 'reservationRequests', label: 'Reservas pedidas',
        hint: 'pediram mesa, vaga ou horário na página do local',
        value: totals.reservationRequests,
        variation: variation.reservationRequests ?? null });
    }
    return cards;
  });

  /** Barras do gráfico: visualizações (petróleo) + cliques de contato (champanhe). */
  readonly chartBars = computed(() => {
    const daily = this.daily();
    const max = Math.max(1, ...daily.map((d) => d.totals.detailViews + contactOf(d.totals)));
    return daily.map((day) => ({
      date: day.date,
      label: dayLabel(day.date),
      views: day.totals.detailViews,
      contacts: contactOf(day.totals),
      viewsHeight: (day.totals.detailViews / max) * 100,
      contactsHeight: (contactOf(day.totals) / max) * 100,
      title: `${fullDayLabel(day.date)}: ${day.totals.searchImpressions} na busca, ` +
        `${day.totals.detailViews} visualizações, ${contactOf(day.totals)} cliques de contato`,
    }));
  });

  ngOnInit(): void {
    this.load();
  }

  setDays(days: 7 | 30): void {
    if (this.days() === days) return;
    this.days.set(days);
    this.load();
  }

  selectLot(event: Event): void {
    this.selectedLotId.set((event.target as HTMLSelectElement).value);
    this.load();
  }

  retry(): void {
    this.load();
  }

  private load(): void {
    if (this.accountSync.isPlanLocked('metrics')) {
      // Travado pelo plano: não busca número nenhum, só o cadeado.
      this.state.set('ready');
      return;
    }
    this.state.set('loading');
    this.error.set(null);
    this.subscription?.unsubscribe();

    const days = this.days();
    const lotId = this.selectedLotId();
    // O resumo sempre carrega (alimenta o seletor de estacionamentos);
    // com um lote escolhido, busca também as métricas dele.
    this.subscription = this.parkingLots.metricsSummary(days).subscribe({
      next: (summary) => {
        this.summary.set(summary);
        if (!lotId) {
          this.lotMetrics.set(null);
          this.state.set('ready');
          return;
        }
        this.subscription = this.parkingLots.lotMetrics(lotId, days).subscribe({
          next: (metrics) => {
            this.lotMetrics.set(metrics);
            this.state.set('ready');
          },
          error: (err: unknown) => this.fail(err),
        });
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private fail(err: unknown): void {
    this.state.set('error');
    // 403 = plano sem métricas: mostra a mensagem do servidor e o
    // cadeado com o convite de upgrade (não um erro genérico).
    if (err instanceof HttpErrorResponse && err.status === 403) {
      this.serverLocked.set(true);
    }
    this.error.set(apiErrorMessage(err, 'Não foi possível carregar as métricas agora.'));
  }

  // ----- formatação -----

  formatNumber(value: number): string {
    return value.toLocaleString('pt-BR');
  }

  variationLabel(variation: number | null): string {
    if (variation === null) return 'novo no período';
    if (variation === 0) return 'igual ao período anterior';
    const sign = variation > 0 ? '+' : '';
    return `${sign}${variation.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% vs. período anterior`;
  }

  variationClass(variation: number | null): string {
    if (variation === null || variation > 0) return 'is-up';
    if (variation < 0) return 'is-down';
    return 'is-flat';
  }

  conversionLabel(rate: number | null): string {
    if (rate === null) return '—';
    return `${(rate * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  }

  periodLabel(): string {
    const current = this.current();
    if (!current) return '';
    return `${fullDayLabel(current.fromDate)} a ${fullDayLabel(current.toDate)}`;
  }
}

/**
 * Totais de cupom lidos defensivamente: o padrão esperado é
 * couponClaims/couponRedeems (como menuViews/cameraViews), mas
 * variantes óbvias também são aceitas. null = DTO sem cupons.
 */
function couponTotal(
  totals: MetricsTotalsResponse,
  kind: 'claims' | 'redeems',
): number | null {
  const record = totals as unknown as Record<string, unknown>;
  const keys =
    kind === 'claims'
      ? ['couponClaims', 'couponClaimCount', 'couponsClaimed', 'couponClaim']
      : ['couponRedeems', 'couponRedeemCount', 'couponsRedeemed', 'couponRedeem'];
  for (const key of keys) {
    if (typeof record[key] === 'number') return record[key] as number;
  }
  return null;
}

function couponVariation(
  variation: MetricsVariationResponse,
  kind: 'claims' | 'redeems',
): number | null {
  const record = variation as unknown as Record<string, unknown>;
  const keys =
    kind === 'claims'
      ? ['couponClaims', 'couponClaimCount', 'couponsClaimed', 'couponClaim']
      : ['couponRedeems', 'couponRedeemCount', 'couponsRedeemed', 'couponRedeem'];
  for (const key of keys) {
    if (typeof record[key] === 'number') return record[key] as number;
    if (key in record) return null;
  }
  return null;
}

function contactOf(totals: MetricsTotalsResponse): number {
  return totals.directionsClicks + totals.whatsAppClicks + totals.callClicks;
}

function parseDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function dayLabel(iso: string): string {
  return parseDate(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function fullDayLabel(iso: string): string {
  return parseDate(iso).toLocaleDateString('pt-BR', {
    day: '2-digit', month: 'short',
  });
}

export type { MetricsDailyResponse };
