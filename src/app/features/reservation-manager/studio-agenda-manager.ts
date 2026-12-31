import {
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AccountSyncService } from '../../core/account-sync.service';
import { apiErrorMessage } from '../../core/api-error';
import { MenuService } from '../../core/menu.service';
import { ReservationsService } from '../../core/reservations.service';
import { StudioBookingService } from '../../core/studio-booking.service';
import { ToastService } from '../../core/toast.service';
import {
  ParkingLotResponse,
  ReservationResponse,
  ReservationSettingsResponse,
  StudioBlockResponse,
  StudioProfessionalResponse,
  StudioWorkingHour,
} from '../../shared/models';
import { DAY_NAMES, WEEK_ORDER } from '../../shared/opening-hours';
import { PlanLock } from '../../shared/plan-lock';
import {
  reservationIsFuture,
  reservationStatusClass,
  reservationStatusLabel,
  reservationWhenLabel,
} from '../../shared/reservations';
import {
  ProfessionalAvatar,
  reservationServicesLabel,
  studioSlotTimeLabel,
  studioWhenLabel,
  todayKeyInSaoPaulo,
} from '../../shared/studio-booking';

interface OwnerServiceOption {
  id: string;
  name: string;
  categoryName: string;
  durationMinutes: number;
}

type DayMode = 'open' | 'closed' | '24h';
interface DayDraft {
  dayOfWeek: number;
  dayName: string;
  mode: DayMode;
  opensAt: string;
  closesAt: string;
}

interface AgendaGroup {
  key: string;
  professionalName: string;
  items: ReservationResponse[];
}
interface AgendaDay {
  date: string;
  label: string;
  groups: AgendaGroup[];
  total: number;
}

const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/**
 * Agenda de verdade do estúdio na tela do dono
 * (/meus-locais/:id/reservas, só beautyStudio): ligar/desligar a
 * agenda online (recurso Pro — cadeado com convite para /planos),
 * confirmação automática ou manual, passo da grade e antecedência
 * mínima; profissionais (nome, ativo, serviços que atende — todos
 * por padrão — e jornada semanal ou horário do local); bloqueios
 * (profissional ou local todo); e a agenda do dia/semana agrupada
 * por profissional, com cancelar (motivo) e reagendar pela grade.
 *
 * Os outros tipos nem montam este componente: o gerenciador atual
 * segue intacto. API antiga sem os endpoints: o erro fica nesta
 * seção, sem derrubar pedidos/fila do gerenciador.
 */
@Component({
  selector: 'app-studio-agenda-manager',
  imports: [FormsModule, PlanLock, ProfessionalAvatar],
  templateUrl: './studio-agenda-manager.html',
  styleUrl: './studio-agenda-manager.css',
})
export class StudioAgendaManager implements OnInit {
  private readonly accountSync = inject(AccountSyncService);
  private readonly studio = inject(StudioBookingService);
  private readonly reservationsService = inject(ReservationsService);
  private readonly menuService = inject(MenuService);
  private readonly toast = inject(ToastService);

  readonly lot = input.required<ParkingLotResponse>();
  /** Lista do gerenciador: mudou lá (tempo real/ação), agenda recarrega. */
  readonly reservations = input<ReservationResponse[]>([]);
  /** Reserva cancelada/reagendada aqui: o pai recarrega fila e lista. */
  readonly changed = output<void>();
  /** Settings salvos: o pai sincroniza liga/desliga + capacidade. */
  readonly settingsSaved = output<ReservationSettingsResponse>();

  /** Agenda do estúdio é do Pro para cima (planFeatures.studioBooking). */
  readonly studioLocked = computed(() => this.accountSync.isPlanLocked('studioBooking'));

  // ----- configuração da agenda -----
  readonly studioEnabled = signal(false);
  readonly studioAutoConfirm = signal(false);
  /** Inputs numéricos: ngModel entrega number/null — converter antes do trim. */
  readonly slotStepMinutes = signal<number | string | null>(30);
  readonly minLeadMinutes = signal<number | string | null>(60);
  readonly settingsSaving = signal(false);
  readonly settingsError = signal<string | null>(null);
  readonly settingsFeedback = signal<string | null>(null);

