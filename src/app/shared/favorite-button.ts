import { Component, computed, inject, input } from '@angular/core';
import { AccountInviteService } from '../core/account-invite.service';
import { FavoritesService } from '../core/favorites.service';
import { MetricsService } from '../core/metrics.service';

/**
 * Coração de favoritar (cards da busca, detalhe, página de favoritos).
 *
 * - Tocar NÃO navega: o clique para aqui (preventDefault +
 *   stopPropagation), mesmo dentro do card que é um link.
 * - Favoritar registra o evento favoriteClick nas métricas do dono
 *   (desfavoritar não registra); o dono logado não conta nos próprios
 *   lotes, como nas demais métricas.
 * - Sem rótulo, é um botão redondo sobre a foto do card; com
 *   [withLabel]="true", vira pílula "Favoritar/Favoritado" (detalhe).
 */
@Component({
  selector: 'app-favorite-button',
  template: `
    <button
      type="button"
      class="favorite-button"
      [class.is-favorite]="isFavorite()"
      [class.with-label]="withLabel()"
      [attr.aria-pressed]="isFavorite()"
      [attr.aria-label]="ariaLabel()"
      [title]="isFavorite() ? 'Remover dos favoritos' : 'Adicionar aos favoritos'"
      (click)="onToggle($event)">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path [attr.d]="heartPath" />
      </svg>
      @if (withLabel()) {
        <span>{{ isFavorite() ? 'Favoritado' : 'Favoritar' }}</span>
      }
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
    }

    .favorite-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.45rem;
      width: 42px;
      height: 42px;
      padding: 0;
      border-radius: 999px;
      border: 1px solid var(--fav-border);
      background: var(--fav-bg);
      color: var(--fav-ink);
      cursor: pointer;
      box-shadow: 0 2px 10px rgb(19 40 58 / 0.18);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      -webkit-tap-highlight-color: transparent;
      transition:
        color 0.18s ease,
        border-color 0.18s ease,
        background 0.18s ease,
        transform 0.18s var(--ease-out);
    }

    .favorite-button svg {
      width: 20px;
      height: 20px;
      flex: none;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.1;
      stroke-linejoin: round;
      transition: transform 0.18s var(--ease-out);
    }

    .favorite-button:hover {
      color: var(--danger);
      border-color: var(--danger-border);
      background: var(--fav-bg-hover);
    }

    .favorite-button.is-favorite:hover {
      background: var(--danger-soft);
    }

    .favorite-button:active svg {
      transform: scale(0.86);
    }

    .favorite-button:focus-visible {
      outline: none;
      box-shadow: var(--ring);
    }

    /* Favoritado: coração preenchido no vermelho discreto do tema. */
    .favorite-button.is-favorite {
      color: var(--danger);
      border-color: var(--danger-border);
      background: var(--danger-soft);
    }

    .favorite-button.is-favorite svg {
      fill: currentColor;
      animation: favorite-pop 0.32s var(--ease-out);
    }

    @keyframes favorite-pop {
      0% { transform: scale(0.7); }
      55% { transform: scale(1.25); }
      100% { transform: scale(1); }
    }

    @media (prefers-reduced-motion: reduce) {
      .favorite-button,
      .favorite-button svg {
        transition: none;
        animation: none;
      }
    }

    /* Variante com rótulo (detalhe): pílula na altura dos demais botões. */
    .favorite-button.with-label {
      width: auto;
      min-height: 42px;
      height: auto;
      padding: 0.45rem 1rem;
      font: inherit;
      font-weight: 600;
      font-size: 0.95rem;
      background: var(--surface);
      border-color: var(--border-strong);
      box-shadow: none;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
    }

    .favorite-button.with-label svg {
      width: 17px;
      height: 17px;
    }

    .favorite-button.with-label.is-favorite {
      background: var(--danger-soft);
      border-color: var(--danger-border);
    }
  `,
})
export class FavoriteButton {
  private readonly favorites = inject(FavoritesService);
  private readonly invite = inject(AccountInviteService);
  private readonly metrics = inject(MetricsService);

  readonly lotId = input.required<string>();
  /** Nome do local, para o aria-label ficar específico. */
  readonly lotName = input<string>('');
  readonly withLabel = input(false);

  protected readonly heartPath =
    'M12 20.7C6.4 16.9 3 13.6 3 9.9 3 7.2 5 5 7.6 5c1.7 0 3.4.9 4.4 2.4C13 5.9 14.7 5 16.4 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7-9 10.8z';

  protected readonly isFavorite = computed(() => this.favorites.isFavorite(this.lotId()));

  protected readonly ariaLabel = computed(() => {
    const name = this.lotName() ? ` ${this.lotName()}` : '';
    return this.isFavorite()
      ? `Remover${name} dos favoritos`
      : `Adicionar${name} aos favoritos`;
  });

  protected onToggle(event: Event): void {
    // Dentro do card-link: favoritar nunca navega para o detalhe.
    event.preventDefault();
    event.stopPropagation();
    const nowFavorite = this.favorites.toggle(this.lotId());
    if (nowFavorite) {
      this.metrics.recordClick(this.lotId(), 'favoriteClick');
      // Momento de valor: convite suave (deslogado; o serviço filtra).
      this.invite.maybe('favorite');
    }
  }
}
