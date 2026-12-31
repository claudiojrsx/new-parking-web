import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountService } from '../../core/account.service';
import { apiErrorMessage } from '../../core/api-error';
import { ToastService } from '../../core/toast.service';
import { MyReviewResponse } from '../../shared/models';
import { RatingStars } from '../../shared/rating-stars';
import { UserAvatar } from '../../shared/user-avatar';

type MyReviewsState = 'loading' | 'ready' | 'error';

/**
 * Minhas avaliações (/minhas-avaliacoes, só logado): as avaliações
 * ligadas à conta, em qualquer aparelho — editar nota/nome/comentário
 * (PATCH /me/reviews/{id}) ou apagar (DELETE /me/reviews/{id}).
 * Avaliar continua podendo ser anônimo na página do local; ao entrar,
 * as do aparelho são ligadas à conta pelo merge.
 */
@Component({
  selector: 'app-my-reviews',
  imports: [FormsModule, RouterLink, RatingStars, UserAvatar],
  templateUrl: './my-reviews.html',
  styleUrl: './my-reviews.css',
})
export class MyReviews implements OnInit {
  private readonly account = inject(AccountService);
  private readonly toast = inject(ToastService);

  readonly state = signal<MyReviewsState>('loading');
  readonly error = signal<string | null>(null);
  readonly reviews = signal<MyReviewResponse[]>([]);

  readonly editingId = signal<string | null>(null);
  readonly editRating = signal(0);
  readonly editHover = signal(0);
  readonly editName = signal('');
  readonly editComment = signal('');
  readonly saving = signal(false);
  readonly editError = signal<string | null>(null);

  readonly confirmDeleteId = signal<string | null>(null);
  readonly deletingId = signal<string | null>(null);

  readonly stars = [1, 2, 3, 4, 5];
  readonly starPath =
    'M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45l-5.8 3.05L7.3 14.05 2.6 9.45l6.5-.95z';

  ngOnInit(): void {
    this.load();
  }

  retry(): void {
    this.load();
  }

  dateLabel(isoDate: string): string {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  openEdit(review: MyReviewResponse): void {
    this.editingId.set(review.id);
    this.editRating.set(review.rating);
    this.editName.set(review.authorName);
    this.editComment.set(review.comment ?? '');
    this.editError.set(null);
    this.confirmDeleteId.set(null);
  }

  closeEdit(): void {
    this.editingId.set(null);
    this.editError.set(null);
  }

  saveEdit(review: MyReviewResponse): void {
    const rating = this.editRating();
    const name = this.editName().trim();
    if (rating < 1 || rating > 5) {
      this.editError.set('Escolha uma nota de 1 a 5 estrelas.');
      return;
    }
    if (name.length < 2) {
      this.editError.set('Informe seu nome (pelo menos 2 caracteres).');
      return;
    }
    if (this.editComment().trim().length > 500) {
      this.editError.set('O comentário deve ter no máximo 500 caracteres.');
      return;
    }
    this.saving.set(true);
    this.editError.set(null);
    this.account
      .updateMyReview(review.id, {
        rating,
        authorName: name,
        comment: this.editComment().trim() ? this.editComment().trim() : null,
      })
      .subscribe({
        next: (updated) => {
          this.saving.set(false);
          this.editingId.set(null);
          this.reviews.update((reviews) =>
            reviews.map((item) =>
              item.id === review.id ? { ...item, ...updated, placeName: item.placeName } : item,
            ),
          );
          this.toast.success('Avaliação atualizada.');
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.editError.set(apiErrorMessage(err, 'Não foi possível salvar a avaliação.'));
        },
      });
  }

  askDelete(id: string): void {
    this.confirmDeleteId.set(id);
    this.editingId.set(null);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  deleteReview(review: MyReviewResponse): void {
    this.deletingId.set(review.id);
    this.account.deleteMyReview(review.id).subscribe({
      next: () => {
        this.deletingId.set(null);
        this.confirmDeleteId.set(null);
        this.reviews.update((reviews) => reviews.filter((item) => item.id !== review.id));
        this.toast.success('Avaliação apagada.');
      },
      error: (err: unknown) => {
        this.deletingId.set(null);
        this.error.set(apiErrorMessage(err, 'Não foi possível apagar a avaliação agora.'));
      },
    });
  }

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.account.listMyReviews().subscribe({
      next: (reviews) => {
        const sorted = [...reviews].sort(
          (a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc),
        );
        this.reviews.set(sorted);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar suas avaliações agora.'));
      },
    });
  }
}
