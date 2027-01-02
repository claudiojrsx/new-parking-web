import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { Subscription } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error';
import { PublicParkingService } from '../../core/public-parking.service';
import { MetricsService } from '../../core/metrics.service';
import { DriveTimeResponse, RouteResponse, RouteStep, TrafficService, UserPosition } from '../../core/traffic.service';
import {
  RouteGeometry,
  advanceStepIndex,
  buildRouteGeometry,
  distanceToStepMeters,
  formatDistanceMeters,
  initialStepIndex,
  offRouteDecision,
  projectOnRoute,
} from './route-guidance';
import {
  HeadingSource,
  NavigationFilter,
  destinationPoint,
  shortestDeltaDeg,
  targetZoomForSpeed,
} from './navigation-filter';
import { ParkingLotEventType } from '../../shared/models';
import { PublicParkingLotResponse } from '../../shared/models';
import { AmenityChips } from '../../shared/amenities';
import { OpeningBadge } from '../../shared/opening-badge';
import { DAY_NAMES, WEEK_ORDER, openingDayLabel, todayInSaoPaulo } from '../../shared/opening-hours';
import { PhotoCarousel } from '../../shared/photo-carousel';
import { RatingStars } from '../../shared/rating-stars';
import { FavoriteButton } from '../../shared/favorite-button';
import { VerifiedBadge } from '../../shared/approval';
import {
  LiveStatusChip,
  PlaceTags,
  PlaceTypeBadge,
  placeTypeMeta,
  priceLevelLabel,
} from '../../shared/place-type';
import { formatPostalCode, postalCodeDigits } from '../../shared/postal-code';
import { ReviewsSection } from './reviews-section';
import { MenuSection } from './menu-section';
import { CameraSection } from './camera-section';
import { CouponSection } from './coupon-section';
import { EventSection } from './event-section';
import { ReservationSection } from './reservation-section';
import { StudioBookingSection } from './studio-booking-section';
import { WeatherSection } from './weather-section';
import { RouteGuidanceCard } from './route-guidance-card';
import { knownPrices, spotsState } from '../../shared/parking-info';

type DetailState = 'loading' | 'ready' | 'not-found' | 'error';

/**
 * Página pública compartilhável de um local (/local/:id; o alias legado
 * /estacionamento/:id abre a mesma página), sem login: galeria de fotos,
 * aberto agora, horários da semana e ações (como chegar, WhatsApp, ligar,
 * compartilhar). Estacionamento mostra preços e vagas; os demais tipos
 * mostram descrição, tags, faixa de preço e movimento agora.
 */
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
    return 'O navegador dentro do app bloqueou a localização. Abra a Maré no Safari ou no Chrome e toque em "Como chegar" — ou use o "Abrir no Maps" para traçar a rota.';
  }
  if (isIOSDevice()) {
    return 'A localização está bloqueada para a Maré neste iPhone. Toque em "aA" na barra do Safari > Ajustes do Site > Localização > Permitir (e confira Ajustes > Privacidade e Segurança > Serviços de Localização > Sites do Safari). Depois toque em "Como chegar" de novo — ou use o "Abrir no Maps" para traçar a rota.';
  }
  return 'Você não autorizou a localização. Sem problema: use o "Abrir no Maps" para traçar a rota.';
}

@Component({
  selector: 'app-parking-detail',
  imports: [RouterLink, PhotoCarousel, OpeningBadge, AmenityChips, RatingStars, ReviewsSection, FavoriteButton, PlaceTypeBadge, LiveStatusChip, PlaceTags, MenuSection, CameraSection, CouponSection, EventSection, ReservationSection, StudioBookingSection, VerifiedBadge, WeatherSection, RouteGuidanceCard],
  templateUrl: './parking-detail.html',
  styleUrl: './parking-detail.css',
})
export class ParkingDetail implements OnInit, OnDestroy {
  private readonly publicParking = inject(PublicParkingService);
  private readonly metrics = inject(MetricsService);
  private readonly traffic = inject(TrafficService);
  private readonly route = inject(ActivatedRoute);
  private readonly title = inject(Title);

