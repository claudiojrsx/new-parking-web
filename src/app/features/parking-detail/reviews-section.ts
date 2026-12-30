import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountService } from '../../core/account.service';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import { ReviewsService } from '../../core/reviews.service';
import { ToastService } from '../../core/toast.service';
import { ParkingLotReviewsResponse, ReviewResponse } from '../../shared/models';
import { RatingStars } from '../../shared/rating-stars';

type ReviewsState = 'loading' | 'ready' | 'error';

const PAGE_SIZE = 5;

/**
 * Seção "Avaliações" do detalhe público: média grande, distribuição em
 * barras, lista paginada ("Ver mais") e formulário do visitante
 * (conta opcional, uma avaliação por aparelho/conta — reenviar edita
 * a própria; logado, o nome da conta vem pré-preenchido e editável).
 * Dono logado vendo o próprio estacionamento não avalia: vê o aviso com
 * atalho para a moderação em /avaliacoes.
 */
@Component({
  selector: 'app-reviews-section',
  imports: [FormsModule, RouterLink, RatingStars],
  templateUrl: './reviews-section.html',
  styleUrl: './reviews-section.css',
})
export class ReviewsSection implements OnInit {
  private readonly reviews = inject(ReviewsService);
  private readonly toast = inject(ToastService);
  private readonly account = inject(AccountService);
  private readonly auth = inject(AuthService);
  readonly isAuthenticated = this.auth.isAuthenticated;
  private readonly parkingLots = inject(ParkingLotsService);

  readonly lotId = input.required<string>();
  /** Avisa o detalhe para atualizar média/contagem do cabeçalho. */
  readonly summaryChanged = output<{ averageRating: number | null; reviewCount: number }>();

  readonly state = signal<ReviewsState>('loading');
  readonly error = signal<string | null>(null);
  readonly summary = signal<ParkingLotReviewsResponse | null>(null);
  readonly items = signal<ReviewResponse[]>([]);
  readonly loadingMore = signal(false);

  /** Avaliação deste aparelho, se já avaliou ("você já avaliou"). */
  readonly myReview = signal<ReviewResponse | null>(null);
  /** Dono logado é dono deste lote: formulário escondido. */
  readonly isOwnLot = signal(false);

  // Formulário
  readonly formOpen = signal(false);
  readonly editing = signal(false);
  readonly rating = signal(0);
  readonly hoverRating = signal(0);
  readonly authorName = signal('');
  readonly comment = signal('');
  readonly submitting = signal(false);
  readonly formError = signal<string | null>(null);
  readonly confirmDelete = signal(false);
  readonly deleting = signal(false);

  readonly stars = [1, 2, 3, 4, 5];
  readonly starPath =
    'M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45l-5.8 3.05L7.3 14.05 2.6 9.45l6.5-.95z';

  readonly hasMore = computed(() => {
    const summary = this.summary();
    return summary !== null && summary.page < summary.totalPages;
  });

  readonly distribution = computed(() => {
    const summary = this.summary();
    if (!summary) return [];
    return summary.ratingDistribution.map((item) => ({
      ...item,
      percent: summary.reviewCount === 0 ? 0 : (item.count / summary.reviewCount) * 100,
    }));
  });

  readonly formattedAverage = computed(() => {
    const average = this.summary()?.averageRating;
    return average === null || average === undefined
      ? '—'
      : average.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  });

  ngOnInit(): void {
    this.authorName.set(this.auth.user()?.name ?? this.reviews.rememberedName());
    this.loadFirstPage();
    this.loadMine();
    this.checkOwnLot();
  }

  retry(): void {
    this.loadFirstPage();
  }

