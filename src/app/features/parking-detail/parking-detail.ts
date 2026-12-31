import {
  Component,
  ElementRef,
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
import { DriveTimeResponse, TrafficService, UserPosition } from '../../core/traffic.service';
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
  imports: [RouterLink, PhotoCarousel, OpeningBadge, AmenityChips, RatingStars, ReviewsSection, FavoriteButton, PlaceTypeBadge, LiveStatusChip, PlaceTags, MenuSection, CameraSection, CouponSection, EventSection, ReservationSection, StudioBookingSection, VerifiedBadge, WeatherSection],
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
  private map: L.Map | null = null;
  private subscription: Subscription | null = null;
  private driveTimeSubscription: Subscription | null = null;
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
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.subscription?.unsubscribe();
    this.driveTimeSubscription?.unsubscribe();
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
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

  private initMap(element: HTMLDivElement, lot: PublicParkingLotResponse): void {
    this.map = L.map(element, {
      // Sem zoom na roda do mouse: rolar a página não fica preso no mapa.
      scrollWheelZoom: false,
    }).setView([lot.latitude, lot.longitude], 16);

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
