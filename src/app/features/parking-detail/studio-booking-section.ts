import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ReservationsService } from '../../core/reservations.service';
import { StudioBookingService } from '../../core/studio-booking.service';
import { ToastService } from '../../core/toast.service';
import { formatMenuPrice } from '../../shared/menu';
import {
  PlaceType,
  ReservationResponse,
  StudioBookingProfessional,
  StudioBookingResponse,
  StudioBookingService as StudioService,
  StudioBookingSlot,
} from '../../shared/models';
import { CALENDAR_ICON_PATHS } from '../../shared/reservations';
import {
  ProfessionalAvatar,
  StudioDayOption,
  serviceDurationLabel,
  studioDayOptions,
  studioSlotTimeLabel,
  studioWhenLabel,
} from '../../shared/studio-booking';
import { ReservationSection } from './reservation-section';

type BookingState = 'loading' | 'guided' | 'unavailable' | 'fallback' | 'hidden';

/** Slot da grade já deduplicado para a tela (qualquer profissional). */
export interface SlotOption {
  startsAtUtc: string;
  endsAtUtc: string;
  /** Profissional do slot quando a escolha foi específica; null = qualquer um. */
  professionalId: string | null;
  professionalName: string | null;
  timeLabel: string;
}

/**
 * Agenda de verdade do estúdio de beleza no detalhe público.
 *
 * Se GET /public/parking-lots/{id}/studio-booking disser que a
 * agenda está ligada (enabled, sem unavailableReason, com serviços
 * e profissionais), o fluxo guiado substitui a reserva genérica:
 * serviço -> profissional (ou qualquer um) -> dia -> horário livre
 * -> telefone/observação opcionais -> confirmar. Confirmar exige
 * conta, como a reserva de sempre (a escolha pode ser feita antes
 * de entrar; o convite de login aparece no resumo, com retorno).
 *
 * Agenda LIGADA mas incompleta/indisponível (sem serviços, sem
 * profissionais, sem horários ou plano): estado honesto com convite
 * para falar com o local — NUNCA a reserva genérica, que o servidor
 * recusa nesse caso (bug da Sonora em 30/12/2026). Reserva genérica
 * só com a agenda desligada, erro de rede ou API antiga (404).
 *
 * Sucesso: confirmação automática mostra "confirmado na hora";
 * manual, "aguardando confirmação" — nos dois casos com toast.
 * Erro de horário ocupado recarrega a grade do dia.
 */