  loadMore(): void {
    const summary = this.summary();
    if (!summary || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.reviews.list(this.lotId(), summary.page + 1, PAGE_SIZE).subscribe({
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

  // ----- formulário -----

  openForm(editing: boolean): void {
    this.editing.set(editing);
    this.formError.set(null);
    if (editing && this.myReview()) {
      const mine = this.myReview()!;
      this.rating.set(mine.rating);
      this.authorName.set(mine.authorName);
      this.comment.set(mine.comment ?? '');
    } else if (!editing) {
      this.rating.set(0);
      this.comment.set('');
      if (!this.authorName()) {
        this.authorName.set(this.auth.user()?.name ?? this.reviews.rememberedName());
      }
    }
    this.formOpen.set(true);
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.formError.set(null);
  }

  pickRating(value: number): void {
    this.rating.set(value);
  }

  submit(): void {
    const rating = this.rating();
    const name = this.authorName().trim();
    if (rating < 1 || rating > 5) {
      this.formError.set('Escolha uma nota de 1 a 5 estrelas.');
      return;
    }
    if (name.length < 2) {
      this.formError.set('Informe seu nome (pelo menos 2 caracteres).');
      return;
    }
    if (this.comment().trim().length > 500) {
      this.formError.set('O comentário deve ter no máximo 500 caracteres.');
      return;
    }

    this.submitting.set(true);
    this.formError.set(null);
    const wasEditing = this.editing();
    this.reviews.upsert(this.lotId(), rating, name, this.comment()).subscribe({
      next: (review) => {
        this.submitting.set(false);
        this.myReview.set(review);
        this.reviews.rememberName(name);
        this.formOpen.set(false);
        this.toast.success(
          wasEditing ? 'Sua avaliação foi atualizada. Obrigado!' : 'Avaliação publicada. Obrigado!',
        );
        this.loadFirstPage();
      },
      error: (err: unknown) => {
        this.submitting.set(false);
        this.formError.set(apiErrorMessage(err, 'Não foi possível enviar sua avaliação agora.'));
      },
    });
  }

  askDelete(): void {
    this.confirmDelete.set(true);
  }

  cancelDelete(): void {
    this.confirmDelete.set(false);
  }

  deleteMine(): void {
    this.deleting.set(true);
    const done = () => {
      this.deleting.set(false);
      this.confirmDelete.set(false);
      this.myReview.set(null);
      this.formOpen.set(false);
      this.toast.success('Sua avaliação foi apagada.');
      this.loadFirstPage();
    };
    const fail = (err: unknown) => {
      this.deleting.set(false);
      this.formError.set(apiErrorMessage(err, 'Não foi possível apagar sua avaliação agora.'));
    };
    const deleteFromDevice = () =>
      this.reviews.deleteMine(this.lotId()).subscribe({ next: done, error: fail });
    const mine = this.myReview();
    if (this.auth.isAuthenticated() && mine) {
      // Pela conta (vale mesmo se avaliou em outro aparelho); se ainda
      // não migrou (404), apaga pelo token deste aparelho.
      this.account.deleteMyReview(mine.id).subscribe({
        next: done,
        error: (err: unknown) => {
          if (err instanceof HttpErrorResponse && err.status === 404) deleteFromDevice();
          else fail(err);
        },
      });
    } else {
      deleteFromDevice();
    }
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

  private loadFirstPage(): void {
    this.state.set('loading');
    this.error.set(null);
    this.reviews.list(this.lotId(), 1, PAGE_SIZE).subscribe({
      next: (page) => {
        this.summary.set(page);
        this.items.set(page.items);
        this.state.set('ready');
        this.summaryChanged.emit({
          averageRating: page.averageRating,
          reviewCount: page.reviewCount,
        });
      },
      error: (err: unknown) => {
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar as avaliações agora.'));
      },
    });
  }

  private loadMine(): void {
    this.reviews.mine(this.lotId()).subscribe({
      next: (review) => this.myReview.set(review),
      error: (err: unknown) => {
        // 404 = este aparelho ainda não avaliou. Logado, pode ter
        // avaliado em outro aparelho: procura na conta. O resto não
        // bloqueia a seção (o formulário continua disponível).
        if (err instanceof HttpErrorResponse && err.status === 404) {
          if (this.auth.isAuthenticated()) {
            this.account.listMyReviews().subscribe({
              next: (reviews) =>
                this.myReview.set(
                  reviews.find((review) => review.parkingLotId === this.lotId()) ?? null,
                ),
              error: () => undefined,
            });
          }
        } else {
          this.myReview.set(null);
        }
      },
    });
  }

  private checkOwnLot(): void {
    if (!this.auth.isAuthenticated()) return;
    this.parkingLots.listMine().subscribe({
      next: (lots) => this.isOwnLot.set(lots.some((lot) => lot.id === this.lotId())),
      error: () => this.isOwnLot.set(false),
    });
  }
}
