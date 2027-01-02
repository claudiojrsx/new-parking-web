import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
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
import { HeatmapPoint, LiveSummaryResponse, PublicParkingService } from '../../core/public-parking.service';
import { AccountInviteService } from '../../core/account-invite.service';
import { MetricsService } from '../../core/metrics.service';
import { FavoritesService } from '../../core/favorites.service';
import { ReachableRange, TrafficService } from '../../core/traffic.service';
import { CivilAlert, CivilAlertsService } from '../../core/civil-alerts.service';
import { PublicCityResponse, PublicParkingLotResponse } from '../../shared/models';
import { AmenityChips, AmenityCode, amenityOptionsFor } from '../../shared/amenities';
import {
  BEAUTY_TYPES,
  FOOD_AND_DRINK_TYPES,
  LiveStatus,
  PLACE_TYPES,
  PlaceType,
  PlaceTypeIcon,
  isBeautyType,
  isFoodAndDrinkType,
  isPlaceType,
  liveStatusLabel,
  menuLabel,
  placeTypeMeta,
  priceLevelLabel,
  timeLabelSaoPaulo,
} from '../../shared/place-type';
import { ParkingLotCard } from '../../shared/parking-lot-card';
import { ParkingPhoto } from '../../shared/parking-photo';
import { FavoriteButton } from '../../shared/favorite-button';
import { LiveStatusChip } from '../../shared/place-type';
import { TodayEventBadge, todayEventLabel } from '../../shared/events';
import { CouponBadge } from '../../shared/coupons';
import { chipPrices, spotsState } from '../../shared/parking-info';
import { WeatherIconGroup, weatherCondition } from '../../shared/weather';

/** Ponto de referência padrão da busca e do mapa enquanto o usuário não compartilha a localização. */
const SANTOS_CENTER = { latitude: -23.9608, longitude: -46.3336 };

interface HeroWeather {
  temperature: number;
  apparent: number | null;
  max: number | null;
  min: number | null;
  windKmh: number | null;
  label: string;
  icon: WeatherIconGroup;
  city: string | null;
}

interface ReferencePoint {
  latitude: number;
  longitude: number;
}

/** Grupo de pinos próximos no zoom afastado (bolinha com contagem). */
/** Última busca salva neste aparelho (offline honesto, rotulado). */
interface LastSearchCache {
  at: number;
  label: string;
  lots: PublicParkingLotResponse[];
}

interface PinCluster {
  key: string;
  lots: PublicParkingLotResponse[];
  latitude: number;
  longitude: number;
}

/**
 * Abas da busca: Todos · Estacionamentos · Quiosques ·
 * Comer e beber (bar/pizzaria/café/sorveteria/padaria/churrascaria,
 * com chips de
 * subfiltro) · Beleza (estúdio de beleza/perfumaria, idem).
 */
type SearchTab = 'todos' | 'parking' | 'beachKiosk' | 'food' | 'beauty';

const SEARCH_TABS: SearchTab[] = [
  'todos',
  'parking',
  'beachKiosk',
  'food',
  'beauty',
];

/** Id do botão da aba (foco por setas e trazer a ativa para a vista). */
function tabElementId(tab: SearchTab): string {
  if (tab === 'food') return 'type-tab-comer-e-beber';
  if (tab === 'beauty') return 'type-tab-beleza';
  return `type-tab-${tab}`;
}

/**
 * Estado das abas a partir de ?tipo= na URL:
 * - sem parâmetro (ou inválido) = Todos;
 * - comer-e-beber = grupo inteiro (chip Todos);
 * - bar|pizzeria|cafe|iceCreamShop|bakery|steakhouse = grupo + chip do tipo
 *   (link antigo ?tipo=bar cai nesse estado);
 * - beleza = grupo Beleza inteiro (chip Todos);
 * - beautyStudio|perfumery = Beleza + chip do tipo
 *   (?tipo=beautyStudio antigo continua caindo nesse estado);
 * - parking|beachKiosk = a aba do tipo.
 */
function parseTipoParam(value: string | null): {
  tab: SearchTab;
  subType: PlaceType | null;
} {
  if (value === 'comer-e-beber') return { tab: 'food', subType: null };
  if (isPlaceType(value) && isFoodAndDrinkType(value)) {
    return { tab: 'food', subType: value };
  }
  if (value === 'beleza') return { tab: 'beauty', subType: null };
  if (isPlaceType(value) && isBeautyType(value)) {
    return { tab: 'beauty', subType: value };
  }
  if (value === 'parking' || value === 'beachKiosk') {
    return { tab: value, subType: null };
  }
  return { tab: 'todos', subType: null };
}

/** Valor de ?tipo= para o estado atual (null = sem parâmetro, Todos). */
function tipoParamFor(tab: SearchTab, subType: PlaceType | null): string | null {
  switch (tab) {
    case 'food':
      return subType ?? 'comer-e-beber';
    case 'beauty':
      return subType ?? 'beleza';
    case 'todos':
      return null;
    default:
      return tab;
  }
}

/** iPhone/iPad (inclui iPadOS disfarçado de Mac com toque). */
function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Navegador interno de app (WhatsApp/Instagram/Facebook): geolocalização costuma vir bloqueada. */
function isInAppBrowser(): boolean {
  return typeof navigator !== 'undefined'
    && /WhatsApp|Instagram|FBAN|FBAV/i.test(navigator.userAgent);
}

/** Instrução honesta quando a localização é negada, no idioma do aparelho da pessoa. */
function locationDeniedMessage(): string {
  if (isInAppBrowser()) {
    return 'O navegador dentro do app bloqueou a localização. Abra a Maré no Safari ou no Chrome e toque em "Usar minha localização" — a busca continua a partir do centro do mapa.';
  }
  if (isIOSDevice()) {
    return 'A localização está bloqueada para a Maré neste iPhone. Toque em "aA" na barra do Safari > Ajustes do Site > Localização > Permitir (e confira Ajustes > Privacidade e Segurança > Serviços de Localização > Sites do Safari). Depois toque em "Usar minha localização" de novo — a busca continua a partir do centro do mapa.';
  }
  return 'Você não autorizou a localização. Sem problema: a busca continua a partir do centro do mapa.';
}

