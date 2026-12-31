import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccountSyncService } from '../../core/account-sync.service';
import { apiErrorMessage } from '../../core/api-error';
import { ParkingLotsService } from '../../core/parking-lots.service';
import { RealtimeService } from '../../core/realtime.service';
import {
  OwnerReservationAction,
  ReservationsService,
} from '../../core/reservations.service';
import { ToastService } from '../../core/toast.service';
import {
  ParkingLotResponse,
  ReservationResponse,
  ReservationSettingsResponse,
  ReservationStatus,
} from '../../shared/models';
import { PlanLock } from '../../shared/plan-lock';
import { reservationServicesLabel } from '../../shared/studio-booking';
import { StudioAgendaManager } from './studio-agenda-manager';
import { PlaceTypeBadge, placeTypeMeta } from '../../shared/place-type';
import {
  RESERVATION_STATUS_FILTERS,
  reservationCreatedLabel,
  reservationDurationLabel,
  reservationHasStarted,
  reservationIsFuture,
  reservationPartyLabel,
  reservationStatusClass,
  reservationStatusLabel,
  reservationUnit,
  reservationWhenLabel,
} from '../../shared/reservations';

type ManagerState = 'loading' | 'ready' | 'not-found' | 'error';
type DialogKind = 'reject' | 'cancel' | 'noShow';

/**
 * Reservas do local na visão do dono (/meus-locais/:id/reservas),
 * para qualquer tipo: liga/desliga os pedidos e define a capacidade
 * simultânea (mesas/vagas, 1–200) via
 * PUT /parking-lots/{id}/reservations/settings; fila de pendentes em
 * destaque; lista com filtros por status e dia
 * (GET /parking-lots/{id}/reservations?status=&date=).
 *
 * Cada pedido mostra visitante (nome, e-mail, telefone se houver),
 * quando/duração/quantidade/observação e as ações conforme status e
 * horário: confirmar e recusar (motivo obrigatório) nos pendentes;
 * cancelar (motivo opcional) nas confirmadas futuras; concluir e
 * não compareceu depois que começa. Destrutivo pede confirmação na
 * tela; erro do servidor aparece no card sem perder o estado.
 *
 * No estúdio de beleza entra também a Agenda do estúdio
 * (studio-agenda-manager: profissionais, jornada, bloqueios e
 * agenda do dia/semana, recurso Pro); os outros tipos não mudam.
 *
 * Com a página aberta, o tempo real recarrega fila e lista em
 * silêncio quando uma reserva DESTE local muda: pedido novo entra na
 * fila sozinho e cancelamento do visitante reflete na hora, sem
 * mexer na configuração nem num diálogo ainda válido. Sem conexão,
 * vale recarregar ao abrir/agir, como antes.
 */
@Component({
  selector: 'app-reservation-manager',
  imports: [FormsModule, RouterLink, PlaceTypeBadge, NgTemplateOutlet, PlanLock, StudioAgendaManager],
  templateUrl: './reservation-manager.html',
  styleUrl: './reservation-manager.css',
})
export class ReservationManager implements OnInit, OnDestroy {
  private readonly accountSync = inject(AccountSyncService);
  private readonly toast = inject(ToastService);
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly reservations = inject(ReservationsService);
  private readonly realtime = inject(RealtimeService);
  private readonly route = inject(ActivatedRoute);
  private realtimeSubscription: { unsubscribe(): void } | null = null;
  private silentReloadTimer: ReturnType<typeof setTimeout> | null = null;
  private silentReloadInFlight = false;
  private silentReloadQueued = false;
  private lotId = '';

  readonly state = signal<ManagerState>('loading');
  readonly lot = signal<ParkingLotResponse | null>(null);
  readonly error = signal<string | null>(null);

  // Configuração (liga/desliga + capacidade)
  readonly settingsEnabled = signal(false);
  /** Input numérico: ngModel entrega number/null — nunca .trim() direto. */
  readonly settingsCapacity = signal<number | string | null>(10);
  readonly settingsSaving = signal(false);
  readonly settingsError = signal<string | null>(null);
  readonly settingsFeedback = signal<string | null>(null);

