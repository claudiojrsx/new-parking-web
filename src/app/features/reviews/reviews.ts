import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { ParkingLotsService } from '../../core/parking-lots.service';
import {
  ParkingLotResponse,
  ParkingLotReviewsResponse,
  ReviewResponse,
} from '../../shared/models';
import { RatingStars } from '../../shared/rating-stars';

type ReviewsState = 'loading' | 'ready' | 'error';

const PAGE_SIZE = 10;

/**
 * Avaliações na área do dono (/avaliacoes): média/contagem por lote,
 * lista completa (incluindo ocultas) e moderação — ocultar/reexibir e
 * responder. O dono não edita nota/comentário do visitante nem apaga a
 * avaliação: oculta some do público e da média, mas continua aqui.
 */
@Component({
  selector: 'app-reviews',
  imports: [FormsModule, RouterLink, RatingStars],
  templateUrl: './reviews.html',
  styleUrl: './reviews.css',
})
export class Reviews implements OnInit {
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly route = inject(ActivatedRoute);

  readonly state = signal<ReviewsState>('loading');
  readonly error = signal<string | null>(null);
  readonly feedback = signal<string | null>(null);
  readonly lots = signal<ParkingLotResponse[]>([]);
  readonly selectedLotId = signal('');
  readonly summary = signal<ParkingLotReviewsResponse | null>(null);
  readonly items = signal<ReviewResponse[]>([]);
  readonly loadingReviews = signal(false);
  readonly loadingMore = signal(false);

  /** Ids com moderação em andamento (ocultar/reexibir/responder). */
  readonly savingIds = signal<ReadonlySet<string>>(new Set());
  /** Avaliação com o editor de resposta aberto + texto em edição. */
  readonly respondingId = signal<string | null>(null);
  readonly responseDraft = signal('');

  readonly selectedLot = computed(
    () => this.lots().find((lot) => lot.id === this.selectedLotId()) ?? null,
  );

  readonly hasMore = computed(() => {
    const summary = this.summary();
    return summary !== null && summary.page < summary.totalPages;
  });

  ngOnInit(): void {
    this.loadLots();
  }

  retry(): void {
    this.loadLots();
  }

  selectLot(event: Event): void {
    this.selectedLotId.set((event.target as HTMLSelectElement).value);
    this.respondingId.set(null);
    this.feedback.set(null);
    this.loadReviews();
  }

  loadMore(): void {
    const summary = this.summary();
    if (!summary || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.parkingLots
      .lotReviews(this.selectedLotId(), summary.page + 1, PAGE_SIZE)
      .subscribe({
        next: (page) => {
          this.summary.set(page);
          this.items.update((items) => [...items, ...page.items]);
          this.loadingMore.set(false);
        },
        error: (err: unknown) => {
          this.loadingMore.set(false);
          this.error.set(apiErrorMessage(err, 'Não foi possível carregar mais avaliações.'));
        },
      });
  }

  // ----- moderação -----

  toggleHidden(review: ReviewResponse): void {
    this.moderate(review, { isHidden: !review.isHidden, ownerResponse: null },
      review.isHidden
        ? 'Avaliação reexibida: voltou para a página pública e para a média.'
        : 'Avaliação ocultada: saiu da página pública e da média.');
  }

  openResponse(review: ReviewResponse): void {
    this.respondingId.set(review.id);
    this.responseDraft.set(review.ownerResponse ?? '');
    this.feedback.set(null);
  }

  closeResponse(): void {
    this.respondingId.set(null);
    this.responseDraft.set('');
  }

  saveResponse(review: ReviewResponse): void {
    const text = this.responseDraft().trim();
    if (text.length > 500) {
      this.error.set('A resposta deve ter no máximo 500 caracteres.');
      return;
    }
    this.moderate(review, { isHidden: null, ownerResponse: text },
      text ? 'Resposta publicada na página do local.' : 'Resposta removida.');
  }

  clearResponse(review: ReviewResponse): void {
    this.moderate(review, { isHidden: null, ownerResponse: '' }, 'Resposta removida.');
  }

  private moderate(
    review: ReviewResponse,
    request: { isHidden: boolean | null; ownerResponse: string | null },
    successMessage: string,
  ): void {
    if (this.savingIds().has(review.id)) return;
    this.setSaving(review.id, true);
    this.error.set(null);
    this.parkingLots.moderateReview(this.selectedLotId(), review.id, request).subscribe({
      next: (updated) => {
        this.setSaving(review.id, false);
        this.items.update((items) =>
          items.map((item) => (item.id === updated.id ? updated : item)),
        );
        if (this.respondingId() === review.id) this.closeResponse();
        this.feedback.set(successMessage);
        // Média/contagem do cabeçalho e do seletor podem ter mudado
        // (ocultar/reexibir): recarrega o resumo sem perder a lista.
        this.refreshSummary();
      },
      error: (err: unknown) => {
        this.setSaving(review.id, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível moderar a avaliação agora.'));
      },
    });
  }

  // ----- formatação -----

  dateLabel(isoDate: string): string {
    const date = new Date(isoDate);
    const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
    if (days <= 0) return 'hoje';
    if (days === 1) return 'ontem';
    if (days < 30) return `há ${days} dias`;
    return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  initial(name: string): string {
    return name.trim().charAt(0).toUpperCase() || '?';
  }

  // ----- dados -----

  private loadLots(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.listMine().subscribe({
      next: (lots) => {
        this.lots.set(lots);
        const wanted = this.route.snapshot.queryParamMap.get('lot');
        const initial =
          lots.find((lot) => lot.id === wanted)?.id ?? lots[0]?.id ?? '';
        this.selectedLotId.set(initial);
        this.state.set('ready');
        if (initial) this.loadReviews();
      },
      error: (err: unknown) => {
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar seus locais.'));
      },
    });
  }

  private loadReviews(): void {
    if (!this.selectedLotId()) return;
    this.loadingReviews.set(true);
    this.error.set(null);
    this.parkingLots.lotReviews(this.selectedLotId(), 1, PAGE_SIZE).subscribe({
      next: (page) => {
        this.summary.set(page);
        this.items.set(page.items);
        this.loadingReviews.set(false);
      },
      error: (err: unknown) => {
        this.loadingReviews.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar as avaliações agora.'));
      },
    });
  }

  /** Atualiza média/contagem (cabeçalho + seletor) após moderar. */
  private refreshSummary(): void {
    const lotId = this.selectedLotId();
    this.parkingLots.lotReviews(lotId, 1, 1).subscribe({
      next: (page) => {
        this.summary.update((summary) =>
          summary
            ? {
                ...summary,
                averageRating: page.averageRating,
                reviewCount: page.reviewCount,
                hiddenCount: page.hiddenCount,
                totalCount: page.totalCount,
                ratingDistribution: page.ratingDistribution,
              }
            : summary,
        );
        this.lots.update((lots) =>
          lots.map((lot) =>
            lot.id === lotId
              ? { ...lot, averageRating: page.averageRating, reviewCount: page.reviewCount }
              : lot,
          ),
        );
      },
      error: () => undefined,
    });
  }

  private setSaving(id: string, saving: boolean): void {
    this.savingIds.update((ids) => {
      const next = new Set(ids);
      if (saving) next.add(id);
      else next.delete(id);
      return next;
    });
  }
}
