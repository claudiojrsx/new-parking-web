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
  private orientationListening = false;
  /** Último rumo do GPS em velocidade de carro (manda sobre o sensor). */
  private lastGpsHeadingAt = 0;
  /**
   * Rotação heading-up do mapa da rota: ângulo acumulado (sem saltos
   * de 359°→0°), contêiner quadrado maior que a diagonal da área
   * visível para os cantos nunca ficarem sem tile, e gestos próprios
   * de arrastar/pinçar convertendo a tela para o mapa girado.
   */
  private mapRotationAngle = 0;
  private mapRotationApplied = false;
  private mapRotationActivating = false;
  private pinchPendingZoom: { zoom: number; x: number; y: number } | null = null;
  private mapRotationReturnTimer: ReturnType<typeof setTimeout> | null = null;
  private compassNeedleEl: HTMLElement | null = null;
  private readonly headingPointers = new Map<
    number,
    { x: number; y: number; startX: number; startY: number }
  >();
  private headingGestureMoved = false;
  private suppressMapClickUntil = 0;
  private lastMapTap: { time: number; x: number; y: number } | null = null;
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
   * sem sensor/sem movimento, e nada gira à toa. Com rumo conhecido
   * e modo ligado, o mapa gira junto (heading-up: o rumo aponta
   * para cima da tela) e a agulha da bússola aponta o norte.
   */
  readonly headingDeg = signal<number | null>(null);
  /** Seguir rumo ligado (mapa gira) ou norte pra cima (mapa parado). */
  readonly headingMode = signal(true);
  /** Mapa atualmente girado pelo rumo (inclui a volta suave ao norte). */
  readonly mapHeadingUp = signal(false);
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
    if (this.mapRotationReturnTimer) clearTimeout(this.mapRotationReturnTimer);
    this.headingPointers.clear();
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
    // iOS exige gesto do usuário para liberar o sensor de orientação
    // (bússola); o clique em "Como chegar" é esse gesto.
    void this.requestOrientationPermission();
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
        this.fetchRoute(lot, from);
      },
      (error) => {
        if (this.destroyed) return;
        this.routeState.set('error');
        this.routeError.set(
          error.code === error.PERMISSION_DENIED
            ? 'Sem acesso à sua localização não dá para traçar a rota aqui. Libere a localização do site ou use o "Abrir no Maps".'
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
          if (!recalculating) this.following.set(true);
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
      this.map.panTo([from.latitude, from.longitude], { animate: true });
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
    // Com o mapa girado pelo rumo, a seta contra-gira o mesmo ângulo
    // acumulado e fica apontando para cima da tela, sem salto no 359°→0°.
    arrow.style.transform = `rotate(${this.mapRotationApplied ? -this.mapRotationAngle : heading}deg)`;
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
    this.applyMapRotation();
    this.applyHeadingToMarker();
  }

  /** Botão bússola: alterna mapa girando com o rumo / norte pra cima. */
  toggleHeadingMode(): void {
    void this.requestOrientationPermission();
    this.headingMode.update((on) => !on);
    this.applyMapRotation();
    this.applyHeadingToMarker();
  }

  /**
   * Heading-up: gira o contêiner do mapa para o rumo apontar para
   * cima, pelo caminho angular mais curto e com transição suave.
   * O contêiner vira um quadrado com o lado da diagonal da área
   * visível (centrado, recortado pelo wrap), então os tiles cobrem
   * os cantos em qualquer ângulo sem escalar/borrar o mapa. Ao
   * desligar o modo ou encerrar a rota, gira de volta ao norte e
   * só então o contêiner volta ao tamanho normal. Controles ficam
   * fora do contêiner girado (zoom/atribuição próprios no template).
   */
  private applyMapRotation(): void {
    const element = this.mapEl()?.nativeElement;
    const wrap = this.mapWrapEl()?.nativeElement;
    if (!element || !wrap || !this.map || this.destroyed) return;
    const heading = this.headingDeg();
    const shouldRotate =
      this.routeState() === 'active' && this.headingMode() && heading !== null;

    if (shouldRotate) {
      if (this.mapRotationReturnTimer) {
        clearTimeout(this.mapRotationReturnTimer);
        this.mapRotationReturnTimer = null;
      }
      if (this.mapRotationActivating) return;
      if (!this.mapRotationApplied) {
        this.mapRotationApplied = true;
        this.mapRotationActivating = true;
        this.mapHeadingUp.set(true);
        this.setMapRotationVars(0);
        this.updateMapRotationSize();
        this.setLeafletGesturesEnabled(false);
        this.refreshMapSizePreservingView();
        // Espera a classe entrar no DOM com o ângulo atual antes de
        // mirar o rumo, para a primeira rotação também ser animada
        // (sem deslizar junto com o translate de centralização).
        requestAnimationFrame(() => {
          this.mapRotationActivating = false;
          this.applyMapRotation();
        });
        return;
      } else {
        this.updateMapRotationSize();
      }
      const target = nearestEquivalentAngle(-heading, this.mapRotationAngle);
      const diff = Math.abs(target - this.mapRotationAngle);
      if (diff < 0.5) return;
      this.mapRotationAngle = target;
      this.setMapRotationVars(rotationDurationSeconds(diff));
      return;
    }

    if (!this.mapRotationApplied) {
      this.setCompassNeedle(0);
      return;
    }
    if (this.mapRotationReturnTimer) return;
    const target = nearestEquivalentAngle(0, this.mapRotationAngle);
    const diff = Math.abs(target - this.mapRotationAngle);
    const duration = rotationDurationSeconds(Math.max(diff, 45));
    this.mapRotationAngle = target;
    this.setMapRotationVars(duration);
    this.mapRotationReturnTimer = setTimeout(() => {
      this.mapRotationReturnTimer = null;
      this.finishMapRotationReturn();
    }, duration * 1000 + 60);
  }

  /** Fim da volta ao norte: contêiner normal e gestos do Leaflet de volta. */
  private finishMapRotationReturn(): void {
    const element = this.mapEl()?.nativeElement;
    this.mapRotationApplied = false;
    this.mapRotationAngle = 0;
    this.mapHeadingUp.set(false);
    this.headingPointers.clear();
    this.pinchPendingZoom = null;
    if (element) {
      element.style.removeProperty('--map-rotate-size');
      element.style.removeProperty('--map-rotation');
      element.style.removeProperty('--map-counter-rotation');
      element.style.removeProperty('--map-rotation-duration');
    }
    this.mapWrapEl()?.nativeElement.style.removeProperty('--map-rotation-duration');
    this.setCompassNeedle(0);
    this.setLeafletGesturesEnabled(true);
    this.refreshMapSizePreservingView();
    this.applyHeadingToMarker();
  }

  /** Variáveis CSS da rotação + agulha apontando o norte verdadeiro. */
  private setMapRotationVars(durationSeconds: number): void {
    const element = this.mapEl()?.nativeElement;
    if (!element) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    element.style.setProperty('--map-rotation', `${this.mapRotationAngle}deg`);
    element.style.setProperty('--map-counter-rotation', `${-this.mapRotationAngle}deg`);
    element.style.setProperty(
      '--map-rotation-duration',
      `${reduced ? 0.01 : durationSeconds}s`,
    );
    // A agulha mora fora do contêiner girado: mesma duração nela.
    this.mapWrapEl()?.nativeElement.style.setProperty(
      '--map-rotation-duration',
      `${reduced ? 0.01 : durationSeconds}s`,
    );
    this.setCompassNeedle(this.mapRotationAngle);
    this.applyHeadingToMarker();
  }

  private setCompassNeedle(angle: number): void {
    if (!this.compassNeedleEl?.isConnected) {
      this.compassNeedleEl =
        this.mapWrapEl()?.nativeElement.querySelector<HTMLElement>(
          '.map-compass-needle',
        ) ?? null;
    }
    if (this.compassNeedleEl) {
      this.compassNeedleEl.style.transform = `rotate(${angle}deg)`;
    }
  }

  /** Lado do quadrado girado = diagonal da área visível (+ folga). */
  private updateMapRotationSize(): void {
    const element = this.mapEl()?.nativeElement;
    const wrap = this.mapWrapEl()?.nativeElement;
    if (!element || !wrap || !this.mapRotationApplied) return;
    const size = Math.ceil(Math.hypot(wrap.clientWidth, wrap.clientHeight)) + 4;
    element.style.setProperty('--map-rotate-size', `${size}px`);
  }

  private refreshMapSizePreservingView(): void {
    if (!this.map) return;
    const center = this.map.getCenter();
    const zoom = this.map.getZoom();
    requestAnimationFrame(() => {
      if (!this.map || this.destroyed) return;
      this.map.invalidateSize();
      this.map.setView(center, zoom, { animate: false });
    });
  }

  /**
   * Com o mapa girado, arrastar/pinçar do Leaflet andaria torto
   * (ele não conhece a rotação): desliga os gestos dele e os
   * próprios abaixo assumem, convertendo a tela para o mapa.
   */
  private setLeafletGesturesEnabled(enabled: boolean): void {
    if (!this.map) return;
    const handlers = [
      this.map.dragging,
      this.map.touchZoom,
      this.map.doubleClickZoom,
      this.map.boxZoom,
      this.map.keyboard,
    ];
    for (const handler of handlers) {
      if (enabled) handler.enable();
      else handler.disable();
    }
  }

  /** Vetor da tela → vetor nas coordenadas do mapa girado. */
  private screenDeltaToMapDelta(dx: number, dy: number): { x: number; y: number } {
    const radians = (-this.mapRotationAngle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  }

  private panByScreenDelta(dx: number, dy: number): void {
    if (!this.map || (dx === 0 && dy === 0)) return;
    const delta = this.screenDeltaToMapDelta(dx, dy);
    this.map.panBy([-delta.x, -delta.y], { animate: false });
  }

  /** Ponto da tela → ponto do contêiner (quadrado girado) do Leaflet. */
  private screenPointToContainerPoint(x: number, y: number): L.Point {
    const wrap = this.mapWrapEl()?.nativeElement;
    const size = this.map?.getSize() ?? L.point(0, 0);
    if (!wrap) return size.divideBy(2);
    const rect = wrap.getBoundingClientRect();
    const delta = this.screenDeltaToMapDelta(
      x - (rect.left + rect.width / 2),
      y - (rect.top + rect.height / 2),
    );
    return L.point(size.x / 2 + delta.x, size.y / 2 + delta.y);
  }

  private readonly onMapPointerDown = (event: PointerEvent): void => {
    if (!this.mapRotationApplied || event.button > 0) return;
    this.headingPointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
    });
    if (this.headingPointers.size === 1) this.headingGestureMoved = false;
    if (this.headingPointers.size >= 2) {
      this.headingGestureMoved = true;
      this.following.set(false);
    }
  };

  private readonly onMapPointerMove = (event: PointerEvent): void => {
    if (!this.mapRotationApplied || !this.map) return;
    const previous = this.headingPointers.get(event.pointerId);
    if (!previous) return;
    const before = [...this.headingPointers.values()];
    this.headingPointers.set(event.pointerId, {
      ...previous,
      x: event.clientX,
      y: event.clientY,
    });
    const after = [...this.headingPointers.values()];

    if (after.length === 1) {
      const fromStart = Math.hypot(
        event.clientX - previous.startX,
        event.clientY - previous.startY,
      );
      if (!this.headingGestureMoved && fromStart < 6) return;
      if (!this.headingGestureMoved) {
        this.headingGestureMoved = true;
        this.following.set(false);
        try {
          this.mapEl()?.nativeElement.setPointerCapture(event.pointerId);
        } catch {
          // Sem captura o arrasto segue pelos eventos no contêiner.
        }
      }
      this.panByScreenDelta(event.clientX - previous.x, event.clientY - previous.y);
      return;
    }

    if (before.length >= 2 && after.length >= 2) {
      event.preventDefault();
      const midBefore = midpoint(before[0], before[1]);
      const midAfter = midpoint(after[0], after[1]);
      this.panByScreenDelta(midAfter.x - midBefore.x, midAfter.y - midBefore.y);
      const distanceBefore = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y);
      const distanceAfter = Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y);
      if (distanceBefore > 0 && distanceAfter > 0) {
        const zoom = Math.min(
          this.map.getMaxZoom(),
          Math.max(
            this.map.getMinZoom(),
            this.map.getZoom() + Math.log2(distanceAfter / distanceBefore),
          ),
        );
        // Confirma o zoom em degraus de 0,25 (zoomSnap) para não
        // recarregar tiles a cada movimento da pinça; o resto do
        // zoom pendente entra ao soltar os dedos.
        this.pinchPendingZoom = { zoom, x: midAfter.x, y: midAfter.y };
        if (Math.abs(zoom - this.map.getZoom()) >= 0.25) {
          this.commitPinchZoom();
        }
      }
    }
  };

  private commitPinchZoom(): void {
    const pending = this.pinchPendingZoom;
    this.pinchPendingZoom = null;
    if (!pending || !this.map) return;
    if (Math.abs(pending.zoom - this.map.getZoom()) <= 0.01) return;
    this.map.setZoomAround(
      this.screenPointToContainerPoint(pending.x, pending.y),
      pending.zoom,
      { animate: false },
    );
  }

  private readonly onMapPointerUp = (event: PointerEvent): void => {
    if (!this.headingPointers.has(event.pointerId)) return;
    this.headingPointers.delete(event.pointerId);
    if (this.headingPointers.size < 2) this.commitPinchZoom();
    if (!this.mapRotationApplied) return;
    if (this.headingGestureMoved) {
      // Arrastou/pinçou: o clique que o navegador dispara em seguida
      // não pode cair num pino sem querer.
      this.suppressMapClickUntil = Date.now() + 350;
      this.lastMapTap = null;
      return;
    }
    // Toque duplo aproxima (o doubleClickZoom do Leaflet está desligado
    // enquanto o mapa gira).
    const now = Date.now();
    const last = this.lastMapTap;
    if (
      last &&
      now - last.time < 320 &&
      Math.hypot(event.clientX - last.x, event.clientY - last.y) < 48 &&
      this.map
    ) {
      this.lastMapTap = null;
      this.suppressMapClickUntil = now + 350;
      this.following.set(false);
      this.map.setZoomAround(
        this.screenPointToContainerPoint(event.clientX, event.clientY),
        Math.min(this.map.getMaxZoom(), this.map.getZoom() + 1),
      );
    } else {
      this.lastMapTap = { time: now, x: event.clientX, y: event.clientY };
    }
  };

  private readonly onMapClickCapture = (event: MouseEvent): void => {
    if (Date.now() < this.suppressMapClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  /** Zoom pelos botões próprios (fora do contêiner girado). */
  mapZoomIn(): void {
    this.map?.zoomIn();
  }

  mapZoomOut(): void {
    this.map?.zoomOut();
  }

  /** "Rumo NE" a partir dos graus; null sem rumo conhecido. */
  headingLabel(): string | null {
    const heading = this.headingDeg();
    if (heading === null) return null;
    const points = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
    return `Rumo ${points[Math.round(heading / 45) % 8]}`;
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
      // Em velocidade de carro quem manda é o rumo do GPS (direção do
      // deslocamento); o sensor mede para onde o aparelho aponta, que
      // no suporte nem sempre é para frente — misturar os dois treme.
      if (Date.now() - this.lastGpsHeadingAt < 3000) return;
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

  private watchPosition(lot: PublicParkingLotResponse): void {
    this.stopWatching();
    if (!navigator.geolocation) return;
    this.watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (this.destroyed || this.routeState() !== 'active') return;
        const current = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        this.traffic.rememberPosition(current);
        // Rumo do GPS só vale em movimento; parado ele vem null ou
        // tremendo, e aí quem manda é o sensor de orientação.
        const { heading, speed } = position.coords;
        if (
          typeof heading === 'number' &&
          Number.isFinite(heading) &&
          typeof speed === 'number' &&
          speed > 1
        ) {
          if (speed > 2.5) this.lastGpsHeadingAt = Date.now();
          this.updateHeading(heading);
        }
        this.currentPosition.set(current);
        this.placeUserMarker(current);
        this.updateRemaining(lot, current);
        this.updateGuidance(lot, current, position.coords.accuracy);
        if (this.following() && this.map) {
          this.map.panTo([current.latitude, current.longitude], { animate: true });
        }
      },
      () => {
        // Perdeu o sinal no caminho: a linha continua no mapa.
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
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
    const known = this.traffic.lastKnownPosition();
    if (known && this.map) {
      this.map.panTo([known.latitude, known.longitude], { animate: true });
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
    if (this.recalcNoticeTimer) clearTimeout(this.recalcNoticeTimer);
    // Saiu da rota: o mapa gira de volta ao norte pra cima.
    this.applyMapRotation();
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
      // Girado, o quadrado acompanha a nova diagonal (expandir/recolher).
      this.updateMapRotationSize();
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

  @HostListener('window:resize')
  onWindowResize(): void {
    if (!this.mapRotationApplied) return;
    this.updateMapRotationSize();
    this.refreshMapSizePreservingView();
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
    // Arrastar o mapa pausa o acompanhamento da rota (botão
    // "Centralizar em mim" retoma).
    this.map?.on('dragstart', () => {
      if (this.routeState() === 'active') this.following.set(false);
    });

    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  private initMap(element: HTMLDivElement, lot: PublicParkingLotResponse): void {
    this.map = L.map(element, {
      // Sem zoom na roda do mouse: rolar a página não fica preso no mapa.
      scrollWheelZoom: false,
      // Zoom e atribuição são próprios, fora do contêiner: quando o
      // mapa gira pelo rumo eles continuam retos e tocáveis.
      zoomControl: false,
      attributionControl: false,
      // Pinça do heading-up zooma em frações, sem degraus secos.
      zoomSnap: 0.25,
    }).setView([lot.latitude, lot.longitude], 16);
    element.addEventListener('pointerdown', this.onMapPointerDown);
    element.addEventListener('pointermove', this.onMapPointerMove);
    element.addEventListener('pointerup', this.onMapPointerUp);
    element.addEventListener('pointercancel', this.onMapPointerUp);
    element.addEventListener('click', this.onMapClickCapture, true);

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
        iconSize: [36, 44],
        iconAnchor: [18, 42],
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

/** Ângulo equivalente ao alvo mais perto do atual (giro curto). */
function nearestEquivalentAngle(target: number, current: number): number {
  return target + 360 * Math.round((current - target) / 360);
}

/** Duração da rotação: suave em curva, sem arrastar em meia-volta. */
function rotationDurationSeconds(diffDegrees: number): number {
  return Math.min(0.9, Math.max(0.35, (diffDegrees / 180) * 0.9));
}

function midpoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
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