  // Fila de pendentes + lista filtrada
  readonly pending = signal<ReservationResponse[]>([]);
  readonly items = signal<ReservationResponse[]>([]);
  readonly statusFilter = signal<ReservationStatus | ''>('');
  readonly dateFilter = signal('');
  readonly listLoading = signal(false);
  readonly listError = signal<string | null>(null);

  // Ações sobre um pedido
  readonly busyIds = signal<ReadonlySet<string>>(new Set());
  readonly actionErrors = signal<ReadonlyMap<string, string>>(new Map());
  readonly dialog = signal<{ id: string; kind: DialogKind } | null>(null);
  readonly dialogReason = signal('');
  readonly dialogError = signal<string | null>(null);

  protected readonly statusFilters = RESERVATION_STATUS_FILTERS;

  readonly typeLabel = computed(() => placeTypeMeta(this.lot()?.type).label);
  /** Perfumaria não recebe reservas: a tela vira aviso e nem busca pedidos. */
  readonly isPerfumery = computed(() => this.lot()?.type === 'perfumery');
  readonly unit = computed(() => reservationUnit(this.lot()?.type));
  readonly pendingCount = computed(() => this.pending().length);
  /** Local ainda fora do ar: pedidos só chegam depois da aprovação. */
  readonly notLive = computed(() => {
    const status = this.lot()?.approvalStatus;
    return !!status && status !== 'approved';
  });
  /**
   * Cadeado de plano: reservas são do Plus para cima. Travado, a
   * configuração (ligar/capacidade) não salva, mas os pedidos que já
   * chegaram continuam visíveis e confirmar/recusar/cancelar/
   * concluir seguem liberados — cliente que já reservou não fica
   * sem resposta. 403 do servidor mostra a mensagem pt-BR dele.
   */
  readonly reservationsLocked = computed(() =>
    this.accountSync.isPlanLocked('reservations'),
  );
  readonly hasFilters = computed(
    () => this.statusFilter() !== '' || this.dateFilter() !== '',
  );

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.state.set('not-found');
      return;
    }
    this.lotId = id;
    this.load();
    this.realtimeSubscription = this.realtime.reservationChanged$.subscribe((event) => {
      // Evento de outro local não mexe nesta tela.
      if (event.placeId && event.placeId !== this.lotId) return;
      this.scheduleSilentReload();
    });
  }

  ngOnDestroy(): void {
    if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    this.realtimeSubscription?.unsubscribe();
  }

  retry(): void {
    this.load();
  }

  // ----- configuração -----

  saveSettings(): void {
    if (this.settingsSaving() || this.reservationsLocked()) return;
    const capacityText = String(this.settingsCapacity() ?? '').trim();
    const capacity = Number(capacityText);
    if (!capacityText || !Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
      this.settingsError.set(
        `Informe a capacidade de ${this.unit().plural} (de 1 a 200).`,
      );
      this.settingsFeedback.set(null);
      return;
    }
    this.settingsSaving.set(true);
    this.settingsError.set(null);
    this.settingsFeedback.set(null);
    this.reservations
      .updateSettings(this.lotId, { enabled: this.settingsEnabled(), capacity })
      .subscribe({
        next: (saved) => {
          this.settingsSaving.set(false);
          this.settingsEnabled.set(saved.reservationsEnabled);
          this.settingsCapacity.set(saved.reservationCapacity);
          this.lot.update((lot) =>
            lot
              ? {
                  ...lot,
                  reservationsEnabled: saved.reservationsEnabled,
                  reservationCapacity: saved.reservationCapacity,
                }
              : lot,
          );
          this.settingsFeedback.set(
            saved.reservationsEnabled
              ? `Reservas ligadas: até ${saved.reservationCapacity} ${this.unit().plural} ao mesmo tempo.`
              : 'Reservas desligadas: pedidos novos param de chegar.',
          );
        },
        error: (err: unknown) => {
          this.settingsSaving.set(false);
          this.settingsError.set(
            apiErrorMessage(err, 'Não foi possível salvar a configuração agora.'),
          );
        },
      });
  }

  /** Agenda do estúdio salvou: sincroniza liga/desliga + capacidade. */
  onStudioSettingsSaved(saved: ReservationSettingsResponse): void {
    this.settingsEnabled.set(saved.reservationsEnabled);
    this.settingsCapacity.set(saved.reservationCapacity);
    this.lot.update((lot) =>
      lot
        ? {
            ...lot,
            reservationsEnabled: saved.reservationsEnabled,
            reservationCapacity: saved.reservationCapacity,
            ...(saved.studioBookingEnabled !== undefined
              ? { studioBookingEnabled: saved.studioBookingEnabled }
              : {}),
            ...(saved.studioAutoConfirm !== undefined
              ? { studioAutoConfirm: saved.studioAutoConfirm }
              : {}),
            ...(saved.slotStepMinutes !== undefined
              ? { slotStepMinutes: saved.slotStepMinutes }
              : {}),
            ...(saved.minLeadMinutes !== undefined
              ? { minLeadMinutes: saved.minLeadMinutes }
              : {}),
          }
        : lot,
    );
  }

  /** Cancelou/reagendou na agenda: fila e lista refletem o servidor. */
  onStudioChanged(): void {
    this.loadPending(true);
    this.loadList(true);
  }

  /** "Corte + Barba · 75 min · R$ 80,00 · com Ana"; null = genérica. */
  serviceLine(reservation: ReservationResponse): string | null {
    const services = reservationServicesLabel(reservation);
    if (!services && !reservation.professionalName) return null;
    const parts: string[] = [];
    if (services) parts.push(services);
    if (reservation.professionalName) parts.push(`com ${reservation.professionalName}`);
    return parts.join(' · ');
  }

  // ----- filtros -----

  onStatusFilterChange(value: string): void {
    this.statusFilter.set(value as ReservationStatus | '');
    this.loadList();
  }

  onDateFilterChange(value: string): void {
    this.dateFilter.set(value);
    this.loadList();
  }

  clearFilters(): void {
    this.statusFilter.set('');
    this.dateFilter.set('');
    this.loadList();
  }

  // ----- apresentação -----

  statusLabel(reservation: ReservationResponse): string {
    return reservationStatusLabel(reservation.status);
  }

  statusClass(reservation: ReservationResponse): string {
    return reservationStatusClass(reservation.status);
  }

  whenLabel(reservation: ReservationResponse): string {
    return reservationWhenLabel(reservation);
  }

  durationLabel(reservation: ReservationResponse): string {
    return reservationDurationLabel(reservation.durationMinutes);
  }

  partyLabel(reservation: ReservationResponse): string {
    return reservationPartyLabel(reservation.placeType, reservation.partySize);
  }

  createdLabel(reservation: ReservationResponse): string {
    return reservationCreatedLabel(reservation);
  }

  whatsAppUrl(reservation: ReservationResponse): string | null {
    const digits = (reservation.phone ?? '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    return `https://wa.me/${digits.length <= 11 ? `55${digits}` : digits}`;
  }

  isBusy(id: string): boolean {
    return this.busyIds().has(id);
  }

  actionError(id: string): string | undefined {
    return this.actionErrors().get(id);
  }

  dialogFor(reservation: ReservationResponse): DialogKind | null {
    const dialog = this.dialog();
    return dialog && dialog.id === reservation.id ? dialog.kind : null;
  }

  // ----- ações conforme status e horário -----

  canConfirm(reservation: ReservationResponse): boolean {
    return reservation.status === 'pending' && reservationIsFuture(reservation);
  }

  canReject(reservation: ReservationResponse): boolean {
    return reservation.status === 'pending';
  }

  canCancel(reservation: ReservationResponse): boolean {
    return reservation.status === 'confirmed' && reservationIsFuture(reservation);
  }

  canComplete(reservation: ReservationResponse): boolean {
    return reservation.status === 'confirmed' && reservationHasStarted(reservation);
  }

  canNoShow(reservation: ReservationResponse): boolean {
    return reservation.status === 'confirmed' && reservationHasStarted(reservation);
  }

  confirm(reservation: ReservationResponse): void {
    this.runAction(reservation, 'confirm');
  }

  complete(reservation: ReservationResponse): void {
    this.runAction(reservation, 'complete');
  }

  openDialog(reservation: ReservationResponse, kind: DialogKind): void {
    this.dialog.set({ id: reservation.id, kind });
    this.dialogReason.set('');
    this.dialogError.set(null);
    this.setActionError(reservation.id, null);
  }

  closeDialog(): void {
    this.dialog.set(null);
    this.dialogReason.set('');
    this.dialogError.set(null);
  }

  submitDialog(reservation: ReservationResponse): void {
    const kind = this.dialogFor(reservation);
    if (!kind || this.isBusy(reservation.id)) return;
    const reason = this.dialogReason().trim();
    if (kind === 'reject' && !reason) {
      // Motivo obrigatório na recusa (o visitante vê a explicação).
      this.dialogError.set('Conte o motivo da recusa — o visitante vê essa mensagem.');
      return;
    }
    const action: OwnerReservationAction =
      kind === 'reject' ? 'reject' : kind === 'cancel' ? 'cancel' : 'no-show';
    this.runAction(reservation, action, reason || undefined);
  }

  private runAction(
    reservation: ReservationResponse,
    action: OwnerReservationAction,
    reason?: string,
  ): void {
    if (this.isBusy(reservation.id)) return;
    this.setBusy(reservation.id, true);
    this.setActionError(reservation.id, null);
    this.reservations.ownerAction(this.lotId, reservation.id, action, reason).subscribe({
      next: (updated) => {
        this.setBusy(reservation.id, false);
        this.closeDialog();
        this.applyUpdated(updated);
        this.toast.success(feedbackFor(action, updated));
        // Recarrega em silêncio para a fila e os filtros refletirem o
        // servidor; se falhar, o estado local já está certo.
        this.loadPending(true);
        this.loadList(true);
      },
      error: (err: unknown) => {
        this.setBusy(reservation.id, false);
        const message = apiErrorMessage(
          err,
          'Não foi possível concluir a ação agora. Tente de novo.',
        );
        if (this.dialogFor(reservation)) this.dialogError.set(message);
        else this.setActionError(reservation.id, message);
      },
    });
  }

  /** Atualiza o pedido nas duas listas (e tira da fila se decidiu). */
  private applyUpdated(updated: ReservationResponse): void {
    this.items.update((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
    this.pending.update((items) =>
      updated.status === 'pending'
        ? items.map((item) => (item.id === updated.id ? updated : item))
        : items.filter((item) => item.id !== updated.id),
    );
  }

  // ----- carregamento -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.getById(this.lotId).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        this.settingsEnabled.set(lot.reservationsEnabled ?? false);
        this.settingsCapacity.set(
          lot.reservationCapacity && lot.reservationCapacity > 0
            ? lot.reservationCapacity
            : 10,
        );
        this.state.set('ready');
        if (lot.type !== 'perfumery') {
          this.loadPending();
          this.loadList();
        }
      },
      error: (err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.state.set('not-found');
          return;
        }
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar o local agora.'));
      },
    });
  }

  /** Agrupa rajadas de eventos numa recarga só. */
  private scheduleSilentReload(): void {
    if (this.silentReloadTimer) return;
    this.silentReloadTimer = setTimeout(() => {
      this.silentReloadTimer = null;
      this.reloadSilently();
    }, 250);
  }

  /**
   * Fila + lista em silêncio (sem spinner, sem tocar na configuração
   * nem nos filtros). Falha mantém o que está na tela.
   */
  private reloadSilently(): void {
    if (this.state() === 'loading' || this.state() === 'not-found') return;
    if (this.state() === 'error') {
      this.load();
      return;
    }
    if (this.silentReloadInFlight) {
      this.silentReloadQueued = true;
      return;
    }
    this.silentReloadInFlight = true;
    let remaining = 2;
    const done = (): void => {
      remaining--;
      if (remaining > 0) return;
      this.silentReloadInFlight = false;
      if (this.silentReloadQueued) {
        this.silentReloadQueued = false;
        this.scheduleSilentReload();
      }
    };
    this.loadPending(true, done);
    this.loadList(true, done);
  }

  /**
   * Diálogo aberto (recusar/cancelar/não compareceu) só continua se o
   * status recarregado ainda combinar com ele — ex.: visitante
   * cancelou enquanto o dono digitava o motivo da recusa.
   */
  private closeDialogIfStale(items: ReservationResponse[]): void {
    const dialog = this.dialog();
    if (!dialog) return;
    const current = items.find((item) => item.id === dialog.id);
    if (!current) return; // fora do filtro atual: não é prova de mudança
    const expected = dialog.kind === 'reject' ? 'pending' : 'confirmed';
    if (current.status !== expected) this.closeDialog();
  }

  private loadPending(silent = false, onDone?: () => void): void {
    this.reservations.listForPlace(this.lotId, 'pending', '').subscribe({
      next: (response) => {
        const items = sortReservations(response.items ?? []);
        this.pending.set(items);
        this.closeDialogIfStale(items);
        onDone?.();
      },
      error: (err: unknown) => {
        if (!silent) {
          this.listError.set(
            apiErrorMessage(err, 'Não foi possível carregar os pedidos aguardando.'),
          );
        }
        onDone?.();
      },
    });
  }

  private loadList(silent = false, onDone?: () => void): void {
    if (!silent) {
      this.listLoading.set(true);
      this.listError.set(null);
    }
    this.reservations
      .listForPlace(this.lotId, this.statusFilter(), this.dateFilter())
      .subscribe({
        next: (response) => {
          this.listLoading.set(false);
          const items = sortReservations(response.items ?? []);
          this.items.set(items);
          this.closeDialogIfStale(items);
          onDone?.();
        },
        error: (err: unknown) => {
          this.listLoading.set(false);
          if (!silent) {
            this.listError.set(
              apiErrorMessage(err, 'Não foi possível carregar as reservas agora.'),
            );
          }
          onDone?.();
        },
      });
  }

  private setBusy(id: string, busy: boolean): void {
    this.busyIds.update((ids) => {
      const next = new Set(ids);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  private setActionError(id: string, message: string | null): void {
    this.actionErrors.update((errors) => {
      const next = new Map(errors);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });
  }
}

/** Próximas primeiro (da mais perto), depois o passado recente. */
function sortReservations(items: ReservationResponse[]): ReservationResponse[] {
  const now = Date.now();
  return [...items].sort((a, b) => {
    const aStart = new Date(a.startsAtUtc).getTime();
    const bStart = new Date(b.startsAtUtc).getTime();
    const aFuture = aStart > now;
    const bFuture = bStart > now;
    if (aFuture && bFuture) return aStart - bStart;
    if (aFuture) return -1;
    if (bFuture) return 1;
    return bStart - aStart;
  });
}

function feedbackFor(
  action: OwnerReservationAction,
  reservation: ReservationResponse,
): string {
  switch (action) {
    case 'confirm':
      return `Reserva de ${reservation.visitorName} confirmada. O visitante foi avisado.`;
    case 'reject':
      return `Pedido de ${reservation.visitorName} recusado, com o motivo enviado.`;
    case 'cancel':
      return `Reserva de ${reservation.visitorName} cancelada. O visitante foi avisado.`;
    case 'complete':
      return `Reserva de ${reservation.visitorName} concluída.`;
    case 'no-show':
      return `Reserva de ${reservation.visitorName} marcada como não compareceu.`;
  }
}
