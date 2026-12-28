import { Component, computed, input } from '@angular/core';

/**
 * Estrelas de avaliação (exibição): 5 estrelas SVG com preenchimento
 * proporcional à média (champanhe), média formatada em pt-BR e contagem.
 * Sem avaliações, mostra "Sem avaliações" discreto (ou nada, com
 * [showEmpty]="false"). Só exibição — a entrada tocável mora no formulário
 * da seção de avaliações do detalhe.
 */
@Component({
  selector: 'app-rating-stars',
  template: `
    @if (averageRating() !== null && reviewCount() > 0) {
      <span class="rating" [attr.aria-label]="ariaLabel()">
        <span class="stars" aria-hidden="true">
          <span class="stars-row stars-empty">
            @for (star of stars; track star) {
              <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()">
                <path [attr.d]="starPath" />
              </svg>
            }
          </span>
          <span class="stars-row stars-filled" [style.width.%]="fillPercent()">
            @for (star of stars; track star) {
              <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()">
                <path [attr.d]="starPath" />
              </svg>
            }
          </span>
        </span>
        <strong class="rating-average">{{ formattedAverage() }}</strong>
        <span class="rating-count">({{ reviewCount() }})</span>
      </span>
    } @else if (showEmpty()) {
      <span class="rating-empty">Sem avaliações</span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
    }

    .rating {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font-variant-numeric: tabular-nums;
    }

    .stars {
      position: relative;
      display: inline-flex;
      line-height: 0;
    }

    .stars-row {
      display: inline-flex;
      gap: 1px;
    }

    .stars-empty {
      color: var(--border-strong);
    }

    .stars-empty svg,
    .stars-filled svg {
      flex: none;
      fill: currentColor;
    }

    /* Preenchimento proporcional à média, recortado por cima das vazias. */
    .stars-filled {
      position: absolute;
      inset: 0 auto 0 0;
      overflow: hidden;
      color: var(--accent);
    }

    .rating-average {
      color: var(--primary-dark);
      font-weight: 700;
    }

    .rating-count {
      color: var(--muted);
      font-size: 0.88rem;
    }

    .rating-empty {
      color: var(--muted);
      font-size: 0.88rem;
    }
  `,
})
export class RatingStars {
  readonly averageRating = input<number | null>(null);
  readonly reviewCount = input(0);
  readonly showEmpty = input(true);
  readonly size = input(15);

  protected readonly stars = [1, 2, 3, 4, 5];
  protected readonly starPath =
    'M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45l-5.8 3.05L7.3 14.05 2.6 9.45l6.5-.95z';

  protected readonly fillPercent = computed(() => {
    const average = this.averageRating() ?? 0;
    return Math.max(0, Math.min(100, (average / 5) * 100));
  });

  protected readonly formattedAverage = computed(() =>
    (this.averageRating() ?? 0).toLocaleString('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
  );

  protected readonly ariaLabel = computed(
    () =>
      `Avaliação média ${this.formattedAverage()} de 5, em ${this.reviewCount()} ` +
      (this.reviewCount() === 1 ? 'avaliação' : 'avaliações'),
  );
}
