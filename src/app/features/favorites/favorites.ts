import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subscription, forkJoin, of } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { FavoritesService } from '../../core/favorites.service';
import { PublicParkingService } from '../../core/public-parking.service';
import { PublicParkingLotResponse } from '../../shared/models';
import { ParkingLotCard } from '../../shared/parking-lot-card';

type FavoritesState = 'loading' | 'ready' | 'error';
type FavoritesSort = 'recent' | 'name';

/**
 * Página de favoritos (/favoritos), conta opcional: os ids efetivos
 * (da conta logado, do aparelho deslogado) viram cards ricos via
 * GET /public/parking-lots/by-ids, em lotes de 100. Favorito
 * desativado/excluído não volta da API e é limpo em silêncio.
 * Desfavoritar pelo coração tira o card na hora. Quando a lista da
 * conta chega depois da abertura (login/migração), recarrega sozinha.
 */
@Component({
  selector: 'app-favorites',
  imports: [RouterLink, ParkingLotCard],
  templateUrl: './favorites.html',
  styleUrl: './favorites.css',
})
export class Favorites implements OnInit {
  private readonly favoritesService = inject(FavoritesService);
  private readonly auth = inject(AuthService);
  readonly isAuthenticated = this.auth.isAuthenticated;
  private readonly publicParking = inject(PublicParkingService);
  private subscription: Subscription | null = null;

  readonly state = signal<FavoritesState>('loading');
  readonly error = signal<string | null>(null);
  readonly sort = signal<FavoritesSort>('recent');
  /** Lotes carregados da API (só ativos); a exibição cruza com os favoritos atuais. */
  private readonly loadedLots = signal<PublicParkingLotResponse[]>([]);

  readonly favoritesCount = this.favoritesService.count;

  /** Cards exibidos: carregados que continuam favoritados, na ordem escolhida. */
  readonly lots = computed(() => {
    const entries = this.favoritesService.favorites();
    const addedAtById = new Map(entries.map((entry) => [entry.id, entry.addedAt]));
    const visible = this.loadedLots().filter((lot) => addedAtById.has(lot.id));
    return this.sort() === 'name'
      ? visible.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      : visible.sort(
          (a, b) => (addedAtById.get(b.id) ?? 0) - (addedAtById.get(a.id) ?? 0),
        );
  });

  private loadedIdsKey = '';
  private initialized = false;

  constructor() {
    // A lista efetiva mudou fora da página (conta carregou, outra aba,
    // login/logout): busca os cards dos ids novos sem recarregar a rota.
    effect(() => {
      const key = this.favoritesService.ids().join(',');
      if (!this.initialized || key === this.loadedIdsKey) return;
      untracked(() => this.load());
    });
  }

  ngOnInit(): void {
    this.initialized = true;
    this.load();
  }

  onSortChange(event: Event): void {
    this.sort.set((event.target as HTMLSelectElement).value as FavoritesSort);
  }

  retry(): void {
    this.load();
  }

  private load(): void {
    const ids = this.favoritesService.ids();
    this.loadedIdsKey = ids.join(',');
    if (ids.length === 0) {
      this.loadedLots.set([]);
      this.state.set('ready');
      return;
    }
    if (this.loadedLots().length === 0) this.state.set('loading');
    this.error.set(null);
    this.subscription?.unsubscribe();
    // by-ids tem teto de 100 por chamada: lotes e junta na ordem.
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    const requests = chunks.map((chunk) => this.publicParking.getByIds(chunk));
    this.subscription = (requests.length ? forkJoin(requests) : of([])).subscribe({
      next: (chunkLots) => {
        const lots = chunkLots.flat();
        // Quem não voltou foi desativado/excluído: limpa o favorito morto.
        this.favoritesService.prune(new Set(lots.map((lot) => lot.id)));
        this.loadedLots.set(lots);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        this.state.set('error');
        this.error.set(
          apiErrorMessage(err, 'Não foi possível carregar seus favoritos agora. Tente de novo.'),
        );
      },
    });
  }
}