@Component({
  selector: 'app-public-search',
  imports: [RouterLink, AmenityChips, ParkingLotCard, PlaceTypeIcon, ParkingPhoto, FavoriteButton, LiveStatusChip, CouponBadge, TodayEventBadge],
  templateUrl: './public-search.html',
  styleUrl: './public-search.css',
})
export class PublicSearch implements AfterViewInit, OnDestroy {
  private readonly publicParking = inject(PublicParkingService);
  private readonly metrics = inject(MetricsService);
  private readonly invite = inject(AccountInviteService);
  private readonly favorites = inject(FavoritesService);
  private readonly traffic = inject(TrafficService);
  private readonly civilAlertsService = inject(CivilAlertsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  @ViewChild('mapEl', { static: true }) private mapEl!: ElementRef<HTMLDivElement>;
  @ViewChild('mapWrap', { static: true }) private mapWrapEl!: ElementRef<HTMLDivElement>;
  /** Lugar original do mapa enquanto expandido (ele vai pro body). */
  private mapPlaceholder: Comment | null = null;
  private destroyed = false;
  /**
   * Sentinela no fim da grade: quando entra na vista (com folga), o
   * próximo lote de cards é revelado. O setter acompanha o elemento
   * nascendo/sumindo com os resultados.
   */
  @ViewChild('resultsSentinel')
  set resultsSentinel(ref: ElementRef<HTMLElement> | undefined) {
    this.sentinelEl = ref?.nativeElement ?? null;
    this.observeSentinel();
  }
  private sentinelEl: HTMLElement | null = null;
  /** Âncora mapa+resultados: destino da rolagem suave pós-busca. */
  @ViewChild('resultsAnchor') private resultsAnchor?: ElementRef<HTMLElement>;
  @ViewChild('liveItems') private liveItemsEl?: ElementRef<HTMLElement>;
  @ViewChild('searchInput') private searchInputEl?: ElementRef<HTMLInputElement>;
  @ViewChild('civilDialog') private civilDialogEl?: ElementRef<HTMLElement>;
  /**
   * Portal do modal de alertas: ao abrir, o backdrop sai do fluxo da
   * home (cards/rolagem) e vai para o topo da árvore, direto no body
   * — centralizado na viewport, independente de ancestral com
   * transform/animação. Ao fechar, o @if remove o nó de onde estiver.
   */
  @ViewChild('civilBackdrop')
  set civilBackdrop(ref: ElementRef<HTMLElement> | undefined) {
    if (ref && this.civilAlertsOpen()) {
      document.body.appendChild(ref.nativeElement);
      document.body.style.overflow = 'hidden';
    }
  }
  /** Ao abrir o modal de alertas, o foco vai para o fechar. */
  @ViewChild('civilClose')
  set civilClose(ref: ElementRef<HTMLButtonElement> | undefined) {
    if (ref && this.civilAlertsOpen()) {
      queueMicrotask(() => ref.nativeElement.focus({ preventScroll: true }));
    }
  }
  private civilTriggerEl: HTMLElement | null = null;

  readonly results = signal<PublicParkingLotResponse[]>([]);
  readonly loading = signal(true);
  readonly hasLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly selectedId = signal<string | null>(null);
  /**
   * Pinos sob demanda (performance, pedido do Claudio): o mapa começa
   * limpo e os pinos só aparecem depois que a pessoa pesquisa, aplica
   * filtro/aba ou usa a localização.
   * Link compartilhado já filtrado (?tipo=/?hoje=1) nasce com pinos.
   */
  readonly pinsVisible = signal(false);
  /**
   * Resultados só depois de pesquisar (pedido do Claudio): estado
   * inicial sem lista nem pinos — hero, busca, abas, mapa limpo e
   * convite. Vira true ao pesquisar texto, trocar aba/chip, aplicar
   * filtro, usar localização ou abrir link já filtrado.
   */
  readonly searched = signal(false);
  /**
   * Vista atual do mapa (limites + centro), atualizada ao terminar
   * cada movimento (arrastar/zoom/voo programático, com debounce).
   * Os pinos acompanham o recorte automaticamente — sem botão
   * "Buscar nesta área" (pedido do Claudio, 31/12/2026).
   */
  private readonly viewport = signal<{ bounds: L.LatLngBounds; center: L.LatLng; zoom: number } | null>(null);
  /** Filtros recolhíveis no celular/tablet (no desktop a coluna é sempre visível). */
  readonly filtersOpen = signal(false);
  /** Bairros já vistos nos resultados (acumula, para o select não encolher ao filtrar). */
  readonly neighborhoods = signal<string[]>([]);

  /**
   * Aba ativa + subfiltro do grupo (null = chip Todos), um sinal por
   * grupo. Sincronizados com ?tipo= na URL (ver parseTipoParam).
   */
  readonly tab = signal<SearchTab>('todos');
  readonly foodType = signal<PlaceType | null>(null);
  readonly beautyType = signal<PlaceType | null>(null);
  readonly placeTypes = PLACE_TYPES;
  /** Chips de subfiltro do grupo Comer e beber, na ordem da tela. */
  readonly foodTypes = FOOD_AND_DRINK_TYPES.map((type) => placeTypeMeta(type));
  /** Chips de subfiltro do grupo Beleza (rótulo próprio do estúdio). */
  readonly beautyTypes = BEAUTY_TYPES.map((type) => ({
    type,
    chipLabel:
      type === 'beautyStudio' ? 'Estúdios e barbearias' : placeTypeMeta(type).plural,
  }));

  /**
   * Tipos que a aba/subfiltro atual pede à API: null = todos (sem
   * parâmetro); grupo sem subfiltro = os tipos do grupo, por vírgula
   * (Comer e beber: bar,pizzeria,...; Beleza: beautyStudio,perfumery).
   */
  private readonly activeTypes = computed<PlaceType[] | null>(() => {
    const tab = this.tab();
    switch (tab) {
      case 'todos':
        return null;
      case 'food':
        return this.foodType() ? [this.foodType()!] : [...FOOD_AND_DRINK_TYPES];
      case 'beauty':
        return this.beautyType() ? [this.beautyType()!] : [...BEAUTY_TYPES];
      case 'parking':
      case 'beachKiosk':
        return [tab];
    }
  });

  /** Subfiltro ativo do grupo da aba (null = chip Todos/sem grupo). */
  private readonly subType = computed<PlaceType | null>(() =>
    this.tab() === 'food'
      ? this.foodType()
      : this.tab() === 'beauty'
        ? this.beautyType()
        : null,
  );

  /** Valor do parâmetro `type` da API (lista por vírgula no grupo). */
  private readonly apiTypeParam = computed(() =>
    this.activeTypes()?.join(','),
  );

  /** Título/subtítulo da busca conforme a aba/subfiltro ativo. */
  readonly heading = computed(() => {
    const tab = this.tab();
    if (tab === 'food' && !this.foodType()) {
      return {
        title: 'Comer e beber perto de você',
        subtitle:
          'Bares, pizzarias, cafés, sorveterias, padarias e churrascarias com faixa de preço, movimento agora e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
      };
    }
    if (tab === 'beauty' && !this.beautyType()) {
      return {
        title: 'Beleza perto de você',
        subtitle:
          'Estúdios de beleza, barbearias e perfumarias com faixa de preço, movimento agora, serviços, produtos e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
      };
    }
    switch (this.subType() ?? tab) {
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
      case 'iceCreamShop':
        return {
          title: 'Sorveterias perto de você',
          subtitle:
            'Faixa de preço, movimento agora, cardápio e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'bakery':
        return {
          title: 'Padarias perto de você',
          subtitle:
            'Faixa de preço, movimento agora, café da manhã, encomendas e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'steakhouse':
        return {
          title: 'Churrascarias perto de você',
          subtitle:
            'Faixa de preço, movimento agora, rodízio, cardápio e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'beautyStudio':
        return {
          title: 'Estúdios de beleza perto de você',
          subtitle:
            'Faixa de preço, movimento agora, serviços e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      case 'perfumery':
        return {
          title: 'Perfumarias perto de você',
          subtitle:
            'Faixa de preço, movimento agora, produtos com preço e estoque e horário atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
      default:
        return {
          title: 'O que você procura perto de você?',
          subtitle:
            'Estacionamentos, quiosques, bares, pizzarias, cafés, sorveterias, padarias, churrascarias, estúdios de beleza e perfumarias com vagas, preços e movimento atualizados pelo dono, direto no mapa — sem precisar de conta.',
        };
    }
  });

  /** Nome dos resultados conforme a aba ("3 locais", "1 quiosque"...). */
  readonly resultsNoun = computed(() => {
    const count = this.displayedResults().length;
    const tab = this.tab();
    switch (this.subType() ?? tab) {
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
      case 'iceCreamShop':
        return count === 1 ? 'sorveteria' : 'sorveterias';
      case 'bakery':
        return count === 1 ? 'padaria' : 'padarias';
      case 'steakhouse':
        return count === 1 ? 'churrascaria' : 'churrascarias';
      case 'beautyStudio':
        return count === 1 ? 'estúdio de beleza' : 'estúdios de beleza';
      case 'perfumery':
        return count === 1 ? 'perfumaria' : 'perfumarias';
      default:
        return count === 1 ? 'local' : 'locais';
    }
  });

  /**
   * Comodidades do filtro: as do tipo/subfiltro ativo; no grupo sem
   * subfiltro, a união dos tipos do grupo; em Todos, a união de todas.
   */
  readonly amenityOptions = computed(() =>
    amenityOptionsFor(this.activeTypes()),
  );

  /** Rótulos da ordenação por preço conforme a aba. */
  readonly priceSortLabels = computed(() => {
    switch (this.tab()) {
      case 'parking':
        return { asc: 'Menor preço', desc: 'Maior preço' };
      case 'todos':
        return { asc: 'Menor preço / faixa ($)', desc: 'Maior preço / faixa ($$$)' };
      default:
        return { asc: 'Menor faixa de preço ($)', desc: 'Maior faixa de preço ($$$)' };
    }
  });

  readonly searchText = signal('');
  readonly neighborhood = signal('');
  /** Cidades com locais aprovados (seletor principal do hero). */
  readonly cities = signal<PublicCityResponse[]>([]);
  /** Slug da cidade escolhida (?cidade=); null = perto de mim/todas. */
  readonly selectedCitySlug = signal<string | null>(null);
  readonly selectedCity = computed(
    () => this.cities().find((city) => city.slug === this.selectedCitySlug()) ?? null,
  );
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
  /** Teto de pinos renderizados: os mais relevantes da lista exibida. */
  static readonly MAX_PINS = 60;

  /** Locais da busca dentro da vista atual do mapa (null = vista ainda desconhecida). */
  readonly inViewportResults = computed(() => {
    const view = this.viewport();
    if (!view) return null;
    return this.displayedResults().filter((lot) =>
      view.bounds.contains([lot.latitude, lot.longitude]),
    );
  });

  /**
   * Locais que viram pino: só após ação da pessoa, dentro do recorte
   * atual do mapa, teto de 60 priorizando os mais próximos do centro
   * da vista. Arrastar o mapa troca o recorte sozinho. A lista/cards
   * NÃO recorta: segue ordenada pela distância da pessoa.
   */
  readonly pinnedResults = computed(() => {
    if (!this.pinsVisible()) return [];
    const view = this.viewport();
    const inView = this.inViewportResults();
    if (!view || !inView) {
      return this.displayedResults().slice(0, PublicSearch.MAX_PINS);
    }
    const center = view.center;
    const cosLat = Math.cos((center.lat * Math.PI) / 180);
    const dist2 = (lot: PublicParkingLotResponse) => {
      const dLat = lot.latitude - center.lat;
      const dLng = (lot.longitude - center.lng) * cosLat;
      return dLat * dLat + dLng * dLng;
    };
    const pinned = [...inView].sort((a, b) => dist2(a) - dist2(b)).slice(0, PublicSearch.MAX_PINS);
    // O pino selecionado nunca some do recorte enquanto estiver na
    // vista, mesmo fora dos 60 mais próximos do centro.
    const selected = inView.find((lot) => lot.id === untracked(() => this.selectedId()));
    if (selected && !pinned.some((lot) => lot.id === selected.id)) {
      pinned[pinned.length - 1] = selected;
    }
    return pinned;
  });

  /**
   * Agrupamento de pinos (cluster) no zoom afastado: pinos a menos de
   * ~54px um do outro viram uma bolinha com a contagem, nas cores da
   * casa; aproximar (zoom 15+) ou tocar na bolinha abre o grupo.
   * Agrupa SÓ os pinos já recortados (teto de 60 intacto) e nunca o
   * local selecionado — card/popup do destaque não somem num grupo.
   * A lista/cards não muda nada.
   */
  static readonly CLUSTER_MAX_ZOOM = 14;
  static readonly CLUSTER_RADIUS_PX = 54;
  readonly pinGroups = computed(() => {
    const lots = this.pinnedResults();
    const zoom = this.viewport()?.zoom ?? 13;
    if (!this.map || zoom > PublicSearch.CLUSTER_MAX_ZOOM || lots.length < 2) {
      return { singles: lots, clusters: [] as PinCluster[] };
    }
    const selectedId = this.selectedId();
    const seeds: { x: number; y: number; lots: PublicParkingLotResponse[] }[] = [];
    const singles: PublicParkingLotResponse[] = [];
    for (const lot of lots) {
      if (lot.id === selectedId) { singles.push(lot); continue; }
      const point = this.map.project([lot.latitude, lot.longitude], zoom);
      const seed = seeds.find(
        (item) => Math.hypot(item.x - point.x, item.y - point.y) <= PublicSearch.CLUSTER_RADIUS_PX,
      );
      if (seed) seed.lots.push(lot);
      else seeds.push({ x: point.x, y: point.y, lots: [lot] });
    }
    const clusters: PinCluster[] = [];
    for (const seed of seeds) {
      if (seed.lots.length === 1) { singles.push(seed.lots[0]); continue; }
      clusters.push({
        key: seed.lots.map((lot) => lot.id).sort().join('|'),
        lots: seed.lots,
        latitude: seed.lots.reduce((sum, lot) => sum + lot.latitude, 0) / seed.lots.length,
        longitude: seed.lots.reduce((sum, lot) => sum + lot.longitude, 0) / seed.lots.length,
      });
    }
    return { singles, clusters };
  });

  /** Aviso honesto sob o mapa: quantos pinos, de quantos, e como ver os demais. */
  readonly pinsNotice = computed<string | null>(() => {
    if (!this.pinsVisible() || this.displayedResults().length === 0) return null;
    if (!this.searched()) {
      // Vitrine inicial: pinos próximos já no mapa, sem busca pedida.
      const pinned = this.pinnedResults().length;
      const clusters = this.pinGroups().clusters.length;
      const clusterNote = clusters > 0 ? ' Pinos próximos estão agrupados — toque numa bolinha para aproximar.' : '';
      return `Mostrando ${pinned} ${pinned === 1 ? 'local' : 'locais'} perto de você no mapa — toque num pino ou pesquise para ver todos.${clusterNote}`;
    }
    const total = this.displayedResults().length;
    const pinned = this.pinnedResults().length;
    const inView = this.inViewportResults()?.length ?? total;
    if (inView === 0) {
      return `Nenhum local da busca nesta área do mapa (${total} no total) — arraste o mapa ou refine a busca.`;
    }
    if (inView > pinned) {
      return `Mostrando os ${pinned} pinos mais próximos do centro do mapa, de ${inView} nesta área (${total} na busca) — aproxime o mapa para ver os demais.`;
    }
    const clusters = this.pinGroups().clusters.length;
    const clusterNote = clusters > 0
      ? ` Pinos próximos estão agrupados em ${clusters} ${clusters === 1 ? 'bolinha' : 'bolinhas'} — toque numa para aproximar.`
      : '';
    if (total > pinned) {
      return `Mostrando ${pinned} ${pinned === 1 ? 'pino' : 'pinos'} nesta área, de ${total} locais da busca — arraste o mapa para ver os demais. A lista abaixo segue por distância de você.${clusterNote}`;
    }
    return clusterNote ? clusterNote.trim() : null;
  });

  /**
   * Listagem gradativa (pedido do Claudio): os dados já vêm todos da
   * busca, mas os cards são renderizados em lotes conforme a pessoa
   * rola — centenas de cards de uma vez travam a página. Nova
   * busca/filtro/ordenação volta ao primeiro lote.
   */
  static readonly CARD_BATCH = 24;
  readonly visibleCount = signal(PublicSearch.CARD_BATCH);
  /** Mini indicador enquanto o próximo lote entra. */
  readonly loadingMore = signal(false);
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private sentinelObserver: IntersectionObserver | null = null;

  /** Cards renderizados agora (primeiros lotes dos resultados exibidos). */
  readonly visibleResults = computed(() =>
    this.displayedResults().slice(0, this.visibleCount()),
  );
  readonly hasMoreResults = computed(
    () => this.visibleCount() < this.displayedResults().length,
  );

  /** Local em destaque no card sobreposto do mapa (mobile). */
  readonly selectedLot = computed(
    () => this.displayedResults().find((lot) => lot.id === this.selectedId()) ?? null,
  );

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
      (this.selectedCitySlug() ? 1 : 0) +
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
  /**
   * Roda do dharma central (pedido do Claudio): aparece enquanto
   * filtra/busca (incl. o voo do mapa) e enquanto a localização/clima
   * carregam ao abrir. Anti-piscada: só surge se a espera passar de
   * ~180ms e, uma vez visível, fica pelo menos ~500ms.
   */
  readonly dharmaVisible = signal(false);
  readonly dharmaLabel = signal('Buscando lugares…');
  private readonly dharmaSources = new Map<string, string>();
  private dharmaShowTimer: ReturnType<typeof setTimeout> | null = null;
  private dharmaHideTimer: ReturnType<typeof setTimeout> | null = null;
  private dharmaShownAt = 0;

  private beginDharma(key: string, label: string): void {
    this.dharmaSources.set(key, label);
    this.refreshDharmaLabel();
    if (this.dharmaHideTimer) { clearTimeout(this.dharmaHideTimer); this.dharmaHideTimer = null; }
    if (this.dharmaVisible() || this.dharmaShowTimer) return;
    this.dharmaShowTimer = setTimeout(() => {
      this.dharmaShowTimer = null;
      if (this.dharmaSources.size === 0) return;
      this.dharmaShownAt = Date.now();
      this.dharmaVisible.set(true);
    }, 180);
  }

  private endDharma(key: string): void {
    this.dharmaSources.delete(key);
    this.refreshDharmaLabel();
    if (this.dharmaSources.size > 0) return;
    if (this.dharmaShowTimer) { clearTimeout(this.dharmaShowTimer); this.dharmaShowTimer = null; }
    if (!this.dharmaVisible()) return;
    const remaining = 500 - (Date.now() - this.dharmaShownAt);
    if (remaining <= 0) { this.dharmaVisible.set(false); return; }
    if (this.dharmaHideTimer) clearTimeout(this.dharmaHideTimer);
    this.dharmaHideTimer = setTimeout(() => {
      this.dharmaHideTimer = null;
      if (this.dharmaSources.size === 0) this.dharmaVisible.set(false);
    }, remaining);
  }

  private refreshDharmaLabel(): void {
    // Busca manda no texto; depois localização; por último o clima.
    const label = this.dharmaSources.get('search')
      ?? this.dharmaSources.get('locate')
      ?? [...this.dharmaSources.values()][0];
    if (label) this.dharmaLabel.set(label);
  }
  readonly locationError = signal<string | null>(null);
  /**
   * Trânsito TomTom (via API): o botão só aparece se o backend disser
   * que está ligado (config enabled); sem chave, some gracioso.
   * trafficOn nasce da preferência salva no aparelho.
   */
  readonly trafficAvailable = signal(false);
  readonly trafficOn = signal(false);
  /**
   * Raio de alcance: painel 5/10/15 min. Carro = polígonos TomTom via
   * API; a pé = círculos de estimativa (~5 km/h em linha reta, sem
   * chamar endpoint — a TomTom não oferece a pé neste contrato).
   */
  readonly reachOpen = signal(false);
  readonly reachMode = signal<'car' | 'walk'>('car');
  readonly reachMinutes = signal<number[]>([5, 10, 15]);
  readonly reachLoading = signal(false);
  readonly reachError = signal<string | null>(null);
  readonly reachNote = signal<string | null>(null);
  /** Origem do desenho atual: pessoa ou centro do mapa (aviso honesto). */
  readonly reachFromUser = signal(false);
  /**
   * Mapa de calor do movimento relatado pelos donos (canvas próprio,
   * sem plugin). Janela de 72 h rotulada porque hoje o dado é
   * esparso; a legenda diz quantos locais e o relato mais recente.
   */
  static readonly HEAT_WINDOW_HOURS = 72;
  readonly heatOn = signal(false);
  readonly heatLoading = signal(false);
  readonly heatMessage = signal<string | null>(null);
  /**
   * Offline: app já fica no PWA; aqui guardamos a última busca e as
   * cidades neste aparelho e contamos os tiles já vistos que o
   * service worker guardou (dataGroup map-tiles, teto 300/7 dias —
   * baixar área em massa é proibido pelo provedor de tiles).
   */
  readonly isOnline = signal(typeof navigator === 'undefined' ? true : navigator.onLine);
  readonly offlineMessage = signal<string | null>(null);
  readonly tileCacheCount = signal<number | null>(null);
  /** Mapa da home em tela cheia (mesmo padrão do detalhe). */
  readonly mapExpanded = signal(false);
  /** Rumo da pessoa em graus (0 = norte); null = sem sensor/GPS. */
  readonly headingDeg = signal<number | null>(null);
  /** Bússola: seguir o rumo (seta gira) ou norte pra cima. */
  readonly headingMode = signal(true);
  /** Clima sutil no canto do hero (Open-Meteo, direto do front). */
  readonly heroWeather = signal<HeroWeather | null>(null);
  readonly weatherOpen = signal(false);
  /** Faixa "Ao vivo na cidade": contagens reais do recorte atual. */
  readonly liveSummary = signal<LiveSummaryResponse | null>(null);
  /** Alertas civis oficiais (INMET/CEMADEN) do recorte atual. */
  readonly civilAlerts = signal<CivilAlert[]>([]);
  readonly civilAlertStale = signal(false);
  readonly civilAlertsOpen = signal(false);
  private civilSubscription: Subscription | null = null;
  /** Banner da home só laranja/vermelho; amarelo vive no chip do Ao vivo. */
  readonly civilBannerAlert = computed(
    () => this.civilAlerts().find((alert) => alert.severityLevel >= 2) ?? null,
  );
  readonly civilTopAlert = computed(() => this.civilAlerts()[0] ?? null);

  openCivilAlerts(): void {
    this.civilTriggerEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.civilAlertsOpen.set(true);
  }

  closeCivilAlerts(): void {
    if (!this.civilAlertsOpen()) return;
    this.civilAlertsOpen.set(false);
    document.body.style.overflow = '';
    const trigger = this.civilTriggerEl;
    this.civilTriggerEl = null;
    if (trigger?.isConnected) {
      queueMicrotask(() => trigger.focus({ preventScroll: true }));
    }
  }

  /** Mantém o Tab dentro do modal enquanto ele estiver aberto. */
  onCivilDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const dialog = this.civilDialogEl?.nativeElement;
    if (!dialog) return;
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  /** Esmaecimento do Ao vivo só na ponta que ainda tem rolagem. */
  readonly liveFadeLeft = signal(false);
  readonly liveFadeRight = signal(false);
  private liveSubscription: Subscription | null = null;
  private liveKey = '';
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  readonly liveScopeLabel = computed(() => {
    const summary = this.liveSummary();
    if (summary?.cityName) return `Ao vivo em ${summary.cityName}`;
    return this.userLocation() ? 'Ao vivo perto de você' : 'Ao vivo na cidade';
  });

  /** Fade do Ao vivo acompanha a rolagem: some na ponta alcançada. */
  updateLiveFade(): void {
    const el = this.liveItemsEl?.nativeElement;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    this.liveFadeLeft.set(el.scrollLeft > 2);
    this.liveFadeRight.set(max > 2 && el.scrollLeft < max - 2);
  }

  @HostListener('window:resize')
  onWindowResizeLiveFade(): void {
    this.updateLiveFade();
  }

  readonly referenceLabel = computed(() => {
    const city = this.selectedCity();
    if (city) return `Mostrando ${city.name} — distâncias a partir do centro da cidade.`;
    return this.userLocation() ? 'Distâncias a partir da sua localização.' : 'Distâncias a partir do centro do mapa — use sua localização para medir de onde você está.';
  });

  private map: L.Map | null = null;
  private markersLayer: L.LayerGroup | null = null;
  /** Camadas de trânsito (fluxo + incidentes), criadas sob demanda. */
  private trafficFlowLayer: L.TileLayer | null = null;
  private trafficIncidentsLayer: L.TileLayer | null = null;
  private trafficSubscription: Subscription | null = null;
  private reachLayer: L.LayerGroup | null = null;
  private reachSubscription: Subscription | null = null;
  /** Polígonos de carro já buscados p/ esta origem (chip não refaz a chamada). */
  private reachCarCache: { key: string; ranges: ReachableRange[] } | null = null;
  private heatCanvas: HTMLCanvasElement | null = null;
  private heatPoints: HeatmapPoint[] = [];
  private heatSubscription: Subscription | null = null;
  private heatDrawQueued = false;
  private readonly onlineHandler = () => {
    this.isOnline.set(navigator.onLine);
    if (navigator.onLine) void this.refreshTileCacheCount();
  };
  private userMarker: L.Marker | null = null;
  /** Voo programático em andamento (gesto da pessoa cancela). */
  private mapAnimating = false;
  private mapAnimationToken = 0;
  /** Última vitrine enquadrada (não reenquadrar o mesmo recorte). */
  private lastFramedKey = '';
  private orientationHandler: ((event: DeviceOrientationEvent) => void) | null = null;
  private orientationListening = false;
  private readonly markerById = new Map<string, L.Marker>();
  private readonly clusterMarkerByKey = new Map<string, L.Marker>();
  private searchSubscription: Subscription | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  /** Sequência da busca: resposta de pedido antigo nunca sobrescreve a nova. */
  private searchSequence = 0;
  /**
   * Rolagem até os resultados pedida por uma ação da pessoa (Enter na
   * busca, localização obtida, filtro aplicado). É consumida quando a
   * busca responde — nunca no carregamento inicial nem a cada tecla.
   */
  private pendingResultsScroll = false;
  /** Debounce da atualização de pinos ao terminar de mover o mapa. */
  private viewportTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Remover um pino fora do recorte fecha o popup dele, mas não é a
   * pessoa fechando o destaque: o card sobreposto continua aberto.
   */
  private suppressPopupCloseSelection = false;

  /** Mostra resultados e pinos (ação da pessoa). */
  private revealPins(): void {
    this.searched.set(true);
    this.pinsVisible.set(true);
  }

  private isMobileViewport(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= 860;
  }

  /** Fecha o destaque do mapa: card sobreposto e mini popup juntos. */
  closeSelectedCard(): void {
    this.selectedId.set(null);
    this.map?.closePopup();
    this.updatePinSelection();
  }

  /**
   * Toque no corpo do card sobreposto: o mapa voa até o local (o card
   * pode estar em destaque com o pino fora da vista, ex. Sonora a
   * 10 km). Botões dentro do card (Ver detalhes, favorito, ×) mantêm
   * a função deles e não disparam o voo. O card não fecha.
   */
  flyToSelectedLot(lot: PublicParkingLotResponse, event: MouseEvent): void {
    if ((event.target as HTMLElement).closest('a, button')) return;
    this.flyMapToLot(lot);
  }

  /** Enter/Espaço com o foco no próprio card faz o mesmo voo. */
  flyToSelectedLotOnKey(lot: PublicParkingLotResponse, event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    this.flyMapToLot(lot);
  }

  private flyMapToLot(lot: PublicParkingLotResponse): void {
    if (!this.map) return;
    this.selectedId.set(lot.id);
    this.revealPins();
    const target: L.LatLngExpression = [lot.latitude, lot.longitude];
    const zoom = Math.max(Math.min(this.map.getZoom(), 16), 15);
    const reduced = this.reducedMotion();
    const highlight = () => {
      // O recorte novo entra pelo moveend (debounce); espera o pino
      // existir para destacar e abrir o mini popup.
      this.updateViewport();
      requestAnimationFrame(() => {
        this.updatePinSelection();
        const marker = this.markerById.get(lot.id);
        if (marker && !marker.isPopupOpen()) marker.openPopup();
      });
    };
    if (reduced) {
      this.map.setView(target, zoom);
      highlight();
    } else {
      this.map.once('moveend', highlight);
      this.smoothFlyTo(target, zoom);
      // Já estava lá (sem voo): destaca sem esperar moveend que não vem.
      if (!this.mapAnimating) highlight();
    }
  }

  typeLabel(lot: PublicParkingLotResponse): string {
    return placeTypeMeta(lot.type).label;
  }

  formatDistance(distanceKm: number | null): string {
    if (distanceKm === null) return '';
    if (distanceKm < 1) return `${Math.max(10, Math.round((distanceKm * 1000) / 10) * 10)} m`;
    return `${distanceKm.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  }

  formatRating(averageRating: number): string {
    return averageRating.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  protected readonly menuLabel = menuLabel;

  /**
   * Preço do card sobreposto do mapa, só com o que a busca já traz:
   * estacionamento usa o primeiro preço conhecido da tabela (zerado =
   * desconhecido, nunca R$ 0,00); os demais tipos usam a faixa $–$$$$.
   * Sem preço conhecido, o selo diz isso em tom discreto.
   */
  selectedPriceLabel(lot: PublicParkingLotResponse): { label: string; muted: boolean } {
    if (lot.type === 'parking') {
      const firstPrice = chipPrices(lot.priceTable)[0];
      return firstPrice
        ? { label: `${firstPrice.label} ${this.formatMoney(firstPrice.value)}`, muted: false }
        : { label: 'Preço não informado', muted: true };
    }
    const level = priceLevelLabel(lot.priceLevel);
    return level ? { label: level, muted: false } : { label: 'Preço não informado', muted: true };
  }

  constructor() {
    // Aba/subfiltro iniciais vindos da URL (?tipo=comer-e-beber,
    // ?tipo=bar antigo, ?tipo=iceCreamShop...), para link
    // compartilhado, F5 e voltar/avançar manterem o estado.
    const initial = parseTipoParam(
      this.route.snapshot.queryParamMap.get('tipo'),
    );
    this.tab.set(initial.tab);
    this.foodType.set(initial.tab === 'food' ? initial.subType : null);
    this.beautyType.set(initial.tab === 'beauty' ? initial.subType : null);
    // "Acontecendo hoje" também vem da URL (?hoje=1), para o link
    // compartilhado já abrir filtrado.
    if (this.route.snapshot.queryParamMap.get('hoje') === '1') {
      this.onlyHappeningToday.set(true);
    }
    // Cidade também vem da URL (?cidade=sao-vicente): link já abre
    // filtrado nela, contando como busca.
    const initialCity = this.route.snapshot.queryParamMap.get('cidade');
    if (initialCity) this.selectedCitySlug.set(initialCity);
    if (initial.tab !== 'todos' || this.onlyHappeningToday() || initialCity) {
      this.searched.set(true);
      this.pinsVisible.set(true);
    } else {
      // Estado inicial vivo (pedido do Claudio, 01/01/2027): a lista
      // segue convidativa, mas o mapa já nasce com os locais mais
      // próximos (vitrine de 24, pelo menos 10 enquadrados quando
      // houver) — ninguém abre a Maré num mapa parado.
      this.pinsVisible.set(true);
      this.loading.set(false);
      this.hasLoaded.set(true);
    }
    this.route.queryParamMap.subscribe((params) => {
      if (params.get('busca') === '1') this.focusSearch();
      const next = parseTipoParam(params.get('tipo'));
      const happeningToday = params.get('hoje') === '1';
      let changed = false;
      if (next.tab !== this.tab() || next.subType !== this.subType()) {
        this.applyTabState(next.tab, next.subType, false);
        changed = true;
      }
      if (happeningToday !== this.onlyHappeningToday()) {
        this.onlyHappeningToday.set(happeningToday);
        changed = true;
      }
      const citySlug = params.get('cidade');
      if (citySlug !== this.selectedCitySlug()) {
        this.selectedCitySlug.set(citySlug);
        changed = true;
        // Voltou/avançou no navegador: mapa e clima acompanham a cidade.
        const city = this.selectedCity();
        if (city) {
          this.flyToCity(city);
          void this.loadHeroWeather(city.latitude, city.longitude, false, city.name);
        }
      }
      if (changed) {
        if (next.tab !== 'todos' || happeningToday || citySlug) {
          this.searched.set(true);
          this.pinsVisible.set(true);
          if (this.map) this.load(true);
        } else if (!this.searchText().trim() && this.activeFiltersCount() === 0) {
          this.resetToInitial();
        } else if (this.map) {
          this.load(true);
        }
      }
    });

    // Pinos sempre em sincronia com a lista exibida: filtrar por
    // favoritos ou desfavoritar um card atualiza o mapa na hora.
    effect(() => {
      this.pinnedResults();
      // Selecionar também redesenha (por diferença): o destaque sai
      // do grupo e vira pino próprio; os demais marcadores não são
      // recriados, então o popup recém-aberto não fecha.
      this.selectedId();
      // untracked: renderMarkers lê selectedId (destaque do pino) e isso
      // NÃO pode virar dependência — selecionar um pino recriaria os
      // marcadores e fecharia o popup recém-aberto.
      untracked(() => {
        if (this.map) this.renderMarkers();
      });
    });

    // Faixa ao vivo acompanha cidade/localização (chave evita repetir
    // a mesma chamada; sem recorte, Santos é a vitrine padrão).
    effect(() => {
      const slug = this.selectedCitySlug();
      const location = this.userLocation();
      const key = slug ?? (location
        ? `geo:${location.latitude.toFixed(2)},${location.longitude.toFixed(2)}`
        : 'santos');
      if (key === this.liveKey) return;
      this.liveKey = key;
      untracked(() => {
        this.loadLiveSummary();
        this.loadCivilAlerts();
      });
    });

    // Chips do Ao vivo entram/saem (clima, trânsito, contagens):
    // recalcula o fade depois que o DOM assenta.
    effect(() => {
      this.liveSummary();
      this.civilAlerts();
      this.heroWeather();
      this.trafficAvailable();
      requestAnimationFrame(() => this.updateLiveFade());
    });
  }

  /** Aba Busca do menu inferior (?busca=1): sobe ao hero e foca o campo. */
  private focusSearch(): void {
    requestAnimationFrame(() => {
      const input = this.searchInputEl?.nativeElement;
      if (!input) return;
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus({ preventScroll: true });
    });
  }

  ngAfterViewInit(): void {
    if (this.route.snapshot.queryParamMap.get('busca') === '1') this.focusSearch();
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
    // Gesto da pessoa durante o voo programático cancela a animação:
    // arrastar/zoom nunca briga com a transição automática.
    this.map.on('dragstart', () => this.cancelMapAnimation());
    const container = this.map.getContainer();
    const cancelOnGesture = (event: Event) => {
      if (!this.mapAnimating) return;
      if ((event.target as HTMLElement).closest('.leaflet-control')) return;
      this.cancelMapAnimation();
    };
    container.addEventListener('pointerdown', cancelOnGesture, { passive: true });
    container.addEventListener('wheel', cancelOnGesture, { passive: true });
    this.initTraffic();
    window.addEventListener('online', this.onlineHandler);
    window.addEventListener('offline', this.onlineHandler);
    void this.refreshTileCacheCount();
    this.loadCities();
    // Arrastar/zoom (manual ou programático) atualiza os pinos do
    // recorte ao terminar o movimento, com debounce curto.
    this.updateViewport();
    this.map.on('moveend', () => this.scheduleViewportUpdate());
    // Calor acompanha arrastar/zoom/expandir (canvas redesenhado).
    this.map.on('move zoom resize', () => {
      if (this.heatOn()) this.scheduleHeatDraw();
    });
    // Aba vinda da URL (?tipo=beleza) pode estar fora da vista no celular.
    this.scrollActiveTabIntoView();
    if (this.searched()) this.load(true);
    else this.load(true, true);
    this.autoLocate();
    // Faixa ao vivo respira: retrato novo a cada 5 min com a aba aberta.
    this.liveTimer = setInterval(() => {
      if (!document.hidden) { this.loadLiveSummary(); this.loadCivilAlerts(); }
    }, 5 * 60 * 1000);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    window.removeEventListener('online', this.onlineHandler);
    window.removeEventListener('offline', this.onlineHandler);
    this.stopCompass();
    if (this.mapExpanded()) this.setMapExpanded(false);
    if (this.civilAlertsOpen()) document.body.style.overflow = '';
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.revealTimer) clearTimeout(this.revealTimer);
    this.sentinelObserver?.disconnect();
    this.sentinelObserver = null;
    if (this.viewportTimer) clearTimeout(this.viewportTimer);
    if (this.dharmaShowTimer) clearTimeout(this.dharmaShowTimer);
    if (this.dharmaHideTimer) clearTimeout(this.dharmaHideTimer);
    this.searchSubscription?.unsubscribe();
    this.trafficSubscription?.unsubscribe();
    this.reachSubscription?.unsubscribe();
    this.heatSubscription?.unsubscribe();
    this.liveSubscription?.unsubscribe();
    this.civilSubscription?.unsubscribe();
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.map?.remove();
    this.map = null;
  }

  // ----- filtros -----

  /** Troca a aba: sincroniza URL, poda filtros incompatíveis e busca. */
  selectTab(tab: SearchTab): void {
    if (tab === this.tab()) return;
    this.revealPins();
    // Entrar num grupo abre no grupo inteiro (chip Todos).
    this.applyTabState(tab, null, true);
    this.scrollActiveTabIntoView();
    if (this.searched()) this.load(true);
  }

  /** Chip de subfiltro de Comer e beber (null = Todos do grupo). */
  selectFoodType(type: PlaceType | null): void {
    if (this.tab() === 'food' && type === this.foodType()) return;
    this.revealPins();
    this.applyTabState('food', type, true);
    this.load(true);
  }

  /** Chip de subfiltro de Beleza (null = Todos do grupo). */
  selectBeautyType(type: PlaceType | null): void {
    if (this.tab() === 'beauty' && type === this.beautyType()) return;
    this.revealPins();
    this.applyTabState('beauty', type, true);
    this.load(true);
  }

  /**
   * No celular a fileira de abas rola na horizontal: garante a aba
   * ativa visível dentro da própria fileira (sem rolar a página).
   */
  private scrollActiveTabIntoView(): void {
    requestAnimationFrame(() => {
      const tab = document.getElementById(tabElementId(this.tab()));
      const strip = tab?.parentElement;
      if (!tab || !strip) return;
      const left = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    });
  }

  private applyTabState(
    tab: SearchTab,
    subType: PlaceType | null,
    updateUrl: boolean,
  ): void {
    this.tab.set(tab);
    this.foodType.set(tab === 'food' ? subType : null);
    this.beautyType.set(tab === 'beauty' ? subType : null);
    // "Só com vagas" só faz sentido em estacionamento.
    if (tab !== 'parking') this.onlyAvailable.set(false);
    // Comodidade que a nova aba/subfiltro não oferece sai do filtro
    // (no grupo sem subfiltro vale a união dos tipos do grupo).
    const allowed = new Set(
      amenityOptionsFor(this.activeTypes()).map((option) => option.code),
    );
    this.selectedAmenities.update((selected) =>
      selected.filter((code) => allowed.has(code)),
    );
    if (updateUrl) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { tipo: tipoParamFor(tab, this.subType()) },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  /** Setas/Home/End navegam entre as abas (padrão tablist acessível). */
  onTabKeydown(event: KeyboardEvent): void {
    const current = SEARCH_TABS.indexOf(this.tab());
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (current + 1) % SEARCH_TABS.length;
    else if (event.key === 'ArrowLeft')
      next = (current - 1 + SEARCH_TABS.length) % SEARCH_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = SEARCH_TABS.length - 1;
    if (next === null) return;
    event.preventDefault();
    this.selectTab(SEARCH_TABS[next]);
    document.getElementById(tabElementId(SEARCH_TABS[next]))?.focus();
  }

  onSearchInput(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
    // Cada tecla cancela o pedido anterior e reinicia a espera: a busca
    // só dispara ~550ms depois que a pessoa PARA de digitar (pedido do
    // Claudio, 01/01/2027 — antes carregava no meio da digitação).
    // Os resultados atuais ficam na tela enquanto isso, sem travar a UI.
    this.cancelPendingSearch();
    if (!this.searchText().trim()) {
      // Limpar o campo é imediato, sem esperar o debounce.
      if (this.searched()) this.load(false);
      return;
    }
    this.revealPins();
    // Digitar não recentraliza o mapa nem rola a página a cada tecla:
    // só atualiza lista e pinos (a rolagem é do Enter/localização/filtro).
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.load(false);
    }, 550);
  }

  /** Cancela debounce + pedido em voo (resposta tardia é ignorada). */
  private cancelPendingSearch(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.searchSequence++;
    this.searchSubscription?.unsubscribe();
    this.searchSubscription = null;
    this.loading.set(false);
    this.endDharma('search');
  }

  /** Enter no campo de busca: envia a busca e desce até os resultados. */
  onSearchSubmit(event: Event): void {
    event.preventDefault();
    // Enter busca na hora, sem esperar o debounce terminar.
    this.cancelPendingSearch();
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
    // Tira o foco do campo: no celular isso fecha o teclado e a
    // rolagem mostra mapa/resultados sem o teclado por cima.
    (event.target as HTMLElement | null)?.blur?.();
  }

  /** Lista dinâmica de cidades; falha some gracioso (seletor fica só com "Perto de mim"). */
  private loadCities(): void {
    this.publicParking.cities().subscribe({
      next: (cities) => {
        this.cities.set(cities);
        try { localStorage.setItem('mare.cities.v1', JSON.stringify(cities)); } catch { /* opcional */ }
        // Link ?cidade= válido: centra mapa e clima nela assim que a
        // lista chega (o slug sozinho não traz coordenadas).
        const city = this.selectedCity();
        if (city && this.searched()) {
          this.flyToCity(city);
          void this.loadHeroWeather(city.latitude, city.longitude, false, city.name);
        } else if (this.selectedCitySlug() && !city) {
          // Slug desconhecido: não filtra nada, volta a perto de mim.
          this.selectedCitySlug.set(null);
          void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { cidade: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          });
        }
      },
      error: () => {
        // Offline: cidades da última visita mantêm o seletor de pé.
        try {
          const cached = JSON.parse(localStorage.getItem('mare.cities.v1') ?? 'null') as PublicCityResponse[] | null;
          if (Array.isArray(cached) && cached.length > 0) this.cities.set(cached);
        } catch { /* sem cache, o seletor não aparece */ }
      },
    });
  }

  /** Escolher cidade conta como busca: filtra, voa o mapa e troca o clima do hero. */
  onCityChange(event: Event): void {
    const slug = (event.target as HTMLSelectElement).value || null;
    this.selectedCitySlug.set(slug);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { cidade: slug },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    const city = this.selectedCity();
    if (city) {
      this.revealPins();
      this.pendingResultsScroll = true;
      this.flyToCity(city);
      void this.loadHeroWeather(city.latitude, city.longitude, false, city.name);
      this.load(false);
    } else if (this.searched()) {
      // "Perto de mim": volta ao comportamento atual.
      this.centerMapOnReference();
      const location = this.userLocation();
      if (location) void this.loadHeroWeather(location.latitude, location.longitude, true);
      this.load(true);
    }
  }

  private reducedMotion(): boolean {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * Uma única transição suave até o alvo: duração proporcional à
   * distância (curta perto, teto longe), easing consistente do
   * Leaflet e nada de voo se já estiver praticamente lá — é o que
   * tira a tremedeira de voos repetidos ao entrar/localizar/filtrar.
   */
  private smoothFlyTo(target: L.LatLngExpression, zoom: number): void {
    if (!this.map) return;
    const destination = L.latLng(target as L.LatLngTuple);
    const distanceM = this.map.getCenter().distanceTo(destination);
    const zoomDelta = Math.abs(this.map.getZoom() - zoom);
    if (distanceM < 90 && zoomDelta < 0.15) return;
    if (this.reducedMotion() || distanceM < 250) {
      this.mapAnimating = false;
      this.map.setView(destination, zoom, { animate: !this.reducedMotion() });
      return;
    }
    const duration = Math.min(1.35, 0.55 + Math.log10(distanceM / 250 + 1) * 0.55);
    const token = ++this.mapAnimationToken;
    this.mapAnimating = true;
    this.map.once('moveend', () => {
      if (token === this.mapAnimationToken) this.mapAnimating = false;
    });
    this.map.flyTo(destination, zoom, { duration, easeLinearity: 0.22 });
  }

  private smoothFlyToBounds(
    bounds: L.LatLngBounds,
    options: L.FitBoundsOptions,
  ): void {
    if (!this.map) return;
    if (this.reducedMotion()) {
      this.mapAnimating = false;
      this.map.fitBounds(bounds, options);
      return;
    }
    const distanceM = this.map.getCenter().distanceTo(bounds.getCenter());
    const duration = Math.min(1.2, 0.55 + Math.log10(distanceM / 250 + 1) * 0.5);
    const token = ++this.mapAnimationToken;
    this.mapAnimating = true;
    this.map.once('moveend', () => {
      if (token === this.mapAnimationToken) this.mapAnimating = false;
    });
    this.map.flyToBounds(bounds, { ...options, duration, easeLinearity: 0.22 });
  }

  private cancelMapAnimation(): void {
    if (!this.map || !this.mapAnimating) return;
    this.mapAnimationToken++;
    this.mapAnimating = false;
    this.map.stop();
  }

  private flyToCity(city: PublicCityResponse): void {
    this.smoothFlyTo([city.latitude, city.longitude], 13);
  }

  onNeighborhoodChange(event: Event): void {
    this.neighborhood.set((event.target as HTMLSelectElement).value);
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onRadiusChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.radiusKm.set(value === '' ? null : Number(value));
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onOnlyAvailableChange(event: Event): void {
    this.onlyAvailable.set((event.target as HTMLInputElement).checked);
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onOnlyOpenNowChange(event: Event): void {
    this.onlyOpenNow.set((event.target as HTMLInputElement).checked);
    this.revealPins();
    this.pendingResultsScroll = true;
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
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onOnlyWithCouponChange(event: Event): void {
    this.onlyWithCoupon.set((event.target as HTMLInputElement).checked);
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onOnlyFavoritesChange(event: Event): void {
    this.onlyFavorites.set((event.target as HTMLInputElement).checked);
    this.revealPins();
    if (this.results().length === 0 && !this.error()) {
      // Estado inicial ainda sem dados: favoritos também é busca.
      this.pendingResultsScroll = true;
      this.load(true);
      return;
    }
    // Filtro local: não refaz a busca, só recorta lista e pinos.
    this.resetVisibleBatch();
    this.centerMapOnReference();
    this.scrollToResultsIfNeeded();
  }

  onAmenityToggle(code: AmenityCode): void {
    this.selectedAmenities.update((selected) =>
      selected.includes(code)
        ? selected.filter((item) => item !== code)
        : [...selected, code],
    );
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onMinRatingChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.minRating.set(value === '' ? null : Number(value));
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  onSortChange(event: Event): void {
    this.sort.set((event.target as HTMLSelectElement).value);
    // Ordenar não recentraliza o mapa: só a lista muda de ordem.
    if (this.searched()) this.load(false);
  }

  private loadLiveSummary(): void {
    const slug = this.selectedCitySlug();
    const location = this.userLocation();
    const params = slug
      ? { city: slug }
      : location
        ? { latitude: location.latitude, longitude: location.longitude }
        : { city: 'santos' };
    this.liveSubscription?.unsubscribe();
    this.liveSubscription = this.publicParking.live(params).subscribe({
      next: (summary) => this.liveSummary.set(summary),
      error: () => { /* faixa some gracioso; busca segue normal */ },
    });
  }

  /**
   * Alertas civis do recorte: cidade selecionada manda; sem cidade,
   * a localização da pessoa; sem nada, Santos (vitrine padrão).
   * Erro = sem chip/banner, em silêncio.
   */
  private loadCivilAlerts(): void {
    const city = this.selectedCity();
    const location = this.userLocation();
    const params = city
      ? { city: city.name, state: city.state, lat: city.latitude, lng: city.longitude }
      : location
        ? { lat: location.latitude, lng: location.longitude }
        : { city: 'Santos', state: 'SP', lat: SANTOS_CENTER.latitude, lng: SANTOS_CENTER.longitude };
    this.civilSubscription?.unsubscribe();
    this.civilSubscription = this.civilAlertsService.get(params).subscribe({
      next: (response) => {
        this.civilAlerts.set(response.alerts);
        this.civilAlertStale.set(response.stale);
      },
      error: () => { /* sem chip/banner; busca segue normal */ },
    });
  }

  civilChipLabel(alert: CivilAlert): string {
    const where = alert.municipality ? ` em ${alert.municipality}` : '';
    return `Alerta ${alert.sourceLabel}: ${alert.event}${where}`;
  }

  civilValidityLabel(alert: CivilAlert): string {
    const fmt = (iso: string) =>
      new Date(iso).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
      });
    if (alert.endsAtUtc) return `Válido até ${fmt(alert.endsAtUtc)}`;
    if (alert.updatedAtUtc) return `Atualizado em ${fmt(alert.updatedAtUtc)}`;
    return 'Alerta vigente';
  }

  /** Toque na faixa ao vivo: filtro de verdade + resultados na vista. */
  applyLiveShortcut(kind: 'openNow' | 'today' | 'coupon' | 'liveMusic'): void {
    if (kind === 'liveMusic') {
      this.onlyOpenNow.set(true);
      if (!this.selectedAmenities().includes('liveMusic')) {
        this.selectedAmenities.update((selected) => [...selected, 'liveMusic']);
      }
      this.revealPins();
      this.pendingResultsScroll = true;
      this.load(true);
      return;
    }
    this.applyInviteShortcut(kind);
  }

  /** Chip de trânsito da faixa: liga a camada e desce até o mapa. */
  showTrafficOnMap(): void {
    if (!this.trafficOn()) this.toggleTraffic();
    this.pendingResultsScroll = true;
    this.scrollToResultsIfNeeded();
  }

  /** Chip de movimento da faixa: liga o mapa de calor e desce até o mapa. */
  showHeatOnMap(): void {
    if (!this.heatOn()) this.toggleHeat();
    this.pendingResultsScroll = true;
    this.scrollToResultsIfNeeded();
  }

  /** Atalhos do estado inicial: contam como busca e mostram resultados. */
  applyInviteShortcut(kind: 'openNow' | 'today' | 'coupon' | 'favorites'): void {
    if (kind === 'openNow') this.onlyOpenNow.set(true);
    if (kind === 'coupon') this.onlyWithCoupon.set(true);
    if (kind === 'favorites') this.onlyFavorites.set(true);
    if (kind === 'today') {
      this.onlyHappeningToday.set(true);
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { hoje: '1' },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
    this.revealPins();
    this.pendingResultsScroll = true;
    this.load(true);
  }

  /** Volta ao estado inicial: lista convidativa, mapa com a vitrine de pinos próximos. */
  private resetToInitial(): void {
    this.cancelPendingSearch();
    this.searched.set(false);
    this.pinsVisible.set(true);
    this.selectedId.set(null);
    this.resetVisibleBatch();
    this.results.set([]);
    this.error.set(null);
    this.loading.set(false);
    this.hasLoaded.set(true);
    this.endDharma('search');
    this.searchSubscription?.unsubscribe();
    if (this.map) this.load(true, true);
  }

  clearFilters(): void {
    this.cancelPendingSearch();
    this.searchText.set('');
    this.selectedCitySlug.set(null);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { cidade: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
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
    // Limpar volta ao estado inicial: lista convidativa e vitrine no mapa,
    // aba Todos de novo e nenhuma busca rodando.
    if (this.tab() !== 'todos' || this.subType()) {
      this.applyTabState('todos', null, true);
    }
    this.resetToInitial();
  }

  retry(): void {
    this.revealPins();
    this.load(true);
  }


  /**
   * Ao abrir: centra o mapa na localização da pessoa e mostra o clima
   * da cidade dela; a vitrine de pinos próximos acompanha a posição
   * (cards seguem sob demanda). Negada/indisponível: centro padrão + clima de Santos
   * rotulado, sem erro feio.
   */
  private autoLocate(): void {
    this.beginDharma('locate', 'Buscando sua localização…');
    const finishWithWeather = (lat: number, lng: number, isUser: boolean) => {
      this.beginDharma('weather', 'Buscando o clima da sua cidade…');
      this.endDharma('locate');
      void this.loadHeroWeather(lat, lng, isUser).finally(() => this.endDharma('weather'));
    };
    const fallback = () => {
      if (this.selectedCitySlug()) { this.endDharma('locate'); return; }
      finishWithWeather(SANTOS_CENTER.latitude, SANTOS_CENTER.longitude, false);
    };
    if (!navigator.geolocation) { fallback(); return; }
    const request = () => navigator.geolocation.getCurrentPosition(
      (rawPosition) => {
        // Leitura inicial muito imprecisa (rede, >1,2 km) não anima
        // o mapa: tenta uma leitura precisa curta e usa a melhor.
        const accept = (position: GeolocationPosition) => {
        this.userLocation.set({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        this.traffic.rememberPosition(this.userLocation()!);
        if (this.reachOpen()) this.drawReach(false);
        this.captureGpsHeading(position);
        this.renderUserMarker();
        if (this.selectedCitySlug()) {
          // Link ?cidade=: mapa e clima são da cidade; a posição da
          // pessoa só marca o ponto azul. O clima entra no loadCities.
          this.endDharma('locate');
        } else {
          this.centerOnUser();
          finishWithWeather(position.coords.latitude, position.coords.longitude, true);
        }
        // Link já filtrado (?tipo=): distâncias recalculam da pessoa.
        // Sem busca: a vitrine troca Santos pelos locais perto dela.
        if (this.searched()) this.load(true);
        else if (!this.selectedCitySlug()) this.load(true, true);
        };
        if ((rawPosition.coords.accuracy ?? 0) > 1200) {
          navigator.geolocation.getCurrentPosition(
            (precise) => accept(
              (precise.coords.accuracy ?? Infinity)
                < (rawPosition.coords.accuracy ?? Infinity)
                ? precise
                : rawPosition,
            ),
            () => accept(rawPosition),
            { timeout: 6000, maximumAge: 0, enableHighAccuracy: true },
          );
        } else {
          accept(rawPosition);
        }
      },
      () => fallback(),
      { timeout: 8000, maximumAge: 300000 },
    );
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          // iPhone: nunca pedir localização ao abrir, sem gesto da
          // pessoa — o Safari pode negar de vez e aí nem o botão
          // "Usar minha localização" consegue pedir de novo. Só
          // usa sozinho se a permissão já estiver concedida; o
          // pedido fica para o toque no botão.
          if (status.state === 'denied') fallback();
          else if (isIOSDevice() && status.state !== 'granted') fallback();
          else request();
        })
        .catch(() => { if (isIOSDevice()) fallback(); else request(); });
    } else if (isIOSDevice()) fallback();
    else request();
  }

  private centerOnUser(): void {
    this.centerMapOnReference();
  }

  /**
   * Ao filtrar/buscar (ação da pessoa): mapa voa para a posição atual
   * dela com zoom de bairro, em vez de enquadrar todos os pinos do
   * país. Sem localização, mantém o centro atual e só corrige zoom
   * afastado demais. Nunca recentra fora dessas ações — arrastar o
   * mapa é da pessoa.
   */
  private centerMapOnReference(): void {
    if (!this.map) return;
    // Cidade escolhida manda no mapa; filtrar dentro dela não voa
    // de volta pra posição da pessoa.
    const city = this.selectedCity();
    if (city) { this.flyToCity(city); return; }
    const location = this.userLocation();
    if (location) {
      const zoom = Math.max(Math.min(this.map.getZoom(), 16), 14);
      this.smoothFlyTo([location.latitude, location.longitude], zoom);
      return;
    }
    if (this.map.getZoom() < 12) {
      const center = this.map.getCenter();
      this.smoothFlyTo(center, 13);
    }
  }

  /**
   * Enquadra a vitrine inicial garantindo pelo menos 10 locais na
   * vista quando houver 10 por perto (até ~25 km da referência):
   * se o recorte atual já mostra 10+, só centra na referência;
   * senão abre o zoom até caberem os 12 mais próximos. Longe de
   * qualquer local cadastrado, mantém o centro de sempre.
   */
  private frameShowcase(lots: PublicParkingLotResponse[]): void {
    if (!this.map || lots.length === 0) { this.centerMapOnReference(); return; }
    // Vitrine do mesmo recorte não reenquadra: entrar/localizar é
    // uma transição só, sem segundo voo atrás do primeiro.
    const reference0 = this.selectedCity() ?? this.userLocation() ?? SANTOS_CENTER;
    const frameKey = `${reference0.latitude.toFixed(2)},${reference0.longitude.toFixed(2)}:${lots[0].id}`;
    if (frameKey === this.lastFramedKey) return;
    this.lastFramedKey = frameKey;
    const nearest = lots.slice(0, 12);
    const tenth = lots[9];
    if (!tenth || (tenth.distanceKm ?? Infinity) > 25) {
      this.centerMapOnReference();
      return;
    }
    const bounds = this.map.getBounds();
    const inView = nearest.filter((lot) => bounds.contains([lot.latitude, lot.longitude])).length;
    if (inView >= 10) { this.centerMapOnReference(); return; }
    const target = L.latLngBounds(nearest.map((lot) => [lot.latitude, lot.longitude] as L.LatLngExpression));
    const reference = this.selectedCity() ?? this.userLocation();
    if (reference) target.extend([reference.latitude, reference.longitude]);
    const options = { padding: [36, 36] as L.PointExpression, maxZoom: 15 };
    this.smoothFlyToBounds(target, options);
  }

  private scheduleViewportUpdate(): void {
    if (this.viewportTimer) clearTimeout(this.viewportTimer);
    this.viewportTimer = setTimeout(() => {
      this.viewportTimer = null;
      this.updateViewport();
    }, 250);
  }

  private updateViewport(): void {
    if (!this.map) return;
    this.viewport.set({ bounds: this.map.getBounds(), center: this.map.getCenter(), zoom: this.map.getZoom() });
  }

  /** Clima atual via Open-Meteo sem chave, cache de 30 min por grade. */
  private async loadHeroWeather(latitude: number, longitude: number, isUser: boolean, cityLabel?: string): Promise<void> {
    const key = `mare-hero-weather:${latitude.toFixed(2)},${longitude.toFixed(2)}:${cityLabel ?? (isUser ? 'user' : 'santos')}`;
    try {
      const cached = JSON.parse(localStorage.getItem(key) ?? 'null') as { at: number; data: HeroWeather } | null;
      if (cached && Date.now() - cached.at < 30 * 60 * 1000) { this.heroWeather.set(cached.data); return; }
    } catch { /* cache é opcional */ }
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
        '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m' +
        '&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1';
      const [weatherRes, city] = await Promise.all([
        fetch(url),
        cityLabel ? Promise.resolve(cityLabel) : isUser ? this.reverseCity(latitude, longitude) : Promise.resolve('Santos'),
      ]);
      if (!weatherRes.ok) return;
      const json = await weatherRes.json();
      const current = json?.current;
      if (typeof current?.temperature_2m !== 'number') return;
      const condition = weatherCondition(current.weather_code ?? null, current.is_day === 1);
      const data: HeroWeather = {
        temperature: Math.round(current.temperature_2m),
        apparent: typeof current.apparent_temperature === 'number' ? Math.round(current.apparent_temperature) : null,
        max: typeof json?.daily?.temperature_2m_max?.[0] === 'number' ? Math.round(json.daily.temperature_2m_max[0]) : null,
        min: typeof json?.daily?.temperature_2m_min?.[0] === 'number' ? Math.round(json.daily.temperature_2m_min[0]) : null,
        windKmh: typeof current.wind_speed_10m === 'number' ? Math.round(current.wind_speed_10m) : null,
        label: condition?.label ?? 'Agora',
        icon: condition?.icon ?? 'cloud',
        city,
      };
      this.heroWeather.set(data);
      try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* opcional */ }
    } catch { /* clima some gracioso */ }
  }

  private async reverseCity(latitude: number, longitude: number): Promise<string | null> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=jsonv2&zoom=10&accept-language=pt-BR`,
      );
      if (!res.ok) return null;
      const json = await res.json();
      const a = json?.address ?? {};
      return a.city ?? a.town ?? a.municipality ?? a.village ?? json?.name ?? null;
    } catch { return null; }
  }

  // ----- trânsito TomTom (camadas do mapa) -----

  /**
   * Pergunta ao backend se o trânsito está ligado. Só então o botão
   * aparece — e, se a preferência salva era ligada, as camadas já
   * entram. Erro/404/desligado: nada aparece, mapa segue como sempre.
   * Não dispara busca nem mexe em pinos/estado inicial.
   */
  private initTraffic(): void {
    this.trafficSubscription = this.traffic.isEnabled().subscribe({
      next: (enabled) => {
        if (!enabled) return;
        this.trafficAvailable.set(true);
        if (this.traffic.layerPreference()) {
          this.trafficOn.set(true);
          this.applyTrafficLayers();
        }
      },
      error: () => {
        // Sem trânsito: botão e camadas simplesmente não existem.
      },
    });
  }

  /** Liga/desliga fluxo + incidentes e salva a preferência. */
  toggleTraffic(): void {
    const on = !this.trafficOn();
    this.trafficOn.set(on);
    this.traffic.saveLayerPreference(on);
    this.applyTrafficLayers();
  }

  private applyTrafficLayers(): void {
    if (!this.map) return;
    if (!this.trafficFlowLayer || !this.trafficIncidentsLayer) {
      // Tiles via proxy da API (a chave nunca vem ao front). Acima do
      // mapa base e abaixo dos pinos (pane de marcadores do Leaflet).
      // Atribuição "© TomTom" entra no controle do Leaflet só com a
      // camada ligada (o Leaflet deduplica o mesmo texto nas duas).
      const options: L.TileLayerOptions = {
        maxZoom: 19,
        attribution: '&copy; TomTom',
      };
      this.trafficFlowLayer = L.tileLayer(this.traffic.flowTileUrl(), {
        ...options,
        opacity: 0.85,
        zIndex: 2,
      });
      this.trafficIncidentsLayer = L.tileLayer(this.traffic.incidentsTileUrl(), {
        ...options,
        zIndex: 3,
      });
    }
    if (this.trafficOn()) {
      this.trafficFlowLayer.addTo(this.map);
      this.trafficIncidentsLayer.addTo(this.map);
    } else {
      this.trafficFlowLayer.removeFrom(this.map);
      this.trafficIncidentsLayer.removeFrom(this.map);
    }
  }

  // ----- raio de alcance (carro TomTom / a pé estimativa) -----

  toggleReach(): void {
    const open = !this.reachOpen();
    this.reachOpen.set(open);
    if (open) this.drawReach(true);
    else this.clearReachShapes();
  }

  setReachMode(mode: 'car' | 'walk'): void {
    if (mode === this.reachMode()) return;
    this.reachMode.set(mode);
    this.reachError.set(null);
    this.drawReach(true);
  }

  toggleReachMinute(minutes: number): void {
    const current = this.reachMinutes();
    if (current.includes(minutes)) {
      if (current.length === 1) return; // pelo menos uma faixa visível
      this.reachMinutes.set(current.filter((item) => item !== minutes));
    } else {
      this.reachMinutes.set([...current, minutes].sort((a, b) => a - b));
    }
    this.drawReach(false);
  }

  /** Localização só para o alcance: não dispara busca nem rola a página. */
  locateForReach(): void {
    if (!navigator.geolocation) {
      this.reachError.set('Seu navegador não oferece localização — o alcance segue a partir do centro do mapa.');
      return;
    }
    this.reachLoading.set(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        this.reachLoading.set(false);
        this.userLocation.set({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        this.traffic.rememberPosition(this.userLocation()!);
        this.captureGpsHeading(position);
        this.renderUserMarker();
        this.reachError.set(null);
        this.drawReach(true);
      },
      () => {
        this.reachLoading.set(false);
        this.reachError.set('Não consegui obter sua localização — o alcance segue a partir do centro do mapa.');
      },
      { timeout: 10000, maximumAge: 60000 },
    );
  }

  private clearReachShapes(): void {
    this.reachSubscription?.unsubscribe();
    this.reachLayer?.clearLayers();
    this.reachLoading.set(false);
  }

  /**
   * Desenha as faixas a partir da localização da pessoa; sem ela, do
   * centro atual do mapa (o painel avisa). Carro busca na API uma vez
   * por origem; a pé é círculo local de estimativa, sem endpoint.
   */
  private drawReach(fit: boolean): void {
    if (!this.map || !this.reachOpen()) return;
    const location = this.userLocation();
    const center = this.map.getCenter();
    const origin = location ?? { latitude: center.lat, longitude: center.lng };
    this.reachFromUser.set(!!location);
    if (!this.reachLayer) this.reachLayer = L.layerGroup().addTo(this.map);
    if (this.reachMode() === 'walk') {
      this.reachSubscription?.unsubscribe();
      this.reachLoading.set(false);
      this.reachError.set(null);
      this.reachNote.set(null);
      // ~5 km/h em linha reta: 5 min ≈ 420 m, 10 ≈ 830 m, 15 ≈ 1.250 m.
      const ranges = this.reachMinutes().map((minutes) => ({
        minutes,
        shape: L.circle([origin.latitude, origin.longitude], {
          radius: (minutes / 60) * 5000,
          color: '#7c5f2c',
          weight: 2,
          dashArray: '6 6',
          fillColor: '#c6a56b',
          fillOpacity: minutes === 5 ? 0.22 : minutes === 10 ? 0.15 : 0.1,
          interactive: false,
        }),
      }));
      this.renderReachShapes(ranges, fit);
      return;
    }
    const key = `${origin.latitude.toFixed(4)},${origin.longitude.toFixed(4)}`;
    if (this.reachCarCache?.key === key) {
      this.renderCarRanges(this.reachCarCache.ranges, fit);
      return;
    }
    this.reachLoading.set(true);
    this.reachError.set(null);
    this.reachSubscription?.unsubscribe();
    this.reachSubscription = this.traffic.reachableRange(origin, [5, 10, 15]).subscribe({
      next: (response) => {
        this.reachLoading.set(false);
        const ranges = (response?.ranges ?? []).filter(
          (range) => Array.isArray(range.boundary) && range.boundary.length > 2,
        );
        this.reachCarCache = { key, ranges };
        if (ranges.length === 0) {
          this.clearReachShapes();
          this.reachError.set('A TomTom não devolveu o alcance agora. Tente de novo ou veja a estimativa a pé.');
          return;
        }
        this.renderCarRanges(ranges, fit);
      },
      error: () => {
        this.reachLoading.set(false);
        this.clearReachShapes();
        this.reachError.set('Alcance de carro indisponível agora (TomTom). A estimativa a pé continua funcionando.');
      },
    });
  }

  private renderCarRanges(ranges: ReachableRange[], fit: boolean): void {
    const available = ranges.map((range) => range.minutes);
    const missing = [5, 10, 15].filter((minutes) => !available.includes(minutes));
    this.reachNote.set(
      missing.length > 0
        ? `A TomTom devolveu só ${available.join(', ')} min agora.`
        : null,
    );
    const shapes = ranges
      .filter((range) => this.reachMinutes().includes(range.minutes))
      .map((range) => ({
        minutes: range.minutes,
        shape: L.polygon(range.boundary, {
          color: '#24506b',
          weight: 2,
          fillColor: '#24506b',
          fillOpacity: range.minutes === 5 ? 0.22 : range.minutes === 10 ? 0.15 : 0.1,
          interactive: false,
        }),
      }));
    this.renderReachShapes(shapes, fit);
  }

  /** Maior faixa primeiro (menores por cima) + rótulo "5 min" no topo de cada contorno. */
  private renderReachShapes(
    shapes: { minutes: number; shape: L.Polygon | L.Circle }[],
    fit: boolean,
  ): void {
    if (!this.map || !this.reachLayer) return;
    this.reachLayer.clearLayers();
    const ordered = [...shapes].sort((a, b) => b.minutes - a.minutes);
    for (const { minutes, shape } of ordered) {
      shape.addTo(this.reachLayer);
      const bounds = shape.getBounds();
      L.tooltip({
        permanent: true,
        direction: 'top',
        className: 'reach-label',
        offset: [0, -2],
      })
        .setLatLng([bounds.getNorth(), bounds.getCenter().lng])
        .setContent(`${minutes} min`)
        .addTo(this.reachLayer);
    }
    if (fit && ordered.length > 0) {
      const bounds = ordered[0].shape.getBounds();
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: !reduced });
    }
  }

  // ----- mapa de calor do movimento -----

  toggleHeat(): void {
    if (this.heatOn()) {
      this.heatOn.set(false);
      this.heatMessage.set(null);
      this.heatSubscription?.unsubscribe();
      this.clearHeatCanvas();
      return;
    }
    this.heatOn.set(true);
    this.heatLoading.set(true);
    this.heatMessage.set(null);
    this.heatSubscription?.unsubscribe();
    this.heatSubscription = this.publicParking
      .heatmap(PublicSearch.HEAT_WINDOW_HOURS)
      .subscribe({
        next: (response) => {
          this.heatLoading.set(false);
          this.heatPoints = (response?.points ?? []).filter(
            (point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude),
          );
          if (this.heatPoints.length === 0) {
            this.clearHeatCanvas();
            this.heatMessage.set(
              `Nenhum movimento relatado pelos donos nas últimas ${PublicSearch.HEAT_WINDOW_HOURS} h — o mapa de calor fica vazio por enquanto.`,
            );
            return;
          }
          const latest = this.heatPoints
            .map((point) => point.updatedAt)
            .filter((value): value is string => !!value)
            .sort()
            .at(-1);
          const latestLabel = latest
            ? ` · relato mais recente ${new Date(latest).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
            : '';
          this.heatMessage.set(
            `Movimento relatado pelos donos nas últimas ${PublicSearch.HEAT_WINDOW_HOURS} h · ${this.heatPoints.length} ${this.heatPoints.length === 1 ? 'local' : 'locais'}${latestLabel}.`,
          );
          this.scheduleHeatDraw();
        },
        error: () => {
          this.heatLoading.set(false);
          this.heatOn.set(false);
          this.clearHeatCanvas();
          this.heatMessage.set('Não consegui carregar o movimento agora. Tente de novo em instantes.');
        },
      });
  }

  private scheduleHeatDraw(): void {
    if (this.heatDrawQueued) return;
    this.heatDrawQueued = true;
    requestAnimationFrame(() => {
      this.heatDrawQueued = false;
      this.drawHeat();
    });
  }

  private clearHeatCanvas(): void {
    const canvas = this.heatCanvas;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }

  /**
   * Gradientes radiais em canvas sobre os tiles e abaixo dos pinos
   * (z-index entre o overlay e os marcadores do Leaflet): champanhe
   * tranquilo, laranja moderado, terracota movimentado.
   */
  private drawHeat(): void {
    if (!this.map || !this.heatOn()) return;
    if (!this.heatCanvas) {
      this.heatCanvas = document.createElement('canvas');
      this.heatCanvas.className = 'heat-canvas';
      this.heatCanvas.setAttribute('aria-hidden', 'true');
      this.map.getContainer().appendChild(this.heatCanvas);
    }
    const canvas = this.heatCanvas;
    const size = this.map.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.x * dpr);
    canvas.height = Math.round(size.y * dpr);
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    const zoom = this.map.getZoom();
    const radius = Math.min(84, Math.max(26, 44 * Math.pow(2, (zoom - 13) * 0.45)));
    for (const point of this.heatPoints.slice(0, 600)) {
      const at = this.map.latLngToContainerPoint([point.latitude, point.longitude]);
      if (at.x < -radius || at.y < -radius || at.x > size.x + radius || at.y > size.y + radius) continue;
      const rgb = point.intensity >= 0.9
        ? '166,61,69'
        : point.intensity >= 0.5
          ? '217,123,79'
          : '198,165,107';
      const gradient = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
      gradient.addColorStop(0, `rgba(${rgb},0.52)`);
      gradient.addColorStop(0.55, `rgba(${rgb},0.26)`);
      gradient.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  useMyLocation(): void {
    // Nada de pedir permissão do sensor de orientação aqui: no
    // iPhone dois pedidos ao mesmo tempo competem e a localização
    // pode ser negada. Bússola é assunto da rota, não deste botão.
    if (!navigator.geolocation) {
      this.locationError.set('Seu navegador não oferece localização. A busca continua a partir do centro do mapa.');
      return;
    }
    this.locating.set(true);
    this.beginDharma('locate', 'Buscando sua localização…');
    this.locationError.set(null);
    const onPosition = (position: GeolocationPosition) => {
        this.locating.set(false);
        this.endDharma('locate');
        this.userLocation.set({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        this.traffic.rememberPosition(this.userLocation()!);
        if (this.reachOpen()) this.drawReach(false);
        this.captureGpsHeading(position);
        this.renderUserMarker();
        // "Usar minha localização" volta a ser perto de mim.
        if (this.selectedCitySlug()) {
          this.selectedCitySlug.set(null);
          void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { cidade: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          });
        }
        this.centerOnUser();
        void this.loadHeroWeather(position.coords.latitude, position.coords.longitude, true);
        this.revealPins();
        this.pendingResultsScroll = true;
        this.load(true);
    };
    const onError = (geoError: GeolocationPositionError, retried: boolean) => {
      // Primeira tentativa sem GPS preciso pode demorar/falhar no
      // iPhone: tenta mais uma vez com alta precisão antes de desistir.
      if (!retried && geoError.code !== geoError.PERMISSION_DENIED) {
        navigator.geolocation.getCurrentPosition(
          onPosition,
          (retryError) => onError(retryError, true),
          { timeout: 15000, maximumAge: 0, enableHighAccuracy: true },
        );
        return;
      }
      this.locating.set(false);
      this.endDharma('locate');
      this.locationError.set(
        geoError.code === geoError.PERMISSION_DENIED
          ? locationDeniedMessage()
          : 'Não consegui obter sua localização agora. A busca continua a partir do centro do mapa.',
      );
    };
    navigator.geolocation.getCurrentPosition(
      onPosition,
      (geoError) => onError(geoError, false),
      { timeout: 15000, maximumAge: 60000 },
    );
  }

  // ----- seleção lista <-> mapa -----

  private selectFromMarker(lot: PublicParkingLotResponse): void {
    this.selectedId.set(lot.id);
    this.updatePinSelection();
    // O Leaflet alterna (fecha) o popup ao clicar no pino já aberto;
    // aqui clicar no mesmo pino mantém o destaque, nunca fecha.
    const marker = this.markerById.get(lot.id);
    if (marker && !marker.isPopupOpen()) marker.openPopup();
    // No celular o destaque é o card sobreposto ao mapa (referência do
    // Claudio): não rola a lista. No desktop, traz o card para a vista.
    if (this.isMobileViewport()) return;
    // Card ainda fora dos lotes renderizados: revela até ele antes de rolar.
    const index = this.displayedResults().findIndex((item) => item.id === lot.id);
    if (index >= this.visibleCount()) {
      this.visibleCount.set(
        Math.ceil((index + 1) / PublicSearch.CARD_BATCH) * PublicSearch.CARD_BATCH,
      );
      this.recordImpressions(this.displayedResults().slice(0, this.visibleCount()));
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() =>
      document
        .getElementById(`lot-card-${lot.id}`)
        ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' }),
    );
  }

  // ----- dados -----

  private load(centerAfter: boolean, showcase = false): void {
    // Nova busca/filtro/ordenação: listagem volta ao primeiro lote.
    this.resetVisibleBatch();
    // Sem conexão, nem espera o timeout: última busca salva, rotulada.
    if (!navigator.onLine && this.useLastSearchCache(centerAfter)) return;
    const reference = this.selectedCity() ?? this.userLocation() ?? SANTOS_CENTER;
    this.loading.set(true);
    if (this.searched()) this.beginDharma('search', 'Buscando lugares…');
    this.error.set(null);
    this.searchSubscription?.unsubscribe();
    const sequence = ++this.searchSequence;
    this.searchSubscription = this.publicParking
      .search({
        type: this.apiTypeParam(),
        search: this.searchText(),
        neighborhood: this.neighborhood(),
        city: this.selectedCitySlug() ?? undefined,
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
        // Vitrine inicial: só os 24 mais próximos (leve; o teto de
        // pinos/cluster segue valendo). Busca da pessoa vem inteira.
        limit: showcase && !this.searched() ? 24 : undefined,
      })
      .subscribe({
        next: (lots) => {
          if (sequence !== this.searchSequence) return;
          this.offlineMessage.set(null);
          this.results.set(lots);
          if (this.searched()) this.saveLastSearchCache(lots);
          // Métrica: impressões só dos cards renderizados (primeiro
          // lote; os próximos contam ao serem revelados na rolagem).
          if (this.searched()) this.recordImpressions(this.visibleResults());
          this.loading.set(false);
          this.hasLoaded.set(true);
          this.accumulateNeighborhoods(lots);
          if (
            this.selectedId() &&
            !this.displayedResults().some((lot) => lot.id === this.selectedId())
          ) {
            this.selectedId.set(null);
          }
          // Pinos: o effect sobre pinnedResults redesenha o mapa.
          if (centerAfter && showcase && !this.searched()) this.frameShowcase(lots);
          else if (centerAfter) this.centerMapOnReference();
          this.endSearchDharma(centerAfter);
          // Mobile mapa-primeiro: após pesquisar, o primeiro resultado
          // já aparece no card sobreposto (tocar outro pino troca).
          if (
            this.searched() &&
            this.pinsVisible() &&
            this.isMobileViewport() &&
            !this.selectedId() &&
            this.displayedResults().length > 0
          ) {
            this.selectedId.set(this.displayedResults()[0].id);
          }
          this.consumePendingResultsScroll();
        },
        error: (err: unknown) => {
          if (sequence !== this.searchSequence) return;
          // Falha de rede com busca salva: mostra a salva, rotulada,
          // em vez de tela de erro vazia.
          if (this.useLastSearchCache(centerAfter)) return;
          this.endDharma('search');
          this.loading.set(false);
          this.hasLoaded.set(true);
          this.error.set(
            apiErrorMessage(err, 'Não foi possível buscar locais agora. Tente de novo.'),
          );
          this.consumePendingResultsScroll();
        },
      });
  }

  /**
   * A roda fica até o voo do mapa pousar (moveend), com teto de
   * segurança — filtrar e voar pra posição é uma espera só.
   */
  private endSearchDharma(centerAfter: boolean): void {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const willFly = !!this.map && !reduced && (!!this.selectedCity() || !!this.userLocation() || this.map.getZoom() < 12);
    if (!centerAfter || !willFly) { this.endDharma('search'); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; this.endDharma('search'); } };
    this.map!.once('moveend', finish);
    setTimeout(finish, 1100);
  }

  // ----- offline (última busca + tiles já vistos) -----

  private lastSearchLabel(): string {
    const parts: string[] = [];
    const city = this.selectedCity();
    if (city) parts.push(city.name);
    if (this.searchText().trim()) parts.push(`“${this.searchText().trim()}”`);
    if (this.tab() !== 'todos') parts.push(this.heading().title.replace(/ perto de você$|\?$/, '').toLowerCase());
    return parts.length > 0 ? parts.join(' · ') : 'busca geral';
  }

  private saveLastSearchCache(lots: PublicParkingLotResponse[]): void {
    const payload = (slice: number): LastSearchCache => ({
      at: Date.now(),
      label: this.lastSearchLabel(),
      lots: lots.slice(0, slice),
    });
    try {
      localStorage.setItem('mare.lastSearch.v1', JSON.stringify(payload(150)));
    } catch {
      try {
        localStorage.setItem('mare.lastSearch.v1', JSON.stringify(payload(60)));
      } catch { /* aparelho sem espaço: offline de dados fica sem */ }
    }
    void this.refreshTileCacheCount();
  }

  /** Mostra a última busca salva; false = não há nada salvo. */
  private useLastSearchCache(centerAfter: boolean): boolean {
    let cached: LastSearchCache | null = null;
    try {
      cached = JSON.parse(localStorage.getItem('mare.lastSearch.v1') ?? 'null') as LastSearchCache | null;
    } catch { /* retrato ilegível */ }
    if (!cached || !Array.isArray(cached.lots) || cached.lots.length === 0) return false;
    this.searchSubscription?.unsubscribe();
    this.results.set(cached.lots);
    this.loading.set(false);
    this.hasLoaded.set(true);
    this.error.set(null);
    this.accumulateNeighborhoods(cached.lots);
    const when = new Date(cached.at).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    this.offlineMessage.set(
      `${navigator.onLine ? 'Não consegui atualizar agora' : 'Sem conexão agora'} — mostrando a última busca salva neste aparelho (${cached.label}, ${when}). Preços, vagas e movimento podem ter mudado.`,
    );
    if (centerAfter) this.centerMapOnReference();
    this.endDharma('search');
    if (
      this.pinsVisible() && this.isMobileViewport() && !this.selectedId() &&
      this.displayedResults().length > 0
    ) {
      this.selectedId.set(this.displayedResults()[0].id);
    }
    this.consumePendingResultsScroll();
    return true;
  }

  /** Quantos tiles já vistos o service worker guardou (dataGroup map-tiles). */
  private async refreshTileCacheCount(): Promise<void> {
    if (!('caches' in window)) return;
    try {
      const names = (await caches.keys()).filter(
        (name) => name.includes('map-tiles') && name.endsWith(':cache'),
      );
      let count = 0;
      for (const name of names) {
        count += (await (await caches.open(name)).keys()).length;
      }
      this.tileCacheCount.set(count);
    } catch { /* contagem é só informação */ }
  }

  /** Limpa tiles já vistos + última busca/cidades salvas neste aparelho. */
  async clearOfflineCache(): Promise<void> {
    try {
      localStorage.removeItem('mare.lastSearch.v1');
      localStorage.removeItem('mare.cities.v1');
    } catch { /* segue para os tiles */ }
    if ('caches' in window) {
      try {
        const names = (await caches.keys()).filter(
          (name) => name.includes('map-tiles') && name.endsWith(':cache'),
        );
        for (const name of names) {
          const cache = await caches.open(name);
          // Apaga entrada a entrada (não o cache inteiro): os
          // metadados do ngsw seguem coerentes e ele trata a falta
          // como cache miss na próxima visita.
          for (const request of await cache.keys()) await cache.delete(request);
        }
      } catch { /* limpeza é best-effort */ }
    }
    this.tileCacheCount.set(0);
    this.offlineMessage.set('Cache offline limpo: tiles já vistos e última busca apagados deste aparelho.');
  }

  private recordImpressions(lots: PublicParkingLotResponse[]): void {
    this.metrics.recordImpressions(lots.map((lot) => lot.id));
  }

  private resetVisibleBatch(): void {
    if (this.revealTimer) clearTimeout(this.revealTimer);
    this.revealTimer = null;
    this.loadingMore.set(false);
    this.visibleCount.set(PublicSearch.CARD_BATCH);
  }

  /** Botão "Mostrar mais" (fallback acessível/teclado do sentinela). */
  showMoreResults(): void {
    this.revealNextBatch();
  }

  private observeSentinel(): void {
    this.sentinelObserver?.disconnect();
    this.sentinelObserver = null;
    if (!this.sentinelEl || typeof IntersectionObserver === 'undefined') return;
    this.sentinelObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.revealNextBatch();
      },
      // Folga: revela um pouco antes de a pessoa chegar ao fim.
      { rootMargin: '600px 0px' },
    );
    this.sentinelObserver.observe(this.sentinelEl);
  }

  private revealNextBatch(): void {
    if (!this.hasMoreResults() || this.loadingMore()) return;
    this.loadingMore.set(true);
    // Respiro curto: o indicador aparece e a pintura do lote não
    // disputa com a rolagem em andamento.
    this.revealTimer = setTimeout(() => {
      this.revealTimer = null;
      const from = this.visibleCount();
      this.visibleCount.set(from + PublicSearch.CARD_BATCH);
      this.loadingMore.set(false);
      // Ver mais locais é momento de valor: convite suave a partir do
      // segundo lote, sem travar a lista (o serviço limita a frequência).
      if (this.visibleCount() >= PublicSearch.CARD_BATCH * 2) {
        this.invite.maybe('more');
      }
      if (this.searched()) {
        this.recordImpressions(this.displayedResults().slice(from, this.visibleCount()));
      }
      // Tela alta/lote curto: se o sentinela continua à vista, segue
      // revelando até sair da folga ou acabarem os resultados.
      requestAnimationFrame(() => {
        const el = this.sentinelEl;
        if (!el || !this.hasMoreResults()) return;
        if (el.getBoundingClientRect().top < window.innerHeight + 600) {
          this.revealNextBatch();
        }
      });
    }, 140);
  }

  private consumePendingResultsScroll(): void {
    if (!this.pendingResultsScroll) return;
    this.pendingResultsScroll = false;
    // Espera a lista nova pintar antes de medir/rolar.
    requestAnimationFrame(() => this.scrollToResultsIfNeeded());
  }

  /**
   * Desce até mapa/resultados de forma suave — só se eles ainda não
   * estiverem à vista (no desktop costumam estar; no celular, os
   * filtros ocupam a tela e a rolagem é o que mostra o resultado).
   * Quem prefere movimento reduzido vai direto, sem animação.
   */
  private scrollToResultsIfNeeded(): void {
    const el = this.resultsAnchor?.nativeElement;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const viewport = window.innerHeight || document.documentElement.clientHeight;
    // Já vendo o começo dos resultados: não mexe na rolagem da pessoa.
    if (rect.top >= 0 && rect.top < viewport * 0.55) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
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
    // Diferença, nunca apagar-e-recriar tudo: recriar fechava o
    // popup/card recém-aberto quando o moveend (inclusive o pan
    // automático do popup) recalculava os pinos da área — o clique
    // parecia abrir e sumir, exigindo um segundo clique.
    const groups = this.pinGroups();
    const desired = new Map(groups.singles.map((lot) => [lot.id, lot]));
    const desiredClusters = new Map(groups.clusters.map((cluster) => [cluster.key, cluster]));
    for (const [key, marker] of [...this.clusterMarkerByKey]) {
      if (!desiredClusters.has(key)) {
        marker.remove();
        this.clusterMarkerByKey.delete(key);
      }
    }
    for (const cluster of desiredClusters.values()) {
      if (this.clusterMarkerByKey.has(cluster.key)) continue;
      const count = cluster.lots.length;
      const size = count >= 20 ? 52 : count >= 10 ? 46 : 40;
      const marker = L.marker([cluster.latitude, cluster.longitude], {
        icon: L.divIcon({
          className: 'pin-cluster-wrap',
          html: `<span class="pin-cluster" style="width:${size}px;height:${size}px"><span>${count}</span></span>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
        title: `${count} locais agrupados — toque para aproximar`,
        keyboard: true,
      });
      marker.on('click', () => this.openCluster(cluster));
      marker.addTo(this.markersLayer);
      this.clusterMarkerByKey.set(cluster.key, marker);
    }
    for (const [id, marker] of [...this.markerById]) {
      if (!desired.has(id)) {
        this.suppressPopupCloseSelection = true;
        marker.remove();
        this.suppressPopupCloseSelection = false;
        this.markerById.delete(id);
      }
    }
    for (const lot of desired.values()) {
      if (this.markerById.has(lot.id)) continue;
      const marker = L.marker([lot.latitude, lot.longitude], {
        icon: this.pinIcon(lot),
        title: lot.name,
        keyboard: true,
      });
      // Mini detalhes também no celular, junto do card sobreposto
      // (pedido do Claudio). autoPan desligado: era o pan automático
      // do popup que disparava o moveend e, com a recriação antiga
      // dos pinos, fechava tudo — abrir e sumir. Com autoPan off e
      // pinos por diferença, o popup abre de primeira e fica.
      marker.bindPopup(this.buildPopup(lot), {
        autoPan: false,
        maxWidth: 280,
      });
      marker.on('popupclose', () => {
        // Fechar no × do popup (ou clicando no mapa) fecha o card
        // junto; trocar de pino passa por aqui antes de selecionar o
        // novo, e remover pino fora do recorte não fecha o destaque.
        if (this.suppressPopupCloseSelection) return;
        if (this.selectedId() === lot.id) {
          this.selectedId.set(null);
          this.updatePinSelection();
        }
      });
      marker.on('click', () => this.selectFromMarker(lot));
      marker.addTo(this.markersLayer);
      this.markerById.set(lot.id, marker);
    }
    this.updatePinSelection();
    this.renderUserMarker();
  }

  /** Tocar na bolinha enquadra os locais do grupo (abre ao aproximar). */
  private openCluster(cluster: PinCluster): void {
    if (!this.map) return;
    const bounds = L.latLngBounds(cluster.lots.map((lot) => [lot.latitude, lot.longitude] as [number, number]));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
      const zoom = Math.min(this.map.getZoom() + 2, 17);
      if (reduced) this.map.setView([cluster.latitude, cluster.longitude], zoom);
      else this.map.flyTo([cluster.latitude, cluster.longitude], zoom, { duration: 0.7 });
      return;
    }
    this.map.fitBounds(bounds, { padding: [48, 48], maxZoom: 16, animate: !reduced });
  }

  private pinIcon(lot: PublicParkingLotResponse): L.DivIcon {
    const meta = placeTypeMeta(lot.type);
    const full =
      lot.type === 'parking' && spotsState(lot.availability) === 'full';
    const selected = lot.id === this.selectedId();
    // HTML estático (só classes nossas e a letra do tipo) — nenhum dado
    // do usuário entra aqui.
    return L.divIcon({
      className: 'parking-pin-wrap',
      html: `<span class="parking-pin ${meta.pinClass}${full ? ' is-full' : ''}${selected ? ' is-selected' : ''}"><span>${meta.pinLetter}</span></span>`,
      iconSize: [44, 52],
      iconAnchor: [22, 50],
      popupAnchor: [0, -48],
    });
  }

  /** Atualiza o destaque dos pinos sem recriar marcadores (não fecha o popup aberto). */
  private updatePinSelection(): void {
    for (const lot of this.pinnedResults()) {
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
      const spots =
        spotsState(lot.availability) === 'unknown'
          ? 'Vagas não informadas'
          : spotsState(lot.availability) === 'full'
            ? 'Sem vagas livres agora'
            : `${lot.availability!.availableSpots} de ${lot.availability!.totalSpots} vagas livres`;
      const firstPrice = chipPrices(lot.priceTable)[0];
      const price = firstPrice
        ? ` · ${firstPrice.label} ${this.formatMoney(firstPrice.value)}`
        : ' · Preço não informado';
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

    // Selo do catálogo (Cardápio/Serviços/Produtos · N itens), como no card.
    if (lot.type !== 'parking' && lot.hasMenu) {
      const menu = document.createElement('p');
      menu.className = 'popup-menu';
      menu.textContent =
        lot.menuItemCount > 0
          ? `${menuLabel(lot.type)} · ${lot.menuItemCount} ${lot.menuItemCount === 1 ? 'item' : 'itens'}`
          : menuLabel(lot.type);
      container.appendChild(menu);
    }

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
    // Marcador existente só desliza para a leitura nova — recriar a
    // cada GPS fazia o ponto piscar.
    if (this.userMarker) {
      this.userMarker.setLatLng([location.latitude, location.longitude]);
      this.startCompass();
      this.applyHeadingToMarker();
      return;
    }
    this.userMarker = L.marker([location.latitude, location.longitude], {
      icon: L.divIcon({
        className: 'user-location-wrap',
        // Seta de rumo (gira com a bússola/GPS) + ponto da posição,
        // igual ao marcador da rota no detalhe.
        html: '<span class="user-heading"><span class="user-heading-arrow"></span><span class="user-location-dot"></span></span>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      }),
      title: 'Você está aqui',
      interactive: false,
    }).addTo(this.map);
    this.startCompass();
    this.applyHeadingToMarker();
  }

  // ----- expandir mapa + bússola (mesmo padrão do detalhe) -----

  toggleMapExpanded(): void {
    this.setMapExpanded(!this.mapExpanded());
  }

  private setMapExpanded(expanded: boolean): void {
    const wrap = this.mapWrapEl?.nativeElement;
    if (expanded && wrap && !this.mapPlaceholder) {
      // Ancestrais com overflow/transform/sticky podem prender ou
      // clipar um position:fixed no celular e a tela expandida abre
      // em branco (foi o defeito do detalhe). Expandido, o mapa mora
      // direto no body; ao recolher, volta pro lugar exato.
      this.mapPlaceholder = document.createComment('map-wrap');
      wrap.parentNode?.insertBefore(this.mapPlaceholder, wrap);
      document.body.appendChild(wrap);
    } else if (!expanded && wrap && this.mapPlaceholder) {
      this.mapPlaceholder.parentNode?.insertBefore(wrap, this.mapPlaceholder);
      this.mapPlaceholder.remove();
      this.mapPlaceholder = null;
    }
    this.mapExpanded.set(expanded);
    document.body.style.overflow = expanded ? 'hidden' : '';
    // Recalcular depois que o layout novo assentou (classe + portal),
    // preservando centro/zoom — sem isso o Leaflet mantém a área de
    // tiles do tamanho antigo e o resto fica em branco. Pinos do
    // recorte acompanham o novo tamanho.
    const center = this.map?.getCenter();
    const zoom = this.map?.getZoom();
    const refresh = () => {
      if (!this.map || this.destroyed) return;
      this.map.invalidateSize();
      if (center && zoom !== undefined) {
        this.map.setView(center, zoom, { animate: false });
      }
      this.scheduleViewportUpdate();
    };
    requestAnimationFrame(() => requestAnimationFrame(refresh));
    setTimeout(refresh, 350);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.civilAlertsOpen()) {
      this.closeCivilAlerts();
    } else if (this.mapExpanded()) {
      this.setMapExpanded(false);
    }
  }

  /** Gira a seta do marcador para o rumo atual (ou esconde sem rumo). */
  private applyHeadingToMarker(): void {
    const arrow = this.userMarker
      ?.getElement()
      ?.querySelector<HTMLElement>('.user-heading-arrow');
    if (!arrow) return;
    const heading = this.headingDeg();
    if (heading === null || !this.headingMode()) {
      arrow.style.opacity = '0';
      return;
    }
    arrow.style.opacity = '1';
    arrow.style.transform = `rotate(${heading}deg)`;
  }

  /**
   * Novo rumo (sensor ou GPS): ignora tremida menor que 3° para a
   * seta não ficar girando à toa com a pessoa parada.
   */
  private updateHeading(degrees: number): void {
    if (!Number.isFinite(degrees)) return;
    const normalized = ((degrees % 360) + 360) % 360;
    const current = this.headingDeg();
    if (current !== null) {
      const diff = Math.abs(normalized - current) % 360;
      if (Math.min(diff, 360 - diff) < 3) return;
    }
    this.headingDeg.set(Math.round(normalized));
    this.applyHeadingToMarker();
  }

  /** Rumo do GPS só vale em movimento (parado ele vem nulo/errado). */
  private captureGpsHeading(position: GeolocationPosition): void {
    const { heading, speed } = position.coords;
    if (
      typeof heading === 'number' &&
      Number.isFinite(heading) &&
      typeof speed === 'number' &&
      speed > 0.5
    ) {
      this.updateHeading(heading);
    }
  }

  /** Botão bússola: alterna seguir rumo / norte pra cima. */
  toggleHeadingMode(): void {
    void this.requestOrientationPermission();
    this.headingMode.update((on) => !on);
    this.applyHeadingToMarker();
  }

  /**
   * iOS 13+: o sensor de orientação só libera com permissão pedida
   * num gesto do usuário. Sem permissão/sensor, a bússola usa só o
   * rumo do GPS em movimento — sem erro na tela.
   */
  private async requestOrientationPermission(): Promise<void> {
    const orientation = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<string>;
        })
      | undefined;
    if (!orientation?.requestPermission) return;
    try {
      await orientation.requestPermission();
    } catch {
      // Negou: segue só com o GPS.
    }
  }

  private startCompass(): void {
    if (this.orientationListening || typeof window === 'undefined') return;
    this.orientationHandler = (event: DeviceOrientationEvent) => {
      if (this.destroyed) return;
      const webkitHeading = (
        event as DeviceOrientationEvent & { webkitCompassHeading?: number }
      ).webkitCompassHeading;
      if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        this.updateHeading(webkitHeading);
        return;
      }
      // alpha só vira rumo se for absoluto (referenciado ao norte);
      // alpha relativo giraria para qualquer lado.
      if (event.absolute && typeof event.alpha === 'number') {
        const screenAngle = window.screen?.orientation?.angle ?? 0;
        this.updateHeading(360 - event.alpha + screenAngle);
      }
    };
    // Android expõe o evento absoluto; iOS usa o comum com
    // webkitCompassHeading. Escuta os dois, o handler filtra.
    window.addEventListener('deviceorientationabsolute', this.orientationHandler);
    window.addEventListener('deviceorientation', this.orientationHandler);
    this.orientationListening = true;
  }

  private stopCompass(): void {
    if (this.orientationHandler) {
      window.removeEventListener('deviceorientationabsolute', this.orientationHandler);
      window.removeEventListener('deviceorientation', this.orientationHandler);
    }
    this.orientationHandler = null;
    this.orientationListening = false;
    this.headingDeg.set(null);
  }

  private formatMoney(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