  // ----- dados -----
  readonly professionals = signal<StudioProfessionalResponse[]>([]);
  readonly blocks = signal<StudioBlockResponse[]>([]);
  readonly services = signal<OwnerServiceOption[]>([]);
  readonly agendaItems = signal<ReservationResponse[]>([]);
  readonly dataLoading = signal(true);
  readonly dataError = signal<string | null>(null);

  // ----- formulário de profissional -----
  readonly professionalFormOpen = signal(false);
  readonly editingProfessionalId = signal<string | null>(null);
  readonly formName = signal('');
  readonly formActive = signal(true);
  readonly formAllServices = signal(true);
  readonly formServiceIds = signal<ReadonlySet<string>>(new Set());
  readonly formError = signal<string | null>(null);
  readonly formSaving = signal(false);
  readonly confirmDeleteProfessionalId = signal<string | null>(null);
  readonly busyIds = signal<ReadonlySet<string>>(new Set());

  // ----- jornada -----
  readonly hoursForId = signal<string | null>(null);
  readonly hoursUsePlace = signal(true);
  readonly hoursDays = signal<DayDraft[]>(defaultDayDrafts());
  readonly hoursError = signal<string | null>(null);
  readonly hoursSaving = signal(false);

  // ----- bloqueios -----
  readonly blockProfessionalId = signal('');
  readonly blockStartsAt = signal('');
  readonly blockEndsAt = signal('');
  readonly blockReason = signal('');
  readonly blockError = signal<string | null>(null);
  readonly blockSaving = signal(false);
  readonly confirmDeleteBlockId = signal<string | null>(null);

  // ----- agenda dia/semana -----
  readonly agendaView = signal<'day' | 'week'>('day');
  readonly agendaDate = signal(todayKeyInSaoPaulo());
  readonly agendaLoading = signal(false);

  // ----- cancelar / reagendar -----
  readonly cancelFor = signal<ReservationResponse | null>(null);
  readonly cancelReason = signal('');
  readonly cancelError = signal<string | null>(null);
  readonly cancelSaving = signal(false);
  readonly rescheduleFor = signal<ReservationResponse | null>(null);
  readonly rescheduleDate = signal(todayKeyInSaoPaulo());
  readonly rescheduleSlots = signal<{ startsAtUtc: string; endsAtUtc: string; timeLabel: string }[]>([]);
  readonly rescheduleSlot = signal<string | null>(null);
  readonly rescheduleLoading = signal(false);
  readonly rescheduleError = signal<string | null>(null);
  readonly rescheduleSaving = signal(false);

  private firstReservationsEffect = true;