  private readonly mapEl = viewChild<ElementRef<HTMLDivElement>>('mapEl');
  private readonly mapWrapEl = viewChild<ElementRef<HTMLDivElement>>('mapWrap');
  /** Lugar original do mapa enquanto expandido (ele vai pro body). */
  private mapPlaceholder: Comment | null = null;
  private map: L.Map | null = null;
  private subscription: Subscription | null = null;
  private driveTimeSubscription: Subscription | null = null;
  private routeSubscription: Subscription | null = null;
  private trafficSubscription: Subscription | null = null;
  private trafficFlowLayer: L.TileLayer | null = null;
  private trafficIncidentsLayer: L.TileLayer | null = null;
  private routeLine: L.Polyline | null = null;
  private routeCasing: L.Polyline | null = null;
  private userMarker: L.Marker | null = null;
  private watchId: number | null = null;
  /** Geometria da rota ativa (projeção/avanço/fora-da-rota). */
  private routeGeometry: RouteGeometry | null = null;
  /** Quando a rota atual foi buscada (freio do recálculo). */
  private lastRouteFetchAt = 0;
  /** Desde quando está fora da linha (null = dentro dela). */
  private offRouteSince: number | null = null;
  private recalcNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  private orientationHandler: ((event: DeviceOrientationEvent) => void) | null = null;
  /** Animação do bearing do mapa (rAF); null = parado. */
  private bearingFrame: number | null = null;
  private orientationListening = false;
  /** Filtro de navegação: posição/rumo suavizados, snap e histerese. */
  private readonly navigation = new NavigationFilter();
  /** Posição exibida (snapada/interpolada) do marcador. */
  private displayPosition: UserPosition | null = null;
  private cameraFrame: number | null = null;
  private lastGpsAt = 0;
  private gpsWatchdog: ReturnType<typeof setInterval> | null = null;
  /** Zoom manual recente pausa o zoom adaptativo por velocidade. */
  private manualZoomUntil = 0;
  private programmaticZoom = false;
  private destroyed = false;
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  readonly state = signal<DetailState>('loading');
  readonly lot = signal<PublicParkingLotResponse | null>(null);
  readonly error = signal<string | null>(null);
  readonly linkCopied = signal(false);
  /**
   * Tempo de carro agora (TomTom via API), perto do "Como chegar".
   * Null = não mostra nada: trânsito desligado no backend, sem
   * posição conhecida/permitida ou falha na consulta.
   */
  readonly driveTime = signal<DriveTimeResponse | null>(null);
  /**
   * Rota dentro da Maré: linha no mapa + tempo/distância +
   * acompanhamento da posição + passo a passo das manobras
   * (cartão da próxima manobra e lista expansível no mapa, avanço
   * automático e recálculo ao sair da rota). Sem voz nesta versão —
   * quem quiser voz usa o "Abrir no Maps".
   */
  readonly routeState = signal<'idle' | 'loading' | 'active' | 'error'>('idle');
  readonly routeInfo = signal<RouteResponse | null>(null);
  readonly routeError = signal<string | null>(null);
  /** Posição atual durante a rota (distância até a próxima manobra). */
  readonly currentPosition = signal<UserPosition | null>(null);
  /** Quanto já andou na rota (m, escala dos passos); null sem rota. */
  readonly routeAlongMeters = signal<number | null>(null);
  /** Índice da próxima manobra no passo a passo. */
  readonly currentStepIndex = signal(0);
  /** Recalculando por ter saído da rota (aviso no cartão). */
  readonly recalculating = signal(false);
  /** Recálculo falhou: segue a rota atual, aviso passageiro. */
  readonly recalcNotice = signal<string | null>(null);

  /**
   * Passos válidos da rota ativa; vazio = fonte sem instruções
   * (steps null) e o cartão/lista somem, a linha continua.
   */
  readonly routeSteps = computed<RouteStep[]>(() => {
    const steps = this.routeInfo()?.steps;
    if (!Array.isArray(steps)) return [];
    return steps.filter(
      (step) =>
        step && typeof step.instruction === 'string' && step.instruction.trim(),
    );
  });
  /** Próxima manobra do cartão; null sem passo a passo. */
  readonly nextStep = computed<RouteStep | null>(() => {
    const steps = this.routeSteps();
    return steps[this.currentStepIndex()] ?? null;
  });
  /** Distância em linha reta até o local, atualizada ao se mover. */
  readonly remainingKm = signal<number | null>(null);
  readonly arrived = signal(false);
  /** Mapa seguindo a pessoa; arrastar o mapa pausa até recentralizar. */
  readonly following = signal(true);
  /**
   * Bússola da rota: rumo atual em graus (0 = norte), do sensor de
   * orientação do aparelho ou do rumo do GPS em movimento. Null =
   * sem sensor/sem movimento, e nada gira à toa. Durante a rota o
   * mapa gira com o rumo (heading-up, bearing do fork
   * leaflet-rotate-map — dentro do Leaflet, tiles acompanham); a
   * agulha da bússola aponta o norte verdadeiro e, ao encerrar a
   * rota, o mapa volta ao norte pra cima.
   */
  readonly headingDeg = signal<number | null>(null);
  /** Seguir rumo ligado (seta visível) ou norte pra cima (seta some). */
  readonly headingMode = signal(true);
  /** De onde vem o rumo agora: GPS/rota em movimento, bússola parado. */
  readonly headingSource = signal<HeadingSource | null>(null);
  /** Aviso discreto de GPS fraco/perdido (última posição mantida). */
  readonly gpsNotice = signal<string | null>(null);
  /** Mini-mapa expandido em tela cheia (mesmo mapa, rota/bússola intactas). */
  readonly mapExpanded = signal(false);
  /** Trânsito TomTom no mapa do detalhe, igual ao da home. */
  readonly trafficAvailable = signal(false);
  readonly trafficOn = signal(false);
  readonly canShare = typeof navigator !== 'undefined' && 'share' in navigator;

  /** Selo/rótulo do tipo do local carregado. */
  readonly typeMeta = computed(() => placeTypeMeta(this.lot()?.type));
  /** Faixa de preço "$"–"$$$$" (os demais tipos); null = não informada. */
  readonly priceLevel = computed(() => priceLevelLabel(this.lot()?.priceLevel));
  /** CEP "00000-000" junto ao endereço; null = não informado. */
  readonly postalCodeLabel = computed(() => {
    const postalCode = this.lot()?.postalCode?.trim();
    if (!postalCode) return null;
    // A API já normaliza; formatar de novo só protege exibição legada.
    return postalCodeDigits(postalCode).length === 8
      ? formatPostalCode(postalCode)
      : postalCode;
  });

  /**
   * Endereço enxuto: o cadastro costuma trazer bairro/cidade/CEP dentro do
   * próprio endereço, então só acrescenta o que ainda não aparece nele —
   * nada de "Jardim Rio Branco · Jardim Rio Branco · CEP" repetido.
   */
  readonly addressLabel = computed(() => {
    const lot = this.lot();
    if (!lot) return '';
    const normalize = (value: string) =>
      value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const parts = [lot.address.trim()];
    const seen = normalize(lot.address);
    const neighborhood = lot.neighborhood?.trim();
    if (neighborhood && !seen.includes(normalize(neighborhood))) {
      parts.push(neighborhood);
    }
    const cep = this.postalCodeLabel();
    if (cep && !seen.includes(normalize(cep))) {
      parts.push(`CEP ${cep}`);
    }
    return parts.filter(Boolean).join(' · ');
  });

