import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error';
import { NightPlanService } from '../../core/night-plan.service';
import {
  NightPlanReason,
  NightPlanResponse,
  NightPlanSuggestion,
  PublicParkingLotResponse,
} from '../../shared/models';
import {
  SpotsLabel,
  formatDistanceKm,
  nightPlanReasonLabel,
  nightPlanShareText,
  spotsLabel,
  walkingLabel,
} from '../../shared/night-plan';
import { OpeningBadge } from '../../shared/opening-badge';
import { ParkingPhoto } from '../../shared/parking-photo';
import { LiveStatusChip, PlaceTypeBadge, priceLevelLabel } from '../../shared/place-type';
import { RatingStars } from '../../shared/rating-stars';
import { VerifiedBadge } from '../../shared/approval';
import { chipPrices } from '../../shared/parking-info';

type NightPlanState = 'loading' | 'ready' | 'error';

/** Raios do seletor, em km (2 é o padrão do contrato). */
const RADIUS_OPTIONS = [1, 2, 5] as const;

/**
 * Tela pública do roteiro "Noite completa"
 * (/local/:id/noite-completa, sem login): o destino (tipo que não é estacionamento) em
 * destaque e os estacionamentos sugeridos perto dele, na ordem da
 * API. Escolher um (o primeiro vem escolhido) monta o resumo "Sua
 * noite", compartilhável pela Web Share API ou copiando o texto.
 *
 * Cupom e reserva NÃO são duplicados aqui: "Pegar cupom" e "Reservar
 * vaga" levam ao detalhe do estacionamento, onde esses fluxos já
 * vivem. F5/deep-link funciona: a rota é do Angular, o fallback de
 * SPA (wrangler.jsonc) entrega o index.html e o proxy/ngsw não
 * interceptam /local/** (a API é /public/**, fora de cache).
 */
@Component({
  selector: 'app-night-plan',
  imports: [
    RouterLink,
    ParkingPhoto,
    OpeningBadge,
    PlaceTypeBadge,
    LiveStatusChip,
    RatingStars,
    VerifiedBadge,
  ],
  templateUrl: './night-plan.html',
  styleUrl: './night-plan.css',
})
export class NightPlan implements OnInit, OnDestroy {
  private readonly nightPlan = inject(NightPlanService);
  private readonly route = inject(ActivatedRoute);
  private readonly title = inject(Title);

  private subscription: Subscription | null = null;
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  readonly radiusOptions = RADIUS_OPTIONS;
  readonly state = signal<NightPlanState>('loading');
  /** Recarregando por troca de raio, mantendo o roteiro atual na tela. */
  readonly reloading = signal(false);
  readonly data = signal<NightPlanResponse | null>(null);
  readonly error = signal<string | null>(null);
  readonly radiusKm = signal<number>(2);
  readonly selectedId = signal<string | null>(null);
  readonly copied = signal(false);
  readonly canShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  /** Estacionamento escolhido (o primeiro, por padrão). */
  readonly selected = computed<NightPlanSuggestion | null>(() => {
    const suggestions = this.data()?.suggestions ?? [];
    return (
      suggestions.find((suggestion) => suggestion.place.id === this.selectedId()) ??
      suggestions[0] ??
      null
    );
  });

  /** Faixa de preço "$"–"$$$$" do destino; null = não informada. */
  readonly destinationPriceLevel = computed(() =>
    priceLevelLabel(this.data()?.destination.priceLevel),
  );

