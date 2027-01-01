import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PublicParkingLotResponse } from './models';
import { AmenityChips } from './amenities';
import { FavoriteButton } from './favorite-button';
import { OpeningBadge } from './opening-badge';
import { ParkingPhoto } from './parking-photo';
import { RatingStars } from './rating-stars';
import { LiveStatusChip, PlaceTags, PlaceTypeBadge, menuLabel, priceLevelLabel } from './place-type';
import { LiveBadge } from './cameras';
import { CouponBadge } from './coupons';
import { TodayEventBadge } from './events';
import { VerifiedBadge } from './approval';
import { chipPrices, spotsState } from './parking-info';

/**
 * Card rico de local (busca pública e página de favoritos): capa com
 * coração de favoritar, selo do tipo e da galeria, selo Ao vivo (câmera
 * pública), nome, distância,
 * endereço, estrelas e aberto agora. Estacionamento mostra vagas e
 * preços; os demais tipos mostram faixa de preço ($–$$$$), movimento agora,
 * descrição curta e tags. O card inteiro é um link para /local/:id —
 * menos o coração, que favorita sem navegar.
 */
@Component({
  selector: 'app-parking-lot-card',
  imports: [RouterLink, ParkingPhoto, OpeningBadge, AmenityChips, RatingStars, FavoriteButton, PlaceTypeBadge, LiveStatusChip, PlaceTags, LiveBadge, CouponBadge, TodayEventBadge, VerifiedBadge],
  template: `
    <a
      class="lot-card"
      [class.is-selected]="selected()"
      [routerLink]="['/local', lot().id]">
      <span class="lot-photo-wrap">
        <app-parking-photo class="lot-photo" [photoUrl]="lot().photoUrl" [name]="lot().name" />
        <app-place-type-badge class="lot-type" [type]="lot().type" />
        <app-favorite-button class="lot-favorite" [lotId]="lot().id" [lotName]="lot().name" />
        @if (lot().photoCount > 1) {
          <span class="lot-photo-count" [attr.aria-label]="lot().photoCount + ' fotos'">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="10" r="1.6" /><path d="m5 17 4.5-4.5 3 3L17 11l2 2" /></svg>
            {{ lot().photoCount }}
          </span>
        }
      </span>
      <span class="lot-card-top">
        <span class="lot-name">{{ lot().name }}</span>
        @if (lot().distanceKm !== null) {
          <span class="distance-badge">{{ formatDistance(lot().distanceKm) }}</span>
        }
      </span>
      <span class="lot-address muted">
        {{ lot().address }}@if (lot().neighborhood) { · {{ lot().neighborhood }} }
      </span>
      <span class="lot-rating">
        <app-rating-stars [averageRating]="lot().averageRating" [reviewCount]="lot().reviewCount" />
      </span>
      @if (lot().type !== 'parking' && lot().description) {
        <span class="lot-description muted">{{ lot().description }}</span>
      }
      <span class="lot-meta">
        @if (lot().todayEvent; as todayEvent) {
          <app-today-event-badge [event]="todayEvent" />
        }
        <app-opening-badge [isOpenNow]="lot().isOpenNow" [label]="lot().openingStatusLabel" />
        @if (lot().hasLiveCamera) {
          <app-live-badge [count]="lot().liveCameraCount" />
        }
        @if (lot().hasCoupon) {
          <app-coupon-badge [count]="lot().couponCount ?? 0" />
        }
        @if (lot().isVerified) {
          <app-verified-badge />
        }
        @if (lot().type === 'parking') {
          @if (lot().availability; as availability) {
            <span
              class="spots-chip"
              [class.is-full]="spotsState(availability) === 'full'"
              [class.is-unknown]="spotsState(availability) === 'unknown'">
              @switch (spotsState(availability)) {
                @case ('full') {
                  Sem vagas
                }
                @case ('unknown') {
                  Vagas não informadas
                }
                @default {
                  {{ availability.availableSpots }}/{{ availability.totalSpots }} vagas livres
                }
              }
            </span>
          }
          @for (price of chipPrices(lot().priceTable); track price.label) {
            <span class="price-chip">{{ price.label }} {{ formatMoney(price.value) }}</span>
          } @empty {
            <span class="price-chip is-muted">Preço não informado</span>
          }
        } @else {
          @if (priceLevel(); as level) {
            <span class="price-chip" [attr.aria-label]="'Faixa de preço ' + level">{{ level }}</span>
          } @else {
            <span class="price-chip is-muted">Preço não informado</span>
          }
          <app-live-status-chip [status]="lot().liveStatus" [updatedAt]="lot().liveStatusUpdatedAt" />
          @if (lot().hasMenu) {
            <span class="menu-chip">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" /></svg>
              {{ menuLabel(lot().type) }}@if (lot().menuItemCount > 0) { · {{ lot().menuItemCount }} {{ lot().menuItemCount === 1 ? 'item' : 'itens' }} }
            </span>
          }
        }
      </span>
      @if (lot().type !== 'parking' && lot().tags.length > 0) {
        <app-place-tags class="lot-tags" [tags]="lot().tags" [max]="3" />
      }
      @if (lot().todayHoursLabel) {
        <span class="lot-hours muted small">Hoje: {{ lot().todayHoursLabel }}</span>
      } @else if (lot().openingHours) {
        <span class="lot-hours muted small">{{ lot().openingHours }}</span>
      }
      @if (lot().amenities.length > 0) {
        <app-amenity-chips class="lot-amenities" [amenities]="lot().amenities" [max]="4" />
      }
    </a>
  `,
  styles: `
    :host {
      display: block;
    }

    /* card de resultado (é um link para /local/:id) */
    .lot-card {
      text-decoration: none;
      display: grid;
      gap: 0.35rem;
      text-align: left;
      width: 100%;
      padding: 1.05rem 1.15rem;
      font: inherit;
      color: var(--text);
      cursor: pointer;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      transition:
        border-color 0.18s ease,
        box-shadow 0.18s ease;
      animation: page-in 0.35s var(--ease-out) both;
      -webkit-tap-highlight-color: transparent;
    }

    .lot-card:hover {
      border-color: var(--border-strong);
      box-shadow: var(--shadow-hover);
    }

    .lot-card.is-selected {
      border-color: var(--accent);
      box-shadow:
        0 0 0 1px var(--accent),
        var(--shadow-hover);
    }

    .lot-card-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 0.8rem;
    }

    .lot-name {
      min-width: 0;
      font-weight: 700;
      font-size: 1.05rem;
      letter-spacing: -0.02em;
      color: var(--heading);
      overflow-wrap: anywhere;
    }

    .distance-badge {
      flex: none;
      padding: 0.18rem 0.65rem;
      border-radius: 999px;
      background: var(--accent-soft);
      border: 1px solid var(--accent-border);
      color: var(--accent-ink-strong);
      font-weight: 700;
      font-size: 0.82rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .lot-address {
      font-size: 0.92rem;
      line-height: 1.45;
      overflow-wrap: anywhere;
    }

    .lot-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
      margin-top: 0.3rem;
      min-width: 0;
    }

    /* selo nenhum passa da largura do card (nome de evento longo etc.) */
    .lot-meta > * {
      max-width: 100%;
      min-width: 0;
    }

    .spots-chip,
    .price-chip {
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      font-size: 0.83rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }

    .spots-chip {
      background: var(--success-soft);
      color: var(--success);
      border: 1px solid var(--success-border);
    }

    .spots-chip.is-full {
      background: var(--danger-soft);
      color: var(--danger);
      border-color: var(--danger-border);
    }

    .spots-chip.is-unknown {
      background: var(--surface-2);
      color: var(--muted);
      border-color: var(--border);
    }

    .price-chip {
      background: var(--primary-soft);
      color: var(--primary-ink);
      border: 1px solid var(--primary-border);
    }

    .lot-hours {
      margin-top: 0.15rem;
      overflow-wrap: anywhere;
    }

    /* foto de capa do card (+ coração e selo com a quantidade da galeria) */
    .lot-photo-wrap {
      position: relative;
      display: block;
      margin: -1.05rem -1.15rem 0.35rem;
    }

    .lot-photo {
      aspect-ratio: 16 / 10;
      border-radius: var(--radius) var(--radius) 0 0;
    }

    .lot-favorite {
      position: absolute;
      top: 0.7rem;
      right: 0.7rem;
      z-index: 1;
    }

    .lot-type {
      position: absolute;
      top: 0.7rem;
      left: 0.7rem;
      z-index: 1;
      max-width: calc(100% - 4.8rem);
    }

    .lot-description {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      font-size: 0.92rem;
      line-height: 1.45;
      overflow-wrap: anywhere;
    }

    .price-chip.is-muted {
      background: var(--surface-2);
      color: var(--muted);
      border-color: var(--border);
      font-weight: 600;
    }

    .menu-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      font-size: 0.83rem;
      font-weight: 700;
      background: var(--accent-soft);
      color: var(--accent-ink-strong);
      border: 1px solid var(--accent-border);
      font-variant-numeric: tabular-nums;
      max-width: 100%;
      overflow-wrap: anywhere;
    }

    .lot-tags {
      margin-top: 0.3rem;
    }

    .lot-photo-count {
      position: absolute;
      right: 0.7rem;
      bottom: 0.7rem;
      display: inline-flex;
      align-items: center;
      gap: 0.32rem;
      padding: 0.16rem 0.55rem;
      border-radius: 999px;
      background: rgb(19 40 58 / 0.65);
      color: #fff;
      font-size: 0.78rem;
      font-weight: 700;
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
    }

    .lot-amenities {
      margin-top: 0.3rem;
    }

    .lot-rating {
      display: block;
      margin-top: 0.3rem;
    }
  `,
})
export class ParkingLotCard {
  readonly lot = input.required<PublicParkingLotResponse>();
  /** Destaque de sincronia com o pino do mapa (busca pública). */
  readonly selected = input(false);

  protected readonly priceLevel = computed(() => priceLevelLabel(this.lot().priceLevel));
  protected readonly menuLabel = menuLabel;
  protected readonly chipPrices = chipPrices;
  protected readonly spotsState = spotsState;

  protected formatDistance(distanceKm: number | null): string {
    if (distanceKm === null) return '';
    if (distanceKm < 1) return `${Math.max(10, Math.round((distanceKm * 1000) / 10) * 10)} m`;
    return `${distanceKm.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  }

  protected formatMoney(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