  /** Horários da semana (segunda a domingo) com o dia de hoje marcado. */
  readonly weekHours = computed(() => {
    const lot = this.lot();
    if (!lot || lot.weeklyHours.length === 0) return [];
    const byDay = new Map(lot.weeklyHours.map((hour) => [hour.dayOfWeek, hour]));
    const today = todayInSaoPaulo();
    return WEEK_ORDER.map((day) => {
      const entry = byDay.get(day);
      return {
        day,
        name: DAY_NAMES[day],
        label: entry ? openingDayLabel(entry) : 'Fechado',
        isToday: day === today,
      };
    });
  });

  constructor() {
    // O mini-mapa nasce quando o detalhe carrega e o elemento entra no DOM.
    effect(() => {
      const element = this.mapEl()?.nativeElement;
      const lot = this.lot();
      if (element && lot && !this.map) this.initMap(element, lot);
    });
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.state.set('not-found');
      return;
    }
    this.load(id);
    this.initTraffic();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.subscription?.unsubscribe();
    this.driveTimeSubscription?.unsubscribe();
    this.stopWatching();
    this.stopCompass();
    this.routeSubscription?.unsubscribe();
    this.trafficSubscription?.unsubscribe();
    this.setMapExpanded(false);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    if (this.recalcNoticeTimer) clearTimeout(this.recalcNoticeTimer);
    if (this.gpsWatchdog) clearInterval(this.gpsWatchdog);
    if (this.cameraFrame !== null) cancelAnimationFrame(this.cameraFrame);
    if (this.bearingFrame !== null) cancelAnimationFrame(this.bearingFrame);
    this.map?.remove();
    this.map = null;
  }

  retry(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) this.load(id);
  }

  private load(id: string): void {
    this.state.set('loading');
    this.error.set(null);
    this.subscription?.unsubscribe();
    this.subscription = this.publicParking.getById(id).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        this.state.set('ready');
        // Métrica: detalhe aberto (deduplicado por sessão; o dono logado
        // não conta nos próprios locais).
        this.metrics.recordDetailView(lot.id);
        this.title.setTitle(`${lot.name} · Maré`);
        this.loadDriveTime(lot);
      },
      error: (err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.state.set('not-found');
          this.title.setTitle('Local não encontrado · Maré');
          return;
        }
        this.state.set('error');
        this.error.set(
          apiErrorMessage(err, 'Não foi possível carregar o local agora.'),
        );
      },
    });
  }

  /**
   * "X min de carro agora" — só se o trânsito estiver ligado no
   * backend E já houver posição da pessoa: a conhecida desta sessão
   * (ex.: vinda da busca) ou geolocalização JÁ permitida antes.
   * Nunca pede permissão só para isso; sem posição ou com qualquer
   * falha, nada aparece.
   */
  private loadDriveTime(lot: PublicParkingLotResponse): void {
    this.driveTime.set(null);
    this.driveTimeSubscription?.unsubscribe();
    this.driveTimeSubscription = this.traffic.isEnabled().subscribe({
      next: (enabled) => {
        if (!enabled || this.destroyed) return;
        void this.knownOrPermittedPosition().then((from) => {
          if (!from || this.destroyed || this.lot()?.id !== lot.id) return;
          this.driveTimeSubscription = this.traffic
            .driveTime(from, { latitude: lot.latitude, longitude: lot.longitude })
            .subscribe({
              next: (result) => {
                if (this.destroyed || this.lot()?.id !== lot.id) return;
                if (Number.isFinite(result?.minutes) && result.minutes >= 0) {
                  this.driveTime.set(result);
                }
              },
              error: () => {
                // Falha = nada aparece, sem erro na tela.
              },
            });
        });
      },
      error: () => {
        // Sem trânsito no backend: nada aparece.
      },
    });
  }

  /**
   * Posição sem incomodar: a da sessão ou, se a permissão de
   * geolocalização já estiver concedida, a atual. Permissão ainda
   * não pedida ("prompt") ou negada = null, sem abrir pedido.
   */
  private async knownOrPermittedPosition(): Promise<UserPosition | null> {
    const known = this.traffic.lastKnownPosition();
    if (known) return known;
    if (!navigator.geolocation || !navigator.permissions?.query) return null;
    try {
      const status = await navigator.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      if (status.state !== 'granted') return null;
    } catch {
      return null;
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const from = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          };
          this.traffic.rememberPosition(from);
          resolve(from);
        },
        () => resolve(null),
        { timeout: 8000, maximumAge: 300000 },
      );
    });
  }

  /** "24 min de carro agora" (ou "1 h 05 min de carro agora"). */
  driveTimeLabel(result: DriveTimeResponse): string {
    const minutes = Math.max(1, Math.round(result.minutes));
    if (minutes < 60) return `${minutes} min de carro agora`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0
      ? `${hours} h de carro agora`
      : `${hours} h ${String(rest).padStart(2, '0')} min de carro agora`;
  }

  /** "+8 min de atraso" quando o trânsito atrasa de verdade. */
  driveDelayLabel(result: DriveTimeResponse): string | null {
    const delay = result.delayMinutes;
    if (typeof delay !== 'number' || !Number.isFinite(delay)) return null;
    const rounded = Math.round(delay);
    return rounded >= 1 ? `+${rounded} min de atraso` : null;
  }

  /** Distância do trajeto ("6,2 km" / "450 m"); null se não vier. */
  driveDistanceLabel(result: DriveTimeResponse): string | null {
    const km = result.distanceKm;
    if (typeof km !== 'number' || !Number.isFinite(km) || km <= 0) return null;
    if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
    return `${km.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  }

  // ----- rota dentro da Maré -----

  /**
   * "Como chegar" sem sair da Maré: pede a posição (clique explícito,
   * então o pedido de permissão é esperado), traça a rota via API
   * (TomTom no servidor) e desenha no mapa do detalhe, acompanhando
   * o deslocamento. Negou a localização ou a rota falhou: mensagem
   * honesta e o "Abrir no Maps" continua ali.
   */
  startRoute(): void {
    const lot = this.lot();
    if (!lot || this.routeState() === 'loading') return;
    if (this.routeState() === 'active') {
      this.scrollToMap();
      return;
    }
    this.trackClick('directionsClick');
    // Localização primeiro: pedir o sensor de orientação junto faz
    // os dois pedidos competirem no iPhone e a localização pode ser
    // negada. A bússola pede depois, com a posição já na mão; se o
    // iOS recusar fora do gesto, o rumo do GPS em movimento assume.
    this.routeError.set(null);
    if (!navigator.geolocation) {
      this.routeState.set('error');
      this.routeError.set(
        'Este aparelho não informou a localização. Use o "Abrir no Maps" para traçar a rota.',
      );
      return;
    }
    this.routeState.set('loading');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (this.destroyed) return;
        const from = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        this.traffic.rememberPosition(from);
        void this.requestOrientationPermission();
        this.fetchRoute(lot, from);
      },
      (error) => {
        if (this.destroyed) return;
        this.routeState.set('error');
        this.routeError.set(
          error.code === error.PERMISSION_DENIED
            ? locationDeniedMessage()
            : 'Não consegui obter sua localização agora. Tente de novo ou use o "Abrir no Maps".',
        );
      },
      { timeout: 12000, maximumAge: 60000, enableHighAccuracy: true },
    );
  }

  /**
   * Busca a rota (inicial ou recálculo por saída da linha). No
   * recálculo a rota atual continua na tela até a nova chegar — se
   * falhar, segue a antiga com aviso passageiro, sem derrubar o
   * acompanhamento. O freio de 30 s conta de cada busca.
   */
  private fetchRoute(
    lot: PublicParkingLotResponse,
    from: UserPosition,
    recalculating = false,
  ): void {
    this.lastRouteFetchAt = Date.now();
    this.routeSubscription?.unsubscribe();
    this.routeSubscription = this.traffic
      .route(from, { latitude: lot.latitude, longitude: lot.longitude })
      .subscribe({
        next: (route) => {
          if (this.destroyed || this.lot()?.id !== lot.id) return;
          const points = (route?.points ?? []).filter(
            (point) =>
              Array.isArray(point) &&
              Number.isFinite(point[0]) &&
              Number.isFinite(point[1]),
          ) as [number, number][];
          if (points.length < 2) {
            this.onRouteFetchFailed(recalculating, true);
            return;
          }
          this.routeInfo.set({ ...route, points });
          this.driveTime.set(route);
          this.routeState.set('active');
          this.arrived.set(false);
          this.currentPosition.set(from);
          this.routeGeometry = buildRouteGeometry(
            from,
            points,
            { latitude: lot.latitude, longitude: lot.longitude },
            route.distanceKm,
          );
          this.routeAlongMeters.set(
            projectOnRoute(this.routeGeometry, from).alongMeters,
          );
          this.currentStepIndex.set(initialStepIndex(this.routeSteps()));
          this.offRouteSince = null;
          this.recalculating.set(false);
          this.recalcNotice.set(null);
          if (!recalculating) {
            this.following.set(true);
            this.navigation.reset();
            this.displayPosition = from;
            this.gpsNotice.set(null);
            this.manualZoomUntil = 0;
          }
          // Recálculo não enquadra a rota inteira de novo: quem está
          // dirigindo continua vendo onde está (seguindo a posição).
          this.drawRoute(lot, from, points, !recalculating);
          if (!recalculating) {
            this.watchPosition(lot);
            this.startCompass();
            this.scrollToMap();
          }
        },
        error: () => {
          if (this.destroyed) return;
          this.onRouteFetchFailed(recalculating);
        },
      });
  }

  private onRouteFetchFailed(recalculating: boolean, emptyPoints = false): void {
    if (recalculating && this.routeState() === 'active') {
      this.recalculating.set(false);
      this.offRouteSince = null;
      this.recalcNotice.set(
        'Não consegui recalcular agora — seguindo a rota atual.',
      );
      if (this.recalcNoticeTimer) clearTimeout(this.recalcNoticeTimer);
      this.recalcNoticeTimer = setTimeout(
        () => this.recalcNotice.set(null),
        8000,
      );
      return;
    }
    this.routeState.set('error');
    this.routeError.set(
      emptyPoints
        ? 'Não consegui traçar a rota agora. Use o "Abrir no Maps" ou tente de novo em instantes.'
        : 'Rota indisponível no momento. Use o "Abrir no Maps" ou tente de novo em instantes.',
    );
  }

  /** Saiu da linha por alguns segundos: busca rota nova daqui. */
  private recalculateRoute(
    lot: PublicParkingLotResponse,
    from: UserPosition,
  ): void {
    this.recalculating.set(true);
    this.recalcNotice.set(null);
    this.fetchRoute(lot, from, true);
  }

  private drawRoute(
    lot: PublicParkingLotResponse,
    from: UserPosition,
    points: [number, number][],
    fitBounds = true,
  ): void {
    if (!this.map) return;
    this.clearRouteLayers();
    const latLngs: L.LatLngExpression[] = [
      [from.latitude, from.longitude],
      ...points,
      [lot.latitude, lot.longitude],
    ];
    this.routeCasing = L.polyline(latLngs, {
      color: '#ffffff',
      weight: 9,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(this.map);
    this.routeLine = L.polyline(latLngs, {
      color: '#0e7490',
      weight: 5,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(this.map);
    this.placeUserMarker(from);
    this.updateRemaining(lot, from);
    if (fitBounds) {
      this.map.fitBounds(L.latLngBounds(latLngs), { padding: [36, 36] });
    } else if (this.following()) {
      this.animateCamera(this.displayPosition ?? from, this.navigation.current()?.speedMps ?? 0);
    }
  }

  private placeUserMarker(position: UserPosition): void {
    if (!this.map) return;
    const latLng: L.LatLngExpression = [position.latitude, position.longitude];
    if (this.userMarker) {
      this.userMarker.setLatLng(latLng);
      return;
    }
    this.userMarker = L.marker(latLng, {
      title: 'Você está aqui',
      icon: L.divIcon({
        className: 'user-location-wrap',
        // Seta de rumo (gira com a bússola/GPS) + ponto da posição.
        html: '<span class="user-heading"><span class="user-heading-arrow"></span><span class="user-location-dot"></span></span>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      }),
    }).addTo(this.map);
    this.applyHeadingToMarker();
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
    // Com o mapa girado (heading-up), a seta aponta pra cima da
    // tela: rumo + bearing do mapa (bearing = -rumo).
    const bearing = this.map?.getBearing() ?? 0;
    arrow.style.transform = `rotate(${heading + bearing}deg)`;
  }

  /**
   * Estado do filtro de navegação na tela: rumo suavizado (GPS/rota
   * em movimento, bússola só parado) + fonte para o rótulo.
   */
  private applyNavigationHeading(): void {
    const state = this.navigation.current();
    if (!state) return;
    this.headingDeg.set(
      state.headingDeg === null ? null : Math.round(state.headingDeg),
    );
    this.headingSource.set(state.headingSource);
    this.applyHeadingToMarker();
    this.applyMapBearing();
  }

  /**
   * Câmera de navegação: marcador interpolado e centro à frente do
   * rumo (marcador abaixo do centro, mais rua visível), zoom por
   * velocidade sem brigar com zoom manual recente. Arrastar pausa
   * (following=false) e aí só o marcador se move.
   */
  private animateCamera(target: UserPosition, speedMps: number): void {
    if (!this.map) return;
    const map = this.map;
    const fromDisplay = this.displayPosition ?? target;
    const heading = this.headingDeg();
    let centerTarget = target;
    if (this.following() && heading !== null) {
      const size = map.getSize();
      const metersPerPixel =
        (156543.03392 * Math.cos((target.latitude * Math.PI) / 180)) /
        Math.pow(2, map.getZoom());
      const aheadMeters =
        size.y * 0.18 * metersPerPixel * Math.min(1, 0.35 + speedMps / 10);
      centerTarget = destinationPoint(target, heading, aheadMeters);
    }
    const fromCenter = map.getCenter();
    const start = performance.now();
    const duration = 750;
    if (this.cameraFrame !== null) cancelAnimationFrame(this.cameraFrame);
    const step = (now: number) => {
      if (!this.map || this.destroyed) { this.cameraFrame = null; return; }
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 2);
      const display: UserPosition = {
        latitude: fromDisplay.latitude + (target.latitude - fromDisplay.latitude) * eased,
        longitude: fromDisplay.longitude + (target.longitude - fromDisplay.longitude) * eased,
      };
      this.displayPosition = display;
      this.placeUserMarker(display);
      if (this.following()) {
        this.map.setView(
          [
            fromCenter.lat + (centerTarget.latitude - fromCenter.lat) * eased,
            fromCenter.lng + (centerTarget.longitude - fromCenter.lng) * eased,
          ],
          this.map.getZoom(),
          { animate: false },
        );
      }
      this.cameraFrame = t < 1 ? requestAnimationFrame(step) : null;
    };
    this.cameraFrame = requestAnimationFrame(step);
    this.applyAdaptiveZoom(speedMps);
  }

  private applyAdaptiveZoom(speedMps: number): void {
    if (!this.map || !this.following() || Date.now() < this.manualZoomUntil) return;
    const target = targetZoomForSpeed(speedMps);
    if (Math.abs(target - this.map.getZoom()) < 0.5) return;
    this.programmaticZoom = true;
    this.map.setZoom(target, { animate: true });
    setTimeout(() => { this.programmaticZoom = false; }, 600);
  }

  /**
   * Gira o mapa para o rumo ficar pra cima (heading-up) durante a
   * rota; fora dela ou com a bússola desligada, norte pra cima.
   * Animação curta pelo caminho angular mais curto, sem salto no
   * 359°→0°. setBearing do fork carrega os tiles da área girada —
   * nada de girar contêiner via CSS (quebrou em 01/01/2027).
   */
  private applyMapBearing(): void {
    if (!this.map) return;
    const heading = this.headingDeg();
    const target =
      this.routeState() === 'active' && this.headingMode() && heading !== null
        ? -heading
        : 0;
    const from = this.map.getBearing();
    const delta = shortestDeltaDeg(from, target);
    // Histerese: tremida de poucos graus não gira o mapa; voltar ao
    // norte (target 0) sempre completa.
    if (Math.abs(delta) < (target === 0 ? 0.5 : 2)) return;
    if (this.bearingFrame !== null) cancelAnimationFrame(this.bearingFrame);
    const start = performance.now();
    const duration = Math.min(900, Math.max(320, Math.abs(delta) * 9));
    const step = (now: number) => {
      if (!this.map || this.destroyed) {
        this.bearingFrame = null;
        return;
      }
      const t = Math.min(1, (now - start) / duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      this.map.setBearing(from + delta * eased);
      this.applyHeadingToMarker();
      this.bearingFrame = t < 1 ? requestAnimationFrame(step) : null;
    };
    this.bearingFrame = requestAnimationFrame(step);
  }

  /** Botão bússola: alterna seguir rumo / norte pra cima. */
  toggleHeadingMode(): void {
    void this.requestOrientationPermission();
    this.headingMode.update((on) => !on);
    this.applyHeadingToMarker();
    this.applyMapBearing();
  }

  /** "Rumo NE" a partir dos graus; null sem rumo conhecido. */
  headingLabel(): string | null {
    const heading = this.headingDeg();
    if (heading === null) return null;
    const points = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
    const source = this.headingSource();
    const sourceLabel =
      source === 'route' ? ' · via' : source === 'gps' ? ' · GPS' : source === 'compass' ? ' · bússola' : '';
    return `Rumo ${points[Math.round(heading / 45) % 8]}${sourceLabel}`;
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
      if (this.destroyed || this.routeState() !== 'active') return;
      const webkitHeading = (
        event as DeviceOrientationEvent & { webkitCompassHeading?: number }
      ).webkitCompassHeading;
      if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        // Bússola só orienta parado (filtro ignora em movimento e
        // aplica histerese); em movimento manda o deslocamento.
        if (this.navigation.updateCompass(webkitHeading, Date.now())) {
          this.applyNavigationHeading();
        }
        return;
      }
      // alpha só vira rumo se for absoluto (referenciado ao norte);
      // alpha relativo giraria para qualquer lado.
      if (event.absolute && typeof event.alpha === 'number') {
        const screenAngle = window.screen?.orientation?.angle ?? 0;
        if (
          this.navigation.updateCompass(360 - event.alpha + screenAngle, Date.now())
        ) {
          this.applyNavigationHeading();
        }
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
    this.headingSource.set(null);
    // Saiu da rota: mapa volta ao norte pra cima.
    this.applyMapBearing();
  }

  private watchPosition(lot: PublicParkingLotResponse): void {
    this.stopWatching();
    if (!navigator.geolocation) return;
    this.lastGpsAt = Date.now();
    // Vigia do sinal: sem leitura nova, avisa discreto e mantém a
    // última posição; quando voltar, retoma sozinho.
    if (this.gpsWatchdog) clearInterval(this.gpsWatchdog);
    this.gpsWatchdog = setInterval(() => {
      if (this.destroyed || this.routeState() !== 'active') return;
      if (Date.now() - this.lastGpsAt > 12000) {
        this.gpsNotice.set('Sinal de GPS fraco — mostrando sua última posição.');
      }
    }, 4000);
    this.watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (this.destroyed || this.routeState() !== 'active') return;
        const raw = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        const accuracy =
          typeof position.coords.accuracy === 'number' &&
          Number.isFinite(position.coords.accuracy)
            ? position.coords.accuracy
            : null;
        // Snap: perto da linha, marcador na via e rumo do trecho;
        // longe, posição livre e recálculo pela regra sustentada.
        let routeBearing: number | null = null;
        let snapped: UserPosition | null = null;
        if (this.routeGeometry) {
          const projection = projectOnRoute(this.routeGeometry, raw);
          const snapThreshold = Math.min(40, Math.max(18, accuracy ?? 25));
          if (projection.distanceToLineMeters <= snapThreshold) {
            routeBearing = projection.segmentBearingDeg;
            snapped = projection.snapped;
          }
        }
        const state = this.navigation.update(
          {
            position: raw,
            accuracyMeters: accuracy,
            speedMps:
              typeof position.coords.speed === 'number' &&
              Number.isFinite(position.coords.speed)
                ? position.coords.speed
                : null,
            headingDeg:
              typeof position.coords.heading === 'number' &&
              Number.isFinite(position.coords.heading)
                ? position.coords.heading
                : null,
            timestamp: position.timestamp || Date.now(),
          },
          routeBearing,
        );
        if (!state) return; // salto implausível descartado
        this.lastGpsAt = Date.now();
        this.gpsNotice.set(
          accuracy !== null && accuracy > 60
            ? 'Sinal de GPS fraco — posição aproximada.'
            : null,
        );
        this.traffic.rememberPosition(state.position);
        this.currentPosition.set(state.position);
        this.applyNavigationHeading();
        // Exibição snapada na via (85% snap) sem esconder a posição
        // filtrada que decide avanço/recálculo.
        const display = snapped
          ? {
              latitude:
                state.position.latitude +
                (snapped.latitude - state.position.latitude) * 0.85,
              longitude:
                state.position.longitude +
                (snapped.longitude - state.position.longitude) * 0.85,
            }
          : state.position;
        this.animateCamera(display, state.speedMps);
        this.updateRemaining(lot, state.position);
        this.updateGuidance(lot, state.position, accuracy ?? Number.NaN);
      },
      () => {
        // Perdeu o sinal no caminho: linha e última posição ficam,
        // com aviso discreto; o watch continua tentando.
        if (!this.destroyed && this.routeState() === 'active') {
          this.gpsNotice.set('Sinal de GPS fraco — mostrando sua última posição.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
  }

  private updateRemaining(lot: PublicParkingLotResponse, from: UserPosition): void {
    const km = haversineKm(from, { latitude: lot.latitude, longitude: lot.longitude });
    this.remainingKm.set(km);
    if (km < 0.08) this.arrived.set(true);
  }

  /**
   * Passo a passo a cada posição nova: projeta na linha, avança a
   * manobra quando passa dela e, se ficar fora da linha por alguns
   * segundos (freio de 30 s entre recálculos), busca rota nova.
   */
  private updateGuidance(
    lot: PublicParkingLotResponse,
    current: UserPosition,
    accuracyMeters: number,
  ): void {
    const geometry = this.routeGeometry;
    if (!geometry) return;
    const projection = projectOnRoute(geometry, current);
    this.routeAlongMeters.set(projection.alongMeters);
    const steps = this.routeSteps();
    if (steps.length > 0) {
      const advanced = advanceStepIndex(
        steps,
        this.currentStepIndex(),
        projection.alongMeters,
        current,
      );
      if (advanced !== this.currentStepIndex()) {
        this.currentStepIndex.set(advanced);
      }
    }
    const decision = offRouteDecision({
      distanceToLineMeters: projection.distanceToLineMeters,
      accuracyMeters:
        typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters)
          ? accuracyMeters
          : null,
      now: Date.now(),
      offRouteSince: this.offRouteSince,
      lastRouteFetchAt: this.lastRouteFetchAt,
      recalculating: this.recalculating(),
      arrived: this.arrived(),
    });
    this.offRouteSince = decision.offRouteSince;
    if (decision.recalculate) this.recalculateRoute(lot, current);
  }

  // ----- passo a passo (cartão e lista no mapa) -----

  /**
   * "em 300 m" / "em 1,2 km": da posição atual até o ponto da
   * manobra; null sem como calcular (cartão mostra só a instrução).
   */
  nextStepDistanceLabel(): string | null {
    const step = this.nextStep();
    if (!step) return null;
    const meters = distanceToStepMeters(
      step,
      this.currentPosition(),
      this.routeAlongMeters(),
    );
    return meters === null ? null : `em ${formatDistanceMeters(meters)}`;
  }

  /** Toque num passo da lista: centra o mapa no ponto da manobra. */
  centerOnStep(step: RouteStep): void {
    if (
      !this.map ||
      typeof step.latitude !== 'number' ||
      typeof step.longitude !== 'number'
    ) {
      return;
    }
    this.following.set(false);
    this.map.panTo([step.latitude, step.longitude], { animate: true });
  }

  /** "Faltam 3,2 km" / "Faltam 450 m" (linha reta até o local). */
  remainingLabel(): string | null {
    const km = this.remainingKm();
    if (km === null || !Number.isFinite(km)) return null;
    if (km < 1) return `Faltam ${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
    return `Faltam ${km.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  }

  recenterOnMe(): void {
    this.following.set(true);
    this.manualZoomUntil = 0;
    const target = this.displayPosition ?? this.traffic.lastKnownPosition();
    if (target) {
      this.animateCamera(target, this.navigation.current()?.speedMps ?? 0);
    }
  }

  stopRoute(): void {
    this.stopWatching();
    this.stopCompass();
    this.routeSubscription?.unsubscribe();
    this.clearRouteLayers();
    this.routeState.set('idle');
    this.routeInfo.set(null);
    this.remainingKm.set(null);
    this.arrived.set(false);
    this.currentPosition.set(null);
    this.routeAlongMeters.set(null);
    this.currentStepIndex.set(0);
    this.recalculating.set(false);
    this.recalcNotice.set(null);
    this.routeGeometry = null;
    this.offRouteSince = null;
    this.navigation.reset();
    this.displayPosition = null;
    this.headingSource.set(null);
    this.gpsNotice.set(null);
    if (this.cameraFrame !== null) cancelAnimationFrame(this.cameraFrame);
    this.cameraFrame = null;
    if (this.gpsWatchdog) clearInterval(this.gpsWatchdog);
    this.gpsWatchdog = null;
    if (this.recalcNoticeTimer) clearTimeout(this.recalcNoticeTimer);
    const lot = this.lot();
    if (lot && this.map) {
      this.map.setView([lot.latitude, lot.longitude], 16);
    }
  }

  private stopWatching(): void {
    if (this.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
    }
    this.watchId = null;
  }

  private clearRouteLayers(): void {
    this.routeLine?.remove();
    this.routeCasing?.remove();
    this.userMarker?.remove();
    this.routeLine = null;
    this.routeCasing = null;
    this.userMarker = null;
  }

  /** Expande/recolhe o mini-mapa sem recriar: rota, bússola e pinos ficam. */
  toggleMapExpanded(): void {
    this.setMapExpanded(!this.mapExpanded());
  }

  private setMapExpanded(expanded: boolean): void {
    const wrap = this.mapWrapEl()?.nativeElement;
    if (expanded && wrap && !this.mapPlaceholder) {
      // O card do detalhe tem overflow:hidden + animação de entrada:
      // um position:fixed dentro dele pode ficar preso/clipado no
      // celular e a tela expandida abre em branco. Expandido, o mapa
      // mora direto no body; ao recolher, volta pro lugar exato.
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
    // tiles do tamanho antigo e o resto fica em branco.
    const center = this.map?.getCenter();
    const zoom = this.map?.getZoom();
    const refresh = () => {
      if (!this.map) return;
      this.map.invalidateSize();
      if (center && zoom !== undefined) {
        this.map.setView(center, zoom, { animate: false });
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(refresh));
    setTimeout(refresh, 350);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.mapExpanded()) this.setMapExpanded(false);
  }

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
      error: () => {},
    });
  }

  toggleTraffic(): void {
    const on = !this.trafficOn();
    this.trafficOn.set(on);
    this.traffic.saveLayerPreference(on);
    this.applyTrafficLayers();
  }

  private applyTrafficLayers(): void {
    if (!this.map) return;
    if (!this.trafficFlowLayer || !this.trafficIncidentsLayer) {
      const options: L.TileLayerOptions = { maxZoom: 19, attribution: '&copy; TomTom' };
      this.trafficFlowLayer = L.tileLayer(this.traffic.flowTileUrl(), { ...options, opacity: 0.85, zIndex: 2 });
      this.trafficIncidentsLayer = L.tileLayer(this.traffic.incidentsTileUrl(), { ...options, zIndex: 3 });
    }
    if (this.trafficOn()) {
      this.trafficFlowLayer.addTo(this.map);
      this.trafficIncidentsLayer.addTo(this.map);
    } else {
      this.trafficFlowLayer.removeFrom(this.map);
      this.trafficIncidentsLayer.removeFrom(this.map);
    }
  }

  private scrollToMap(): void {
    this.mapEl()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  private initMap(element: HTMLDivElement, lot: PublicParkingLotResponse): void {
    this.map = L.map(element, {
      // Sem zoom na roda do mouse: rolar a página não fica preso no mapa.
      scrollWheelZoom: false,
      // Rotação heading-up durante a rota (fork leaflet-rotate-map).
      rotate: true,
      // Zoom adaptativo por velocidade em degraus de 0,5.
      zoomSnap: 0.25,
      zoomDelta: 0.5,
    }).setView([lot.latitude, lot.longitude], 16);
    // Arrastar pausa o acompanhamento (botão retoma); zoom manual
    // pausa só o zoom adaptativo por 20 s, sem perder o rumo.
    this.map.on('dragstart', () => {
      if (this.routeState() === 'active') this.following.set(false);
    });
    this.map.on('zoomstart', () => {
      if (this.routeState() === 'active' && !this.programmaticZoom) {
        this.manualZoomUntil = Date.now() + 20000;
      }
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(this.map);

    L.marker([lot.latitude, lot.longitude], {
      title: lot.name,
      keyboard: true,
      icon: L.divIcon({
        className: 'parking-pin-wrap',
        // HTML estático (só classes nossas e a letra do tipo) — nenhum
        // dado do usuário entra aqui.
        html: `<span class="parking-pin ${placeTypeMeta(lot.type).pinClass} is-selected"><span>${placeTypeMeta(lot.type).pinLetter}</span></span>`,
        iconSize: [44, 52],
        iconAnchor: [22, 50],
      }),
    }).addTo(this.map);

    if (this.trafficOn()) this.applyTrafficLayers();
    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  /** Métrica de clique (como chegar/WhatsApp/ligar); nunca bloqueia o link. */
  /** Média/contagem frescas vindas da seção de avaliações. */
  onReviewsSummaryChanged(summary: { averageRating: number | null; reviewCount: number }): void {
    this.lot.update((lot) =>
      lot ? { ...lot, averageRating: summary.averageRating, reviewCount: summary.reviewCount } : lot,
    );
  }

  trackClick(type: ParkingLotEventType): void {
    const lot = this.lot();
    if (lot) this.metrics.recordClick(lot.id, type);
  }

  // ----- compartilhar -----

  private shareUrl(): string {
    // Link canônico genérico, mesmo se a página foi aberta pelo alias
    // legado /estacionamento/:id.
    const lot = this.lot();
    return lot
      ? `${window.location.origin}/local/${lot.id}`
      : window.location.href;
  }

  private shareText(lot: PublicParkingLotResponse): string {
    const typeLabel = placeTypeMeta(lot.type).label.toLowerCase();
    return `${lot.name} — ${typeLabel}${lot.neighborhood ? ` no bairro ${lot.neighborhood}` : ''}`;
  }

  async share(): Promise<void> {
    const lot = this.lot();
    if (!lot) return;
    this.metrics.recordClick(lot.id, 'shareClick');
    if (this.canShare) {
      try {
        await navigator.share({
          title: `${lot.name} · Maré`,
          text: this.shareText(lot),
          url: this.shareUrl(),
        });
        return;
      } catch {
        // Usuário cancelou ou o navegador recusou: cai para copiar o link.
      }
    }
    await this.copyLink();
  }

  async copyLink(): Promise<void> {
    const lot = this.lot();
    if (lot) this.metrics.recordClick(lot.id, 'shareClick');
    try {
      await navigator.clipboard.writeText(this.shareUrl());
    } catch {
      // Sem permissão de clipboard: seleciona via prompt como último recurso.
      window.prompt('Copie o link do local:', this.shareUrl());
      return;
    }
    this.linkCopied.set(true);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.linkCopied.set(false), 2500);
  }

  whatsAppShareUrl(): string | null {
    const lot = this.lot();
    if (!lot) return null;
    const text = `${this.shareText(lot)}: ${this.shareUrl()}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  // ----- formatação e links (mesmos da busca pública) -----

  protected readonly knownPrices = knownPrices;
  protected readonly spotsState = spotsState;

  formatMoney(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  updatedLabel(isoDate: string): string {
    const minutes = Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000);
    if (minutes < 1) return 'atualizado agora mesmo';
    if (minutes < 60) return `atualizado há ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `atualizado há ${hours} h`;
    const formatted = new Date(isoDate).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `atualizado em ${formatted}`;
  }

  directionsUrl(lot: PublicParkingLotResponse): string {
    return `https://www.google.com/maps/dir/?api=1&destination=${lot.latitude},${lot.longitude}`;
  }

  whatsAppUrl(lot: PublicParkingLotResponse): string | null {
    const digits = (lot.whatsApp ?? '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    return `https://wa.me/${digits.length <= 11 ? `55${digits}` : digits}`;
  }

  phoneUrl(lot: PublicParkingLotResponse): string | null {
    const digits = (lot.phone ?? '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    return `tel:+${digits.length <= 11 ? `55${digits}` : digits}`;
  }
}

/** Distância em linha reta entre dois pontos, em km. */
function haversineKm(from: UserPosition, to: UserPosition): number {
  const earthRadiusKm = 6371;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLatitude = toRadians(to.latitude - from.latitude);
  const deltaLongitude = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(deltaLongitude / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(a)));
}