@Component({
  selector: 'app-studio-booking-section',
  imports: [FormsModule, RouterLink, ProfessionalAvatar, ReservationSection],
  templateUrl: './studio-booking-section.html',
  styleUrl: './studio-booking-section.css',
})
export class StudioBookingSection implements OnInit {
  private readonly studio = inject(StudioBookingService);
  private readonly reservations = inject(ReservationsService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly lotId = input.required<string>();
  readonly placeType = input<PlaceType>('beautyStudio');
  readonly placeName = input('');
  /** Reserva genérica ligada neste local (fallback só com agenda desligada). */
  readonly genericEnabled = input(false);
  /** Contato do local para o estado "agenda sendo configurada". */
  readonly whatsAppUrl = input<string | null>(null);
  readonly phoneUrl = input<string | null>(null);

  readonly isAuthenticated = this.auth.isAuthenticated;
  readonly returnUrl = this.router.url.split('?')[0];
  protected readonly calendarPaths = CALENDAR_ICON_PATHS;

  readonly state = signal<BookingState>('loading');
  readonly booking = signal<StudioBookingResponse | null>(null);
  /** Motivo da indisponibilidade com a agenda ligada (copy por motivo). */
  readonly unavailableReason = signal<string | null>(null);

  // Escolhas do fluxo
  readonly selectedServiceId = signal<string | null>(null);
  /** null = qualquer um disponível. */
  readonly selectedProfessionalId = signal<string | null>(null);
  readonly selectedDate = signal<string>('');
  readonly selectedSlot = signal<SlotOption | null>(null);

  readonly slots = signal<SlotOption[]>([]);
  readonly slotsLoading = signal(false);
  readonly slotsError = signal<string | null>(null);
  /** Já buscou a grade para a combinação atual (vazio honesto x ainda não). */
  readonly slotsLoaded = signal(false);

  readonly formPhone = signal('');
  readonly formNote = signal('');
  readonly formError = signal<string | null>(null);
  readonly sending = signal(false);
  readonly sent = signal<ReservationResponse | null>(null);

  private slotsRequestSeq = 0;

  readonly services = computed<StudioService[]>(() => this.booking()?.services ?? []);
  /** Serviços agrupados por categoria, na ordem que a API mandou. */
  readonly serviceGroups = computed<{ categoryName: string; services: StudioService[] }[]>(() => {
    const groups: { categoryName: string; services: StudioService[] }[] = [];
    for (const service of this.services()) {
      const name = service.categoryName?.trim() || 'Serviços';
      const group = groups.find((item) => item.categoryName === name);
      if (group) group.services.push(service);
      else groups.push({ categoryName: name, services: [service] });
    }
    return groups;
  });
  readonly selectedService = computed<StudioService | null>(
    () => this.services().find((service) => service.id === this.selectedServiceId()) ?? null,
  );
  /** Profissionais que atendem o serviço escolhido (serviceIds vazio = todos). */
  readonly eligibleProfessionals = computed<StudioBookingProfessional[]>(() => {
    const serviceId = this.selectedServiceId();
    const professionals = this.booking()?.professionals ?? [];
    if (!serviceId) return professionals;
    return professionals.filter(
      (professional) =>
        !professional.serviceIds?.length || professional.serviceIds.includes(serviceId),
    );
  });
  readonly selectedProfessional = computed<StudioBookingProfessional | null>(
    () =>
      this.eligibleProfessionals().find(
        (professional) => professional.id === this.selectedProfessionalId(),
      ) ?? null,
  );
  readonly days = computed<StudioDayOption[]>(() =>
    studioDayOptions(this.booking()?.maxAdvanceDays),
  );
  readonly selectedDay = computed<StudioDayOption | null>(
    () => this.days().find((day) => day.date === this.selectedDate()) ?? null,
  );
  readonly autoConfirm = computed(() => this.booking()?.autoConfirm === true);
  readonly canConfirm = computed(
    () => !!this.selectedService() && !!this.selectedSlot() && !this.sending(),
  );

  /** Título do estado indisponível, sem termo técnico nem plano. */
  readonly unavailableTitle = computed(() =>
    this.unavailableReason() === 'plan'
      ? 'Agenda online indisponível no momento'
      : 'Agenda online sendo configurada',
  );
  readonly unavailableText = computed(() => {
    const name = this.placeName() || 'este estúdio';
    switch (this.unavailableReason()) {
      case 'noServices':
        return `${name} ainda está montando a lista de serviços para agendar por aqui. Enquanto isso, fale direto com o local para marcar seu horário.`;
      case 'noProfessionals':
        return `${name} ainda está cadastrando a equipe para agendar por aqui. Enquanto isso, fale direto com o local para marcar seu horário.`;
      case 'noHours':
        return `${name} ainda está ajustando os horários de atendimento por aqui. Enquanto isso, fale direto com o local para marcar seu horário.`;
      default:
        return `O agendamento online de ${name} está indisponível no momento. Fale direto com o local para marcar seu horário.`;
    }
  });

  ngOnInit(): void {
    this.studio.getPublicBooking(this.lotId()).subscribe({
      next: (booking) => {
        const usable =
          booking?.enabled === true &&
          !booking.unavailableReason &&
          (booking.services?.length ?? 0) > 0 &&
          (booking.professionals?.length ?? 0) > 0;
        if (!usable) {
          // Agenda ligada mas incompleta (reason diferente de
          // "disabled", ou enabled sem catálogo): o servidor recusa
          // pedido genérico, então nada de formulário que não funciona.
          const reason = booking?.unavailableReason ?? null;
          const agendaOn =
            booking?.enabled === true || (reason !== null && reason !== 'disabled');
          if (agendaOn) {
            this.unavailableReason.set(reason);
            this.state.set('unavailable');
          } else {
            this.state.set(this.genericEnabled() ? 'fallback' : 'hidden');
          }
          return;
        }
        this.booking.set({
          ...booking,
          services: booking.services ?? [],
          professionals: booking.professionals ?? [],
        });
        this.selectedDate.set(this.days()[0]?.date ?? '');
        this.state.set('guided');
      },
      error: () => {
        // API antiga (404) ou rede: reserva genérica, como hoje.
        this.state.set(this.genericEnabled() ? 'fallback' : 'hidden');
      },
    });
  }

  // ----- escolhas -----

  selectService(service: StudioService): void {
    if (this.selectedServiceId() === service.id) return;
    this.selectedServiceId.set(service.id);
    // Profissional escolhido pode não atender o serviço novo.
    const professionalId = this.selectedProfessionalId();
    if (
      professionalId &&
      !this.eligibleProfessionals().some((professional) => professional.id === professionalId)
    ) {
      this.selectedProfessionalId.set(null);
    }
    this.selectedSlot.set(null);
    this.formError.set(null);
    this.loadSlots();
  }

  selectProfessional(professionalId: string | null): void {
    if (this.selectedProfessionalId() === professionalId) return;
    this.selectedProfessionalId.set(professionalId);
    this.selectedSlot.set(null);
    this.formError.set(null);
    this.loadSlots();
  }

  selectDay(day: StudioDayOption): void {
    if (this.selectedDate() === day.date) return;
    this.selectedDate.set(day.date);
    this.selectedSlot.set(null);
    this.formError.set(null);
    this.loadSlots();
  }

  selectSlot(slot: SlotOption): void {
    this.selectedSlot.set(slot);
    this.formError.set(null);
  }

  retrySlots(): void {
    this.loadSlots();
  }

  private loadSlots(): void {
    const service = this.selectedService();
    const date = this.selectedDate();
    if (!service || !date) {
      this.slots.set([]);
      this.slotsLoaded.set(false);
      return;
    }
    const seq = ++this.slotsRequestSeq;
    this.slotsLoading.set(true);
    this.slotsError.set(null);
    this.studio
      .getSlots(this.lotId(), service.id, this.selectedProfessionalId(), date)
      .subscribe({
        next: (response) => {
          if (seq !== this.slotsRequestSeq) return; // resposta velha
          this.slotsLoading.set(false);
          this.slotsLoaded.set(true);
          this.slots.set(
            dedupeSlots(response.slots ?? [], this.selectedProfessionalId()),
          );
          // Slot escolhido sumiu da grade (ocupou): limpa a escolha.
          const chosen = this.selectedSlot();
          if (
            chosen &&
            !this.slots().some((slot) => slot.startsAtUtc === chosen.startsAtUtc)
          ) {
            this.selectedSlot.set(null);
          }
        },
        error: (err: unknown) => {
          if (seq !== this.slotsRequestSeq) return;
          this.slotsLoading.set(false);
          this.slotsLoaded.set(false);
          this.slots.set([]);
          this.slotsError.set(
            apiErrorMessage(err, 'Não foi possível carregar os horários livres agora.'),
          );
        },
      });
  }

  // ----- confirmar -----

  submit(): void {
    if (this.sending()) return;
    const service = this.selectedService();
    const slot = this.selectedSlot();
    if (!service) {
      this.formError.set('Escolha um serviço para continuar.');
      return;
    }
    if (!slot) {
      this.formError.set('Escolha um horário livre para continuar.');
      return;
    }
    const phone = this.formPhone().trim();
    const note = this.formNote().trim();
    if (phone && phone.replace(/\D/g, '').length < 8) {
      this.formError.set('Confira o telefone/WhatsApp: parece incompleto.');
      return;
    }
    if (note.length > 500) {
      this.formError.set('A observação pode ter no máximo 500 caracteres.');
      return;
    }

    this.sending.set(true);
    this.formError.set(null);
    this.reservations
      .create(this.lotId(), {
        startsAtUtc: slot.startsAtUtc,
        durationMinutes: service.durationMinutes || 30,
        partySize: 1,
        phone: phone || null,
        note: note || null,
        serviceId: service.id,
        professionalId: this.selectedProfessionalId(),
      })
      .subscribe({
        next: (reservation) => {
          this.sending.set(false);
          this.sent.set(reservation);
          this.toast.success(
            reservation.status === 'confirmed'
              ? 'Horário confirmado! Te esperamos no horário marcado.'
              : 'Pedido enviado! O estúdio confirma em seguida.',
          );
        },
        error: (err: unknown) => {
          this.sending.set(false);
          this.formError.set(
            apiErrorMessage(err, 'Não foi possível agendar agora. Tente de novo.'),
          );
          // Horário ocupou no caminho: recarrega a grade do dia.
          if (isSlotTakenError(err)) {
            this.selectedSlot.set(null);
            this.loadSlots();
          }
        },
      });
  }

  /** Agendar outro horário depois do sucesso (mantém serviço/profissional). */
  bookAnother(): void {
    this.sent.set(null);
    this.formError.set(null);
    this.formNote.set('');
    this.selectedSlot.set(null);
    this.loadSlots();
  }

  // ----- apresentação -----

  priceLabel(service: StudioService): string {
    return formatMenuPrice(service.price);
  }

  durationLabel(service: StudioService): string {
    return serviceDurationLabel(service.durationMinutes);
  }

  summaryWhen(): string {
    const slot = this.selectedSlot();
    return slot ? studioWhenLabel(slot.startsAtUtc, slot.endsAtUtc) : '';
  }

  summaryProfessional(): string {
    return this.selectedProfessional()?.name ?? 'Qualquer profissional disponível';
  }

  sentWhenLabel(): string {
    const sent = this.sent();
    return sent ? studioWhenLabel(sent.startsAtUtc, sent.endsAtUtc) : '';
  }

  sentServiceLabel(): string {
    const sent = this.sent();
    if (!sent) return '';
    const name = sent.serviceName ?? this.selectedService()?.name ?? 'Serviço';
    const duration = sent.serviceDurationMinutes ?? this.selectedService()?.durationMinutes;
    return `${name} · ${serviceDurationLabel(duration)}`;
  }

  sentProfessionalLabel(): string {
    const sent = this.sent();
    return (
      sent?.professionalName ??
      this.selectedProfessional()?.name ??
      'Profissional a definir pelo estúdio'
    );
  }

  sentPriceLabel(): string | null {
    const sent = this.sent();
    const price = sent?.servicePrice ?? this.selectedService()?.price;
    return price === null || price === undefined ? null : formatMenuPrice(price);
  }
}

/**
 * Grade para a tela: com profissional específico, um chip por horário
 * dele; com "qualquer um", o mesmo horário com vários profissionais
 * vira um chip só (quem atende o servidor decide ao confirmar).
 */
function dedupeSlots(
  slots: StudioBookingSlot[],
  professionalId: string | null,
): SlotOption[] {
  const byStart = new Map<string, SlotOption>();
  const sorted = [...slots].sort((a, b) => a.startsAtUtc.localeCompare(b.startsAtUtc));
  for (const slot of sorted) {
    if (byStart.has(slot.startsAtUtc)) continue;
    byStart.set(slot.startsAtUtc, {
      startsAtUtc: slot.startsAtUtc,
      endsAtUtc: slot.endsAtUtc,
      professionalId: professionalId ? slot.professionalId : null,
      professionalName: professionalId ? slot.professionalName : null,
      timeLabel: studioSlotTimeLabel(slot.startsAtUtc),
    });
  }
  return [...byStart.values()];
}

/** O erro é "esse horário acabou de ocupar"? (409 ou mensagem do servidor) */
function isSlotTakenError(err: unknown): boolean {
  if (err instanceof HttpErrorResponse && err.status === 409) return true;
  const message = apiErrorMessage(err, '').toLowerCase();
  return /ocupad|indispon|lotad|não está mais|nao esta mais|horário.*(cheio|tomado)/.test(
    message,
  );
}
