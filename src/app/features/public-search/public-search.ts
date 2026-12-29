import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  inject,
  untracked,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { Subscription } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error';
import { PublicParkingService } from '../../core/public-parking.service';
import { MetricsService } from '../../core/metrics.service';
import { FavoritesService } from '../../core/favorites.service';
import { PublicParkingLotResponse } from '../../shared/models';
import { AmenityChips, AmenityCode, amenityOptionsFor } from '../../shared/amenities';
import {
  LiveStatus,
  PLACE_TYPES,
  PlaceType,
  PlaceTypeIcon,
  isPlaceType,
  liveStatusLabel,
  placeTypeMeta,
  priceLevelLabel,
  timeLabelSaoPaulo,
} from '../../shared/place-type';
import { ParkingLotCard } from '../../shared/parking-lot-card';
import { todayEventLabel } from '../../shared/events';

/** Ponto de referência padrão da busca e do mapa enquanto o usuário não compartilha a localização. */
const SANTOS_CENTER = { latitude: -23.9608, longitude: -46.3336 };

interface ReferencePoint {
  latitude: number;
  longitude: number;
}

@Component({
  selector: 'app-public-search',
  imports: [RouterLink, AmenityChips, ParkingLotCard, PlaceTypeIcon],
  templateUrl: './public-search.html',
  styleUrl: './public-search.css',
})
export class PublicSearch implements AfterViewInit, OnDestroy {
  private readonly publicParking = inject(PublicParkingService);
  private readonly metrics = inject(MetricsService);
  private readonly favorites = inject(FavoritesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  @ViewChild('mapEl', { static: true }) private mapEl!: ElementRef<HTMLDivElement>;

  readonly results = signal<PublicParkingLotResponse[]>([]);
  readonly loading = signal(true);
  readonly hasLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly selectedId = signal<string | null>(null);
  /** Bairros já vistos nos resultados (acumula, para o select não encolher ao filtrar). */
  readonly neighborhoods = signal<string[]>([]);

  /** Aba de tipo ativa; null = Todos. Sincronizada com ?tipo= na URL. */
  readonly typeTab = signal<PlaceType | null>(null);
  readonly placeTypes = PLACE_TYPES;

  /** Título/subtítulo da busca conforme a aba ativa. */
  readonly heading = computed(() => {
    switch (this.typeTab()) {
      case 'parking':
        return {
          title: 'Onde parar agora?',
          subtitle:
            'Estacionamentos com vagas e preços atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'beachKiosk':
        return {
          title: 'Quiosques de praia perto de você',
          subtitle:
            'Faixa de preço, movimento agora e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'bar':
        return {
          title: 'Bares perto de você',
          subtitle:
            'Faixa de preço, movimento agora e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'pizzeria':
        return {
          title: 'Pizzarias perto de você',
          subtitle:
            'Faixa de preço, movimento agora, cardápio e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'cafe':
        return {
          title: 'Cafés perto de você',
          subtitle:
            'Faixa de preço, movimento agora, cardápio e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'beautyStudio':
        return {
          title: 'Estúdios de beleza perto de você',
          subtitle:
            'Faixa de preço, movimento agora, serviços e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      default:
        return {
          title: 'O que você procura perto de você?',
          subtitle:
            'Estacionamentos, quiosques, bares, pizzarias, cafés e estúdios de beleza com vagas, preços e movimento atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
    }
  });

  /** Nome dos resultados conforme a aba ("3 locais", "1 quiosque"...). */
  readonly resultsNoun = computed(() => {
    const count = this.displayedResults().length;
    switch (this.typeTab()) {
      case 'parking':
        return count === 1 ? 'estacionamento' : 'estacionamentos';
      case 'beachKiosk':
        return count === 1 ? 'quiosque' : 'quiosques';
      case 'bar':
        return count === 1 ? 'bar' : 'bares';
      case 'pizzeria':
        return count === 1 ? 'pizzaria' : 'pizzarias';
      case 'cafe':
        return count === 1 ? 'café' : 'cafés';
      case 'beautyStudio':
        return count === 1 ? 'estúdio de beleza' : 'estúdios de beleza';
      default:
        return count === 1 ? 'local' : 'locais';
    }
  });

  /** Comodidades do filtro: as do tipo da aba; em Todos, a união. */
  readonly amenityOptions = computed(() => amenityOptionsFor(this.typeTab()));

  /** Rótulos da ordenação por preço conforme a aba. */
  readonly priceSortLabels = computed(() => {
    switch (this.typeTab()) {
      case 'parking':
        return { asc: 'Menor preço', desc: 'Maior preço' };
      case 'beachKiosk':
      case 'bar':
      case 'pizzeria':
      case 'cafe':
      case 'beautyStudio':
        return { asc: 'Menor faixa de preço ($)', desc: 'Maior faixa de preço ($$$)' };
      default:
        return { asc: 'Menor preço / faixa ($)', desc: 'Maior preço / faixa ($$$)' };
    }
  });

  readonly searchText = signal('');
  readonly neighborhood = signal('');
  readonly onlyAvailable = signal(false);
  readonly onlyOpenNow = signal(false);
  /** Só locais com evento acontecendo hoje (filtro da API; ?hoje=1 na URL). */
  readonly onlyHappeningToday = signal(false);
  /** Só locais com campanha de cupom ativa (filtro da API). */
  readonly onlyWithCoupon = signal(false);
  /** Só os favoritos do aparelho (filtro local, combinável com os demais). */
  readonly onlyFavorites = signal(false);
  readonly favoritesCount = this.favorites.count;

  /** Resultados exibidos: os da busca, recortados pelos favoritos se o filtro estiver ligado. */
  readonly displayedResults = computed(() => {
    const lots = this.results();
    if (!this.onlyFavorites()) return lots;
    const favoriteIds = new Set(this.favorites.ids());
    return lots.filter((lot) => favoriteIds.has(lot.id));
  });
  readonly radiusKm = signal<number | null>(null);
  /** Comodidades exigidas no filtro (lógica E). */
  readonly selectedAmenities = signal<AmenityCode[]>([]);
  /** '' = padrão da API (distância); distance/priceAsc/priceDesc/name/rating. */
  readonly sort = signal('');
  /** Média mínima das avaliações (null = qualquer nota). */
  readonly minRating = signal<number | null>(null);

  /** Quantos filtros estão ativos (badge do "Limpar filtros"). */
  readonly activeFiltersCount = computed(
    () =>
      (this.searchText().trim() ? 1 : 0) +
      (this.neighborhood() ? 1 : 0) +
      (this.radiusKm() !== null ? 1 : 0) +
      (this.sort() ? 1 : 0) +
      (this.minRating() !== null ? 1 : 0) +
      (this.onlyAvailable() ? 1 : 0) +
      (this.onlyOpenNow() ? 1 : 0) +
      (this.onlyHappeningToday() ? 1 : 0) +
      (this.onlyWithCoupon() ? 1 : 0) +
      (this.onlyFavorites() ? 1 : 0) +
      this.selectedAmenities().length,
  );

  readonly userLocation = signal<ReferencePoint | null>(null);
  readonly locating = signal(false);
  readonly locationError = signal<string | null>(null);

  readonly referenceLabel = computed(() =>
    this.userLocation() ? 'Distâncias a partir da sua localização.' : 'Distâncias a partir do centro do mapa — use sua localização para medir de onde você está.',
  );

  private map: L.Map | null = null;
  private markersLayer: L.LayerGroup | null = null;
  private userMarker: L.Marker | null = null;
  private readonly markerById = new Map<string, L.Marker>();
  private searchSubscription: Subscription | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Aba inicial vinda da URL (?tipo=bar), para link compartilhado e
    // voltar/avançar do navegador manterem a aba.
    const initialType = this.route.snapshot.queryParamMap.get('tipo');
    if (isPlaceType(initialType)) this.typeTab.set(initialType);
    // "Acontecendo hoje" também vem da URL (?hoje=1), para o link
    // compartilhado já abrir filtrado.
    if (this.route.snapshot.queryParamMap.get('hoje') === '1') {
      this.onlyHappeningToday.set(true);
    }
    this.route.queryParamMap.subscribe((params) => {
      const tipo = params.get('tipo');
      const next = isPlaceType(tipo) ? tipo : null;
      const happeningToday = params.get('hoje') === '1';
      let changed = false;
      if (next !== this.typeTab()) {
        this.applyTypeTab(next, false);
        changed = true;
      }
      if (happeningToday !== this.onlyHappeningToday()) {
        this.onlyHappeningToday.set(happeningToday);
        changed = true;
      }
      if (changed && this.map) this.load(true);
    });

    // Pinos sempre em sincronia com a lista exibida: filtrar por
    // favoritos ou desfavoritar um card atualiza o mapa na hora.
    effect(() => {
      this.displayedResults();
      // untracked: renderMarkers lê selectedId (destaque do pino) e isso
      // NÃO pode virar dependência — selecionar um pino recriaria os
      // marcadores e fecharia o popup recém-aberto.
      untracked(() => {
        if (this.map) this.renderMarkers();
      });
    });
  }

  ngAfterViewInit(): void {
    this.map = L.map(this.mapEl.nativeElement, { scrollWheelZoom: true }).setView(
      [SANTOS_CENTER.latitude, SANTOS_CENTER.longitude],
      13,
    );
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(this.map);
    this.markersLayer = L.layerGroup().addTo(this.map);
    // Aba vinda da URL (?tipo=cafe) pode estar fora da vista no celular.
    this.scrollActiveTabIntoView();
    this.load(true);
  }

  ngOnDestroy(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.searchSubscription?.unsubscribe();
    this.map?.remove();
    this.map = null;
  }

  // ----- filtros -----

  /** Troca a aba de tipo: sincroniza URL, poda filtros do tipo e busca. */
  selectTypeTab(type: PlaceType | null): void {
    if (type === this.typeTab()) return;
    this.applyTypeTab(type, true);
    this.scrollActiveTabIntoView();
    this.load(true);
  }

  /**
   * Com 7 abas, no celular a fileira rola na horizontal: garante a aba
   * ativa visível dentro da própria fileira (sem rolar a página).
   */
  private scrollActiveTabIntoView(): void {
    requestAnimationFrame(() => {
      const tab = document.getElementById(`type-tab-${this.typeTab() ?? 'todos'}`);
      const strip = tab?.parentElement;
      if (!tab || !strip) return;
      const left = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    });
  }

  private applyTypeTab(type: PlaceType | null, updateUrl: boolean): void {
    this.typeTab.set(type);
    // "Só com vagas" só faz sentido em estacionamento.
    if (type !== 'parking') this.onlyAvailable.set(false);
    // Comodidade que o novo tipo não oferece sai do filtro.
    const allowed = new Set(amenityOptionsFor(type).map((option) => option.code));
    this.selectedAmenities.update((selected) =>
      selected.filter((code) => allowed.has(code)),
    );
    if (updateUrl) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { tipo: type },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  /** Setas/Home/End navegam entre as abas (padrão tablist acessível). */
  onTabKeydown(event: KeyboardEvent): void {
    const tabs: (PlaceType | null)[] = [null, ...PLACE_TYPES.map((meta) => meta.type)];
    const current = tabs.indexOf(this.typeTab());
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    this.selectTypeTab(tabs[next]);
    document.getElementById(`type-tab-${tabs[next] ?? 'todos'}`)?.focus();
  }

  onSearchInput(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    // Digitar não recentraliza o mapa a cada tecla: só atualiza lista e pinos.
    this.debounceTimer = setTimeout(() => this.load(false), 350);
  }

  onNeighborhoodChange(event: Event): void {
    this.neighborhood.set((event.target as HTMLSelectElement).value);
    this.load(true);
  }

  onRadiusChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.radiusKm.set(value === '' ? null : Number(value));
    this.load(true);
  }

  onOnlyAvailableChange(event: Event): void {
    this.onlyAvailable.set((event.target as HTMLInputElement).checked);
    this.load(true);
  }

  onOnlyOpenNowChange(event: Event): void {
    this.onlyOpenNow.set((event.target as HTMLInputElement).checked);
    this.load(true);
  }

  onOnlyHappeningTodayChange(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.onlyHappeningToday.set(checked);
    // Sincroniza com a URL (?hoje=1) sem recarregar a página; a
    // assinatura de queryParamMap ignora a mudança já aplicada.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { hoje: checked ? '1' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    this.load(true);
  }

  onOnlyWithCouponChange(event: Event): void {
    this.onlyWithCoupon.set((event.target as HTMLInputElement).checked);
    this.load(true);
  }

  onOnlyFavoritesChange(event: Event): void {
    this.onlyFavorites.set((event.target as HTMLInputElement).checked);
    // Filtro local: não refaz a busca, só recorta lista e pinos.
    this.fitToResults();
  }

  onAmenityToggle(code: AmenityCode): void {
    this.selectedAmenities.update((selected) =>
      selected.includes(code)
        ? selected.filter((item) => item !== code)
        : [...selected, code],
    );
    this.load(true);
  }

  onMinRatingChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.minRating.set(value === '' ? null : Number(value));
    this.load(true);
  }

  onSortChange(event: Event): void {
    this.sort.set((event.target as HTMLSelectElement).value);
    // Ordenar não recentraliza o mapa: só a lista muda de ordem.
    this.load(false);
  }

  clearFilters(): void {
    this.searchText.set('');
    this.neighborhood.set('');
    this.onlyAvailable.set(false);
    this.onlyOpenNow.set(false);
    this.onlyHappeningToday.set(false);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { hoje: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    this.onlyWithCoupon.set(false);
    this.onlyFavorites.set(false);
    this.radiusKm.set(null);
    this.selectedAmenities.set([]);
    this.sort.set('');
    this.minRating.set(null);
    this.load(true);
  }

  retry(): void {
    this.load(true);
  }

  useMyLocation(): void {
    if (!navigator.geolocation) {
      this.locationError.set('Seu navegador não oferece localização. A busca continua a partir do centro do mapa.');
      return;
    }
    this.locating.set(true);
    this.locationError.set(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        this.locating.set(false);
        this.userLocation.set({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        this.renderUserMarker();
        this.load(true);
      },
      (geoError) => {
        this.locating.set(false);
        this.locationError.set(
          geoError.code === geoError.PERMISSION_DENIED
            ? 'Você não autorizou a localização. Sem problema: a busca continua a partir do centro do mapa.'
            : 'Não consegui obter sua localização agora. A busca continua a partir do centro do mapa.',
        );
      },
      { timeout: 10000, maximumAge: 60000 },
    );
  }

  // ----- seleção lista <-> mapa -----

  private selectFromMarker(lot: PublicParkingLotResponse): void {
    this.selectedId.set(lot.id);
    this.updatePinSelection();
    document
      .getElementById(`lot-card-${lot.id}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ----- dados -----

  private load(fitBoundsAfter: boolean): void {
    const reference = this.userLocation() ?? SANTOS_CENTER;
    this.loading.set(true);
    this.error.set(null);
    this.searchSubscription?.unsubscribe();
    this.searchSubscription = this.publicParking
      .search({
        type: this.typeTab() ?? undefined,
        search: this.searchText(),
        neighborhood: this.neighborhood(),
        latitude: reference.latitude,
        longitude: reference.longitude,
        radiusKm: this.radiusKm() ?? undefined,
        onlyAvailable: this.onlyAvailable(),
        onlyOpenNow: this.onlyOpenNow(),
        onlyHappeningToday: this.onlyHappeningToday(),
        onlyWithCoupon: this.onlyWithCoupon(),
        amenities: this.selectedAmenities(),
        sort: this.sort() || undefined,
        minRating: this.minRating() ?? undefined,
      })
      .subscribe({
        next: (lots) => {
          this.results.set(lots);
          // Métrica: impressões do que está exibido (com o filtro de
          // favoritos ligado, só os favoritos contam; lote com debounce
          // e deduplicação por sessão, nunca bloqueia a busca).
          this.metrics.recordImpressions(
            this.displayedResults().map((lot) => lot.id),
          );
          this.loading.set(false);
          this.hasLoaded.set(true);
          this.accumulateNeighborhoods(lots);
          if (
            this.selectedId() &&
            !this.displayedResults().some((lot) => lot.id === this.selectedId())
          ) {
            this.selectedId.set(null);
          }
          // Pinos: o effect sobre displayedResults redesenha o mapa.
          if (fitBoundsAfter) this.fitToResults();
        },
        error: (err: unknown) => {
          this.loading.set(false);
          this.hasLoaded.set(true);
          this.error.set(
            apiErrorMessage(err, 'Não foi possível buscar locais agora. Tente de novo.'),
          );
        },
      });
  }

  private accumulateNeighborhoods(lots: PublicParkingLotResponse[]): void {
    const known = new Set(this.neighborhoods());
    for (const lot of lots) {
      if (lot.neighborhood?.trim()) known.add(lot.neighborhood.trim());
    }
    this.neighborhoods.set([...known].sort((a, b) => a.localeCompare(b, 'pt-BR')));
  }

  // ----- mapa -----

  private renderMarkers(): void {
    if (!this.map || !this.markersLayer) return;
    this.markersLayer.clearLayers();
    this.markerById.clear();

    for (const lot of this.displayedResults()) {
      const marker = L.marker([lot.latitude, lot.longitude], {
        icon: this.pinIcon(lot),
        title: lot.name,
        keyboard: true,
      });
      marker.bindPopup(this.buildPopup(lot));
      marker.on('click', () => this.selectFromMarker(lot));
      marker.addTo(this.markersLayer);
      this.markerById.set(lot.id, marker);
    }
    this.renderUserMarker();
  }

  private pinIcon(lot: PublicParkingLotResponse): L.DivIcon {
    const meta = placeTypeMeta(lot.type);
    const full =
      lot.type === 'parking' && lot.availability?.availableSpots === 0;
    const selected = lot.id === this.selectedId();
    // HTML estático (só classes nossas e a letra do tipo) — nenhum dado
    // do usuário entra aqui.
    return L.divIcon({
      className: 'parking-pin-wrap',
      html: `<span class="parking-pin ${meta.pinClass}${full ? ' is-full' : ''}${selected ? ' is-selected' : ''}"><span>${meta.pinLetter}</span></span>`,
      iconSize: [36, 44],
      iconAnchor: [18, 42],
      popupAnchor: [0, -40],
    });
  }

  /** Atualiza o destaque dos pinos sem recriar marcadores (não fecha o popup aberto). */
  private updatePinSelection(): void {
    for (const lot of this.displayedResults()) {
      const pin = this.markerById
        .get(lot.id)
        ?.getElement()
        ?.querySelector('.parking-pin');
      pin?.classList.toggle('is-selected', lot.id === this.selectedId());
    }
  }

  /** Popup montado com textContent: nome/endereço do cadastro nunca viram HTML. */
  private buildPopup(lot: PublicParkingLotResponse): HTMLElement {
    const container = document.createElement('div');
    container.className = 'parking-popup';

    const title = document.createElement('strong');
    title.textContent = lot.name;
    container.appendChild(title);

    const address = document.createElement('p');
    address.textContent = lot.neighborhood ? `${lot.address} · ${lot.neighborhood}` : lot.address;
    container.appendChild(address);

    const typeLine = document.createElement('p');
    typeLine.className = 'popup-type';
    typeLine.textContent = placeTypeMeta(lot.type).label;
    container.insertBefore(typeLine, address);

    const meta = document.createElement('p');
    const rating =
      lot.averageRating !== null && lot.reviewCount > 0
        ? ` · ★ ${lot.averageRating.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} (${lot.reviewCount})`
        : '';
    if (lot.type === 'parking') {
      const spots = !lot.availability
        ? 'Vagas não informadas'
        : lot.availability.availableSpots === 0
          ? 'Sem vagas livres agora'
          : `${lot.availability.availableSpots} de ${lot.availability.totalSpots} vagas livres`;
      const price = lot.priceTable
        ? ` · 1ª hora ${this.formatMoney(lot.priceTable.firstHour)}`
        : '';
      meta.textContent = `${spots}${price}${rating}`;
    } else {
      const level = priceLevelLabel(lot.priceLevel);
      const price = level ? `Faixa de preço ${level}` : 'Preço não informado';
      const live = liveStatusLabel(lot.liveStatus as LiveStatus);
      const liveTime = timeLabelSaoPaulo(lot.liveStatusUpdatedAt);
      const liveText = live
        ? ` · ${live}${liveTime ? ` (atualizado às ${liveTime})` : ''}`
        : '';
      meta.textContent = `${price}${liveText}${rating}`;
    }
    container.appendChild(meta);

    if (lot.hasCoupon) {
      const coupon = document.createElement('p');
      coupon.className = 'popup-coupon';
      coupon.textContent = 'Tem cupom neste local';
      container.appendChild(coupon);
    }

    // Evento de hoje numa linha só, no mesmo tom do selo do card —
    // sem poluir o popup (verde quando está acontecendo agora).
    if (lot.todayEvent) {
      const event = document.createElement('p');
      event.className = lot.todayEvent.isOngoing ? 'popup-event is-ongoing' : 'popup-event';
      event.textContent = todayEventLabel(lot.todayEvent);
      container.appendChild(event);
    }

    if (lot.openingStatusLabel) {
      const status = document.createElement('p');
      status.className = lot.isOpenNow ? 'popup-open' : 'popup-closed';
      status.textContent = lot.openingStatusLabel;
      container.appendChild(status);
    }

    const actions = document.createElement('div');
    actions.className = 'popup-actions';

    const link = document.createElement('a');
    link.className = 'popup-link';
    link.href = `/local/${lot.id}`;
    link.textContent = 'Ver detalhes';
    actions.appendChild(link);

    // Coração de favoritar no popup (mesmo comportamento do card:
    // favoritar registra favoriteClick; desfavoritar, não).
    const favoriteButton = document.createElement('button');
    favoriteButton.type = 'button';
    favoriteButton.className = 'popup-favorite';
    const paintFavorite = () => {
      const isFavorite = this.favorites.isFavorite(lot.id);
      favoriteButton.classList.toggle('is-favorite', isFavorite);
      favoriteButton.setAttribute('aria-pressed', String(isFavorite));
      favoriteButton.setAttribute(
        'aria-label',
        isFavorite
          ? `Remover ${lot.name} dos favoritos`
          : `Adicionar ${lot.name} aos favoritos`,
      );
      favoriteButton.title = isFavorite
        ? 'Remover dos favoritos'
        : 'Adicionar aos favoritos';
    };
    favoriteButton.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.7C6.4 16.9 3 13.6 3 9.9 3 7.2 5 5 7.6 5c1.7 0 3.4.9 4.4 2.4C13 5.9 14.7 5 16.4 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7-9 10.8z" /></svg>';
    paintFavorite();
    favoriteButton.addEventListener('click', () => {
      const nowFavorite = this.favorites.toggle(lot.id);
      if (nowFavorite) this.metrics.recordClick(lot.id, 'favoriteClick');
      paintFavorite();
    });
    actions.appendChild(favoriteButton);
    container.appendChild(actions);

    return container;
  }

  private renderUserMarker(): void {
    const location = this.userLocation();
    if (!this.map || !location) return;
    if (this.userMarker) this.userMarker.remove();
    this.userMarker = L.marker([location.latitude, location.longitude], {
      icon: L.divIcon({
        className: 'parking-pin-wrap',
        html: '<span class="user-location-dot"></span>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      }),
      title: 'Você está aqui',
      interactive: false,
    }).addTo(this.map);
  }

  private fitToResults(): void {
    if (!this.map) return;
    const points: L.LatLngExpression[] = this.displayedResults().map((lot) => [lot.latitude, lot.longitude]);
    const location = this.userLocation();
    if (location) points.push([location.latitude, location.longitude]);
    if (points.length === 0) return;
    if (points.length === 1) {
      this.map.setView(points[0], 15);
      return;
    }
    this.map.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 15 });
  }

  private formatMoney(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