  readonly sortedProfessionals = computed(() =>
    [...this.professionals()].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt-BR'),
    ),
  );
  readonly sortedBlocks = computed(() =>
    [...this.blocks()].sort((a, b) => a.startsAtUtc.localeCompare(b.startsAtUtc)),
  );

  /** Agenda agrupada: dia(s) -> profissional -> atendimentos. */
  readonly agendaDays = computed<AgendaDay[]>(() => {
    const start = this.agendaDate();
    const count = this.agendaView() === 'week' ? 7 : 1;
    const visible = this.agendaItems().filter((item) =>
      ['pending', 'confirmed', 'completed', 'noShow'].includes(item.status),
    );
    const days: AgendaDay[] = [];
    for (let offset = 0; offset < count; offset++) {
      const date = addDaysToKey(start, offset);
      const items = visible
        .filter((item) => spDateKey(item.startsAtUtc) === date)
        .sort((a, b) => a.startsAtUtc.localeCompare(b.startsAtUtc));
      const groups = new Map<string, AgendaGroup>();
      for (const item of items) {
        const key = item.professionalId ?? '__none__';
        const group = groups.get(key) ?? {
          key,
          professionalName: item.professionalName ?? 'Sem profissional definido',
          items: [],
        };
        group.items.push(item);
        groups.set(key, group);
      }
      days.push({
        date,
        label: agendaDayLabel(date),
        groups: [...groups.values()].sort((a, b) =>
          a.professionalName.localeCompare(b.professionalName, 'pt-BR'),
        ),
        total: items.length,
      });
    }
    return days;
  });

  constructor() {
    // Pedido novo/cancelamento no gerenciador (tempo real) reflete aqui.
    effect(() => {
      this.reservations();
      if (this.firstReservationsEffect) {
        this.firstReservationsEffect = false;
        return;
      }
      untracked(() => this.loadAgenda(true));
    });
  }

  ngOnInit(): void {
    this.seedSettings();
    this.loadAll();
  }

  retry(): void {
    this.loadAll();
  }

  // ----- configuração -----

  private seedSettings(): void {
    const lot = this.lot();
    this.studioEnabled.set(lot.studioBookingEnabled ?? false);
    this.studioAutoConfirm.set(lot.studioAutoConfirm ?? false);
    this.slotStepMinutes.set(lot.slotStepMinutes ?? 30);
    this.minLeadMinutes.set(lot.minLeadMinutes ?? 60);
    if (
      lot.studioBookingEnabled === undefined ||
      lot.slotStepMinutes === undefined ||
      lot.minLeadMinutes === undefined
    ) {
      // DTO do dono sem os campos (API em transição): a configuração
      // pública diz o estado real da agenda, se o local estiver no ar.
      this.studio.getPublicBooking(lot.id).subscribe({
        next: (booking) => {
          if (lot.studioBookingEnabled === undefined) {
            this.studioEnabled.set(booking.enabled === true && booking.unavailableReason !== 'disabled' && booking.unavailableReason !== 'plan'
              ? true
              : booking.enabled === true);
          }
          if (lot.studioAutoConfirm === undefined) {
            this.studioAutoConfirm.set(booking.autoConfirm === true);
          }
          if (lot.slotStepMinutes === undefined && booking.slotStepMinutes) {
            this.slotStepMinutes.set(booking.slotStepMinutes);
          }
          if (lot.minLeadMinutes === undefined && booking.minLeadMinutes !== undefined) {
            this.minLeadMinutes.set(booking.minLeadMinutes);
          }
        },
        error: () => undefined, // fica o padrão; salvar revela o estado
      });
    }
  }

  saveSettings(): void {
    if (this.settingsSaving() || this.studioLocked()) return;
    const stepText = String(this.slotStepMinutes() ?? '').trim();
    const leadText = String(this.minLeadMinutes() ?? '').trim();
    const step = Number(stepText);
    const lead = Number(leadText);
    if (!stepText || !Number.isInteger(step) || step < 5 || step > 240) {
      this.settingsError.set('Informe o passo da grade em minutos (de 5 a 240).');
      this.settingsFeedback.set(null);
      return;
    }
    if (!leadText || !Number.isInteger(lead) || lead < 0 || lead > 10080) {
      this.settingsError.set('Informe a antecedência mínima em minutos (de 0 a 10080).');
      this.settingsFeedback.set(null);
      return;
    }
    const lot = this.lot();
    this.settingsSaving.set(true);
    this.settingsError.set(null);
    this.settingsFeedback.set(null);
    this.reservationsService
      .updateSettings(lot.id, {
        // Ligar a agenda também liga os pedidos: sem isso o cliente
        // veria a grade e não conseguiria confirmar.
        enabled: this.studioEnabled() ? true : (lot.reservationsEnabled ?? false),
        capacity:
          lot.reservationCapacity && lot.reservationCapacity > 0
            ? lot.reservationCapacity
            : 10,
        studioBookingEnabled: this.studioEnabled(),
        studioAutoConfirm: this.studioAutoConfirm(),
        slotStepMinutes: step,
        minLeadMinutes: lead,
      })
      .subscribe({
        next: (saved) => {
          this.settingsSaving.set(false);
          if (saved.studioBookingEnabled !== undefined) {
            this.studioEnabled.set(saved.studioBookingEnabled);
          }
          if (saved.studioAutoConfirm !== undefined) {
            this.studioAutoConfirm.set(saved.studioAutoConfirm);
          }
          if (saved.slotStepMinutes !== undefined) {
            this.slotStepMinutes.set(saved.slotStepMinutes);
          }
          if (saved.minLeadMinutes !== undefined) {
            this.minLeadMinutes.set(saved.minLeadMinutes);
          }
          this.settingsSaved.emit(saved);
          const message = this.studioEnabled()
            ? this.studioAutoConfirm()
              ? 'Agenda ligada: o cliente escolhe o horário e já sai confirmado.'
              : 'Agenda ligada: cada agendamento aguarda sua confirmação.'
            : 'Agenda desligada: volta a valer o pedido de horário genérico.';
          this.settingsFeedback.set(message);
          this.toast.success(message);
        },
        error: (err: unknown) => {
          this.settingsSaving.set(false);
          this.settingsError.set(
            apiErrorMessage(err, 'Não foi possível salvar a agenda agora.'),
          );
        },
      });
  }

  // ----- carregamento -----

  private loadAll(): void {
    const lotId = this.lot().id;
    this.dataLoading.set(true);
    this.dataError.set(null);
    let pending = 3;
    const done = (): void => {
      pending--;
      if (pending <= 0) this.dataLoading.set(false);
    };
    this.studio.listProfessionals(lotId).subscribe({
      next: (items) => {
        this.professionals.set(items ?? []);
        done();
      },
      error: (err: unknown) => {
        this.dataError.set(
          apiErrorMessage(err, 'Não foi possível carregar os profissionais agora.'),
        );
        done();
      },
    });
    this.studio.listBlocks(lotId).subscribe({
      next: (items) => {
        this.blocks.set(items ?? []);
        done();
      },
      error: (err: unknown) => {
        if (!this.dataError()) {
          this.dataError.set(
            apiErrorMessage(err, 'Não foi possível carregar os bloqueios agora.'),
          );
        }
        done();
      },
    });
    this.menuService.getMenu(lotId).subscribe({
      next: (menu) => {
        this.services.set(
          (menu.categories ?? []).flatMap((category) =>
            (category.items ?? []).map((item) => ({
              id: item.id,
              name: item.name,
              categoryName: category.name,
              durationMinutes: item.durationMinutes ?? 30,
            })),
          ),
        );
        done();
      },
      error: () => {
        // Sem a lista de serviços o formulário ainda abre (todos).
        this.services.set([]);
        done();
      },
    });
    this.loadAgenda();
  }

  private loadAgenda(silent = false): void {
    if (!silent) this.agendaLoading.set(true);
    this.reservationsService.listForPlace(this.lot().id, '', '').subscribe({
      next: (response) => {
        this.agendaLoading.set(false);
        this.agendaItems.set(response.items ?? []);
      },
      error: () => this.agendaLoading.set(false),
    });
  }

  // ----- profissionais -----

  openNewProfessional(): void {
    this.editingProfessionalId.set(null);
    this.formName.set('');
    this.formActive.set(true);
    this.formAllServices.set(true);
    this.formServiceIds.set(new Set());
    this.formError.set(null);
    this.professionalFormOpen.set(true);
  }

  openEditProfessional(professional: StudioProfessionalResponse): void {
    this.editingProfessionalId.set(professional.id);
    this.formName.set(professional.name);
    this.formActive.set(professional.isActive);
    const ids = professional.serviceIds ?? [];
    this.formAllServices.set(ids.length === 0);
    this.formServiceIds.set(new Set(ids));
    this.formError.set(null);
    this.confirmDeleteProfessionalId.set(null);
    this.professionalFormOpen.set(true);
  }

  closeProfessionalForm(): void {
    this.professionalFormOpen.set(false);
    this.editingProfessionalId.set(null);
    this.formError.set(null);
  }

  toggleFormService(serviceId: string): void {
    this.formServiceIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(serviceId)) next.delete(serviceId);
      else next.add(serviceId);
      return next;
    });
  }

  saveProfessional(): void {
    if (this.formSaving() || this.studioLocked()) return;
    const name = this.formName().trim();
    if (!name) {
      this.formError.set('Dê um nome ao profissional (ex.: Ana Paula).');
      return;
    }
    if (!this.formAllServices() && this.formServiceIds().size === 0) {
      this.formError.set('Escolha pelo menos um serviço — ou marque “atende todos”.');
      return;
    }
    const editingId = this.editingProfessionalId();
    const current = this.professionals().find((item) => item.id === editingId);
    const request = {
      name,
      photoUrl: current?.photoUrl ?? null,
      isActive: this.formActive(),
      sortOrder: current
        ? current.sortOrder
        : Math.max(0, ...this.professionals().map((item) => item.sortOrder)) + 1,
      serviceIds: this.formAllServices() ? [] : [...this.formServiceIds()],
    };
    this.formSaving.set(true);
    this.formError.set(null);
    const call = editingId
      ? this.studio.updateProfessional(this.lot().id, editingId, request)
      : this.studio.createProfessional(this.lot().id, request);
    call.subscribe({
      next: (saved) => {
        this.formSaving.set(false);
        this.professionals.update((items) =>
          editingId
            ? items.map((item) => (item.id === saved.id ? { ...item, ...saved } : item))
            : [...items, saved],
        );
        this.closeProfessionalForm();
        this.toast.success(
          editingId ? `“${saved.name}” atualizado.` : `“${saved.name}” entrou na equipe.`,
        );
      },
      error: (err: unknown) => {
        this.formSaving.set(false);
        this.formError.set(
          apiErrorMessage(err, 'Não foi possível salvar o profissional.'),
        );
      },
    });
  }

  askDeleteProfessional(id: string): void {
    this.confirmDeleteProfessionalId.set(id);
  }

  deleteProfessional(professional: StudioProfessionalResponse): void {
    if (this.isBusy(professional.id) || this.studioLocked()) return;
    this.setBusy(professional.id, true);
    this.studio.deleteProfessional(this.lot().id, professional.id).subscribe({
      next: () => {
        this.setBusy(professional.id, false);
        this.professionals.update((items) =>
          items.filter((item) => item.id !== professional.id),
        );
        this.confirmDeleteProfessionalId.set(null);
        if (this.hoursForId() === professional.id) this.hoursForId.set(null);
        this.toast.success(`“${professional.name}” removido da equipe.`);
      },
      error: (err: unknown) => {
        this.setBusy(professional.id, false);
        this.dataError.set(
          apiErrorMessage(err, 'Não foi possível remover o profissional.'),
        );
      },
    });
  }

  professionalServicesLabel(professional: StudioProfessionalResponse): string {
    const ids = professional.serviceIds ?? [];
    if (ids.length === 0) return 'Atende todos os serviços';
    const names = ids
      .map((id) => this.services().find((service) => service.id === id)?.name)
      .filter((name): name is string => !!name);
    return names.length > 0
      ? `Atende: ${names.join(', ')}`
      : `Atende ${ids.length} ${ids.length === 1 ? 'serviço' : 'serviços'}`;
  }

  // ----- jornada -----

  openHours(professional: StudioProfessionalResponse): void {
    this.hoursForId.set(professional.id);
    this.hoursError.set(null);
    const hours = professional.workingHours ?? [];
    this.hoursUsePlace.set(hours.length === 0);
    this.hoursDays.set(dayDraftsFrom(hours));
  }

  closeHours(): void {
    this.hoursForId.set(null);
    this.hoursError.set(null);
  }

  setDayMode(dayOfWeek: number, mode: DayMode): void {
    this.hoursDays.update((days) =>
      days.map((day) => (day.dayOfWeek === dayOfWeek ? { ...day, mode } : day)),
    );
  }

  setDayTime(dayOfWeek: number, field: 'opensAt' | 'closesAt', value: string): void {
    this.hoursDays.update((days) =>
      days.map((day) => (day.dayOfWeek === dayOfWeek ? { ...day, [field]: value } : day)),
    );
  }

  saveHours(professional: StudioProfessionalResponse): void {
    if (this.hoursSaving() || this.studioLocked()) return;
    let days: StudioWorkingHour[] = [];
    if (!this.hoursUsePlace()) {
      for (const day of this.hoursDays()) {
        if (day.mode === 'open') {
          if (!isTime(day.opensAt) || !isTime(day.closesAt)) {
            this.hoursError.set(
              `Informe abertura e fechamento de ${day.dayName.toLowerCase()} (ex.: 09:00 às 18:00).`,
            );
            return;
          }
          if (day.opensAt === day.closesAt) {
            this.hoursError.set(
              `${day.dayName}: abertura e fechamento iguais — use “24 horas” ou ajuste os horários.`,
            );
            return;
          }
        }
        days.push({
          dayOfWeek: day.dayOfWeek,
          opensAt: day.mode === 'open' ? day.opensAt : null,
          closesAt: day.mode === 'open' ? day.closesAt : null,
          isClosed: day.mode === 'closed',
          is24Hours: day.mode === '24h',
        });
      }
    }
    this.hoursSaving.set(true);
    this.hoursError.set(null);
    this.studio
      .updateWorkingHours(this.lot().id, professional.id, { days })
      .subscribe({
        next: (saved) => {
          this.hoursSaving.set(false);
          this.professionals.update((items) =>
            items.map((item) =>
              item.id === professional.id
                ? { ...item, ...(saved ?? {}), workingHours: saved?.workingHours ?? days }
                : item,
            ),
          );
          this.closeHours();
          this.toast.success(
            days.length === 0
              ? `“${professional.name}” volta a seguir o horário do local.`
              : `Jornada de “${professional.name}” salva.`,
          );
        },
        error: (err: unknown) => {
          this.hoursSaving.set(false);
          this.hoursError.set(
            apiErrorMessage(err, 'Não foi possível salvar a jornada.'),
          );
        },
      });
  }

  hoursSummary(professional: StudioProfessionalResponse): string {
    const hours = professional.workingHours ?? [];
    if (hours.length === 0) return 'Jornada: horário do local';
    const parts = WEEK_ORDER.map((dayOfWeek) => {
      const entry = hours.find((hour) => hour.dayOfWeek === dayOfWeek);
      if (!entry || entry.isClosed) return null;
      return entry.is24Hours
        ? `${DAY_SHORT[dayOfWeek]} 24h`
        : `${DAY_SHORT[dayOfWeek]} ${entry.opensAt}–${entry.closesAt}`;
    }).filter((part): part is string => !!part);
    return parts.length > 0 ? `Jornada: ${parts.join(' · ')}` : 'Jornada: folga a semana toda';
  }

  // ----- bloqueios -----

  createBlock(): void {
    if (this.blockSaving() || this.studioLocked()) return;
    const startsAt = parseLocalDateTime(this.blockStartsAt());
    const endsAt = parseLocalDateTime(this.blockEndsAt());
    if (!startsAt || !endsAt) {
      this.blockError.set('Informe o início e o fim do bloqueio.');
      return;
    }
    if (endsAt.getTime() <= startsAt.getTime()) {
      this.blockError.set('O fim do bloqueio precisa ser depois do início.');
      return;
    }
    this.blockSaving.set(true);
    this.blockError.set(null);
    this.studio
      .createBlock(this.lot().id, {
        professionalId: this.blockProfessionalId() || null,
        startsAtUtc: startsAt.toISOString(),
        endsAtUtc: endsAt.toISOString(),
        reason: this.blockReason().trim() || null,
      })
      .subscribe({
        next: (saved) => {
          this.blockSaving.set(false);
          this.blocks.update((items) => [...items, saved]);
          this.blockStartsAt.set('');
          this.blockEndsAt.set('');
          this.blockReason.set('');
          this.toast.success('Bloqueio criado: esse período sai da grade.');
        },
        error: (err: unknown) => {
          this.blockSaving.set(false);
          this.blockError.set(
            apiErrorMessage(err, 'Não foi possível criar o bloqueio.'),
          );
        },
      });
  }

  askDeleteBlock(id: string): void {
    this.confirmDeleteBlockId.set(id);
  }

  deleteBlock(block: StudioBlockResponse): void {
    if (this.isBusy(block.id) || this.studioLocked()) return;
    this.setBusy(block.id, true);
    this.studio.deleteBlock(this.lot().id, block.id).subscribe({
      next: () => {
        this.setBusy(block.id, false);
        this.blocks.update((items) => items.filter((item) => item.id !== block.id));
        this.confirmDeleteBlockId.set(null);
        this.toast.success('Bloqueio removido.');
      },
      error: (err: unknown) => {
        this.setBusy(block.id, false);
        this.blockError.set(
          apiErrorMessage(err, 'Não foi possível remover o bloqueio.'),
        );
      },
    });
  }

  blockWhenLabel(block: StudioBlockResponse): string {
    return studioWhenLabel(block.startsAtUtc, block.endsAtUtc);
  }

  // ----- agenda: navegação e ações -----

  setAgendaView(view: 'day' | 'week'): void {
    this.agendaView.set(view);
  }

  shiftAgenda(direction: -1 | 1): void {
    const step = this.agendaView() === 'week' ? 7 : 1;
    this.agendaDate.set(addDaysToKey(this.agendaDate(), direction * step));
  }

  goToday(): void {
    this.agendaDate.set(todayKeyInSaoPaulo());
  }

  onAgendaDateChange(value: string): void {
    if (value) this.agendaDate.set(value);
  }

  statusLabel(reservation: ReservationResponse): string {
    return reservationStatusLabel(reservation.status);
  }

  statusClass(reservation: ReservationResponse): string {
    return reservationStatusClass(reservation.status);
  }

  whenLabel(reservation: ReservationResponse): string {
    return reservationWhenLabel(reservation);
  }

  /** "Corte + Barba · 75 min · R$ 80,00" (lista + totais do atendimento). */
  serviceLabel(reservation: ReservationResponse): string {
    return reservationServicesLabel(reservation) ?? 'Horário';
  }

  canCancel(reservation: ReservationResponse): boolean {
    return (
      (reservation.status === 'pending' || reservation.status === 'confirmed') &&
      reservationIsFuture(reservation)
    );
  }

  canReschedule(reservation: ReservationResponse): boolean {
    // Snapshot basta: mesmo com o serviço excluído depois, remarca.
    return this.canCancel(reservation) && !!reservation.serviceName;
  }

  openCancel(reservation: ReservationResponse): void {
    this.cancelFor.set(reservation);
    this.cancelReason.set('');
    this.cancelError.set(null);
    this.rescheduleFor.set(null);
  }

  closeCancel(): void {
    this.cancelFor.set(null);
    this.cancelError.set(null);
  }

  submitCancel(): void {
    const reservation = this.cancelFor();
    if (!reservation || this.cancelSaving()) return;
    this.cancelSaving.set(true);
    this.cancelError.set(null);
    this.reservationsService
      .ownerAction(
        this.lot().id,
        reservation.id,
        'cancel',
        this.cancelReason().trim() || undefined,
      )
      .subscribe({
        next: (updated) => {
          this.cancelSaving.set(false);
          this.applyUpdated(updated);
          this.closeCancel();
          this.changed.emit();
          this.toast.success(
            `Agendamento de ${updated.visitorName} cancelado. O cliente foi avisado.`,
          );
        },
        error: (err: unknown) => {
          this.cancelSaving.set(false);
          this.cancelError.set(
            apiErrorMessage(err, 'Não foi possível cancelar agora. Tente de novo.'),
          );
        },
      });
  }

  openReschedule(reservation: ReservationResponse): void {
    this.rescheduleFor.set(reservation);
    this.cancelFor.set(null);
    this.rescheduleError.set(null);
    this.rescheduleSlot.set(null);
    const startKey = spDateKey(reservation.startsAtUtc);
    const today = todayKeyInSaoPaulo();
    this.rescheduleDate.set(startKey >= today ? startKey : today);
    this.loadRescheduleSlots();
  }

  closeReschedule(): void {
    this.rescheduleFor.set(null);
    this.rescheduleError.set(null);
    this.rescheduleSlot.set(null);
  }

  onRescheduleDateChange(value: string): void {
    if (!value) return;
    this.rescheduleDate.set(value);
    this.rescheduleSlot.set(null);
    this.loadRescheduleSlots();
  }

  private loadRescheduleSlots(): void {
    const reservation = this.rescheduleFor();
    const serviceIds = (reservation?.services ?? [])
      .map((service) => service.serviceId)
      .filter((id): id is string => !!id);
    if (serviceIds.length === 0 && reservation?.serviceId) {
      serviceIds.push(reservation.serviceId);
    }
    if (!reservation || serviceIds.length === 0) return;
    this.rescheduleLoading.set(true);
    this.rescheduleError.set(null);
    this.studio
      .getSlots(
        this.lot().id,
        serviceIds,
        reservation.professionalId ?? null,
        this.rescheduleDate(),
      )
      .subscribe({
        next: (response) => {
          this.rescheduleLoading.set(false);
          const byStart = new Map<string, { startsAtUtc: string; endsAtUtc: string; timeLabel: string }>();
          for (const slot of response.slots ?? []) {
            if (slot.startsAtUtc === reservation.startsAtUtc) continue;
            if (!byStart.has(slot.startsAtUtc)) {
              byStart.set(slot.startsAtUtc, {
                startsAtUtc: slot.startsAtUtc,
                endsAtUtc: slot.endsAtUtc,
                timeLabel: studioSlotTimeLabel(slot.startsAtUtc),
              });
            }
          }
          this.rescheduleSlots.set(
            [...byStart.values()].sort((a, b) =>
              a.startsAtUtc.localeCompare(b.startsAtUtc),
            ),
          );
        },
        error: (err: unknown) => {
          this.rescheduleLoading.set(false);
          this.rescheduleSlots.set([]);
          this.rescheduleError.set(
            apiErrorMessage(err, 'Não foi possível carregar os horários livres.'),
          );
        },
      });
  }

  submitReschedule(): void {
    const reservation = this.rescheduleFor();
    const startsAtUtc = this.rescheduleSlot();
    if (!reservation || !startsAtUtc || this.rescheduleSaving()) return;
    this.rescheduleSaving.set(true);
    this.rescheduleError.set(null);
    this.reservationsService
      .reschedule(this.lot().id, reservation.id, {
        startsAtUtc,
        professionalId: reservation.professionalId ?? null,
      })
      .subscribe({
        next: (updated) => {
          this.rescheduleSaving.set(false);
          this.applyUpdated(updated);
          this.closeReschedule();
          this.changed.emit();
          this.toast.success(
            `Agendamento de ${updated.visitorName} reagendado. O cliente foi avisado.`,
          );
        },
        error: (err: unknown) => {
          this.rescheduleSaving.set(false);
          this.rescheduleError.set(
            apiErrorMessage(err, 'Não foi possível reagendar agora. Tente de novo.'),
          );
          this.rescheduleSlot.set(null);
          this.loadRescheduleSlots();
        },
      });
  }

  isBusy(id: string): boolean {
    return this.busyIds().has(id);
  }

  private applyUpdated(updated: ReservationResponse): void {
    this.agendaItems.update((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
  }

  private setBusy(id: string, busy: boolean): void {
    this.busyIds.update((ids) => {
      const next = new Set(ids);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }
}

// ----- helpers de data/jornada -----

function spDateKey(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

function addDaysToKey(key: string, offset: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function agendaDayLabel(key: string): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const today = todayKeyInSaoPaulo();
  const label = `${DAY_NAMES[date.getUTCDay()]}, ${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
  return key === today ? `${label} · hoje` : label;
}

function parseLocalDateTime(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function defaultDayDrafts(): DayDraft[] {
  return WEEK_ORDER.map((dayOfWeek) => ({
    dayOfWeek,
    dayName: DAY_NAMES[dayOfWeek],
    mode: dayOfWeek === 0 ? 'closed' : 'open',
    opensAt: '09:00',
    closesAt: dayOfWeek === 6 ? '13:00' : '18:00',
  }));
}

function dayDraftsFrom(hours: StudioWorkingHour[]): DayDraft[] {
  if (hours.length === 0) return defaultDayDrafts();
  return WEEK_ORDER.map((dayOfWeek) => {
    const entry = hours.find((hour) => hour.dayOfWeek === dayOfWeek);
    if (!entry) {
      return {
        dayOfWeek,
        dayName: DAY_NAMES[dayOfWeek],
        mode: 'closed' as DayMode,
        opensAt: '09:00',
        closesAt: '18:00',
      };
    }
    return {
      dayOfWeek,
      dayName: DAY_NAMES[dayOfWeek],
      mode: entry.isClosed ? 'closed' : entry.is24Hours ? '24h' : 'open',
      opensAt: entry.opensAt ?? '09:00',
      closesAt: entry.closesAt ?? '18:00',
    };
  });
}