  /** "gerado às 21:04" (America/Sao_Paulo); null se a data vier inválida. */
  readonly generatedLabel = computed(() => {
    const generatedAtUtc = this.data()?.generatedAtUtc;
    if (!generatedAtUtc) return null;
    const date = new Date(generatedAtUtc);
    if (Number.isNaN(date.getTime())) return null;
    const time = date.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'America/Sao_Paulo',
    });
    return `roteiro gerado às ${time}`;
  });

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
  }

  /** Id do destino na rota (para voltar ao local mesmo em erro). */
  destinationId(): string {
    return this.route.snapshot.paramMap.get('id') ?? '';
  }

  retry(): void {
    this.load();
  }

  setRadius(radiusKm: number): void {
    if (radiusKm === this.radiusKm() && this.data()) return;
    this.radiusKm.set(radiusKm);
    this.load();
  }

  choose(suggestion: NightPlanSuggestion): void {
    this.selectedId.set(suggestion.place.id);
  }

  isSelected(suggestion: NightPlanSuggestion): boolean {
    return this.selected()?.place.id === suggestion.place.id;
  }

  private load(): void {
    const id = this.destinationId();
    if (!id) {
      this.state.set('error');
      this.error.set('Não foi possível montar o roteiro: o link está incompleto.');
      return;
    }
    // Primeira carga: skeleton. Troca de raio: mantém o roteiro na
    // tela com aviso de recarregando, sem piscar para o skeleton.
    if (this.data()) {
      this.reloading.set(true);
    } else {
      this.state.set('loading');
    }
    this.error.set(null);
    this.subscription?.unsubscribe();
    this.subscription = this.nightPlan.getNightPlan(id, this.radiusKm()).subscribe({
      next: (response) => {
        this.data.set(response);
        this.state.set('ready');
        this.reloading.set(false);
        // Mantém a escolha se ela continua nas sugestões; senão,
        // volta ao primeiro (o padrão da tela).
        const stillThere = response.suggestions.some(
          (suggestion) => suggestion.place.id === this.selectedId(),
        );
        if (!stillThere) {
          this.selectedId.set(response.suggestions[0]?.place.id ?? null);
        }
        this.title.setTitle(`Noite completa · ${response.destination.name} · Maré`);
      },
      error: (err: unknown) => {
        this.reloading.set(false);
        const message =
          err instanceof HttpErrorResponse && (err.status === 400 || err.status === 404)
            ? apiErrorMessage(
                err,
                err.status === 404
                  ? 'Não encontramos esse local. Ele pode não estar mais ativo no Maré.'
                  : 'Não foi possível montar o roteiro para esse local.',
              )
            : apiErrorMessage(err, 'Não foi possível montar o roteiro agora.');
        this.error.set(message);
        // Sem roteiro anterior, a tela vira o cartão de erro; com um,
        // o erro aparece como aviso e o roteiro atual continua visível.
        if (!this.data()) {
          this.state.set('error');
          this.title.setTitle('Noite completa · Maré');
        }
      },
    });
  }

  // ----- compartilhar o roteiro -----

  private planUrl(): string {
    return `${window.location.origin}/local/${this.destinationId()}/noite-completa`;
  }

  async share(): Promise<void> {
    const data = this.data();
    const selected = this.selected();
    if (!data || !selected) return;
    if (this.canShare) {
      try {
        await navigator.share({
          title: `Noite completa · ${data.destination.name} · Maré`,
          // O link do roteiro vai no `url`; o texto traz os links
          // públicos dos dois locais.
          text: nightPlanShareText(data.destination, selected, window.location.origin, false),
          url: this.planUrl(),
        });
        return;
      } catch (err) {
        // Cancelou no menu de compartilhar: respeita e não copia nada.
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // Outro erro do navegador: cai para copiar o roteiro.
      }
    }
    await this.copyPlan();
  }

  private async copyPlan(): Promise<void> {
    const data = this.data();
    const selected = this.selected();
    if (!data || !selected) return;
    const text = nightPlanShareText(data.destination, selected, window.location.origin, true);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Sem permissão de clipboard: prompt como último recurso
      // (mesmo padrão do compartilhar do detalhe).
      window.prompt('Copie o roteiro da sua noite:', text);
      return;
    }
    this.copied.set(true);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(false), 2500);
  }

  // ----- formatação e links (mesmos padrões do detalhe público) -----

  distanceLabel(suggestion: NightPlanSuggestion): string {
    return formatDistanceKm(suggestion.distanceKm);
  }

  walkingLabel(suggestion: NightPlanSuggestion): string {
    return walkingLabel(suggestion.walkingMinutes);
  }

  reasonLabel(reason: NightPlanReason): string {
    return nightPlanReasonLabel(reason);
  }

  spots(place: PublicParkingLotResponse): SpotsLabel {
    return spotsLabel(place);
  }

  protected readonly chipPrices = chipPrices;

  formatMoney(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  updatedLabel(isoDate: string): string {
    const minutes = Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000);
    if (Number.isNaN(minutes) || minutes < 1) return 'atualizado agora mesmo';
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
