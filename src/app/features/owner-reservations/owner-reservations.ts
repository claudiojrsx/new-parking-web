import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import {
  OwnerReservationAction,
  ReservationsService,
} from '../../core/reservations.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { formatMenuPrice } from '../../shared/menu';
import {
  OwnerReservationPeriod,
  OwnerReservationPlace,
  ReservationResponse,
  ReservationStatus,
} from '../../shared/models';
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

type CentralState = 'loading' | 'ready' | 'unavailable' | 'error';
type DialogKind = 'reject' | 'cancel' | 'noShow';

interface DayGroup {
  key: string;
  label: string;
  items: ReservationResponse[];
}

const PERIODS: { value: OwnerReservationPeriod; label: string }[] = [
  { value: 'today', label: 'Hoje' },
  { value: 'upcoming', label: 'Próximas' },
  { value: 'past', label: 'Passadas' },
  { value: 'all', label: 'Todas' },
];

const SP = 'America/Sao_Paulo';

/**
 * Central de reservas do dono (/reservas-recebidas): as reservas de
 * TODOS os locais dele numa tela só, via
 * GET /me/owner-reservations?placeId=&status=&period=&search=.
 *
 * Cabeçalho com contadores (pendentes aguardando decisão, hoje e
 * próximas — clicáveis, viram filtro), abas de período, filtro por
 * local (com pendentes de cada um), filtro por status e busca por
 * cliente com debounce. A lista agrupa por dia (Hoje/Amanhã/data,
 * fuso America/Sao_Paulo) e cada card decide na hora pelas rotas
 * existentes do local (confirmar/recusar com motivo/cancelar/
 * concluir/não compareceu), com atalho "Abrir no local" para o
 * gerenciador daquele local (/meus-locais/:id/reservas), onde mora a
 * configuração.
 *
 * Tempo real: reservationChanged do hub recarrega lista e
 * contadores em silêncio (debounce), sem F5 e sem fechar um diálogo
 * ainda válido. API antiga sem a rota (404) mostra estado honesto
 * apontando para Reservas em cada local — nada de tela quebrada.
 */
@Component({
  selector: 'app-owner-reservations',
  imports: [FormsModule, RouterLink, PlaceTypeBadge],
  templateUrl: './owner-reservations.html',
  styleUrl: './owner-reservations.css',
})
export class OwnerReservations implements OnInit, OnDestroy {
  private readonly reservations = inject(ReservationsService);
  private readonly realtime = inject(RealtimeService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private realtimeSubscription: { unsubscribe(): void } | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private silentTimer: ReturnType<typeof setTimeout> | null = null;
  private loadGeneration = 0;

  readonly state = signal<CentralState>('loading');
  readonly error = signal<string | null>(null);
  readonly listLoading = signal(false);
  readonly listError = signal<string | null>(null);

  readonly items = signal<ReservationResponse[]>([]);
  readonly places = signal<OwnerReservationPlace[]>([]);
  /** Contadores globais (todos os locais); null = ainda não carregou. */
  readonly pendingCount = signal<number | null>(null);
  readonly todayCount = signal<number | null>(null);
  readonly upcomingCount = signal<number | null>(null);

  readonly period = signal<OwnerReservationPeriod>('today');
  readonly placeId = signal('');
  readonly statusFilter = signal<ReservationStatus | ''>('');
  readonly searchText = signal('');

  readonly busyIds = signal<ReadonlySet<string>>(new Set());
  readonly actionErrors = signal<ReadonlyMap<string, string>>(new Map());
  readonly dialog = signal<{ id: string; kind: DialogKind } | null>(null);
  readonly dialogReason = signal('');
  readonly dialogError = signal<string | null>(null);

  protected readonly periods = PERIODS;
  protected readonly statusFilters = RESERVATION_STATUS_FILTERS;

  readonly hasFilters = computed(
    () =>
      this.placeId() !== '' || this.statusFilter() !== '' || this.searchText().trim() !== '',
  );
  readonly hasPlaces = computed(() => this.places().length > 0);

  /** Agrupado por dia no fuso de São Paulo, na ordem da lista. */
  readonly groups = computed<DayGroup[]>(() => {
    const groups: DayGroup[] = [];
    const byKey = new Map<string, DayGroup>();
    for (const item of sortItems(this.items(), this.period())) {
      const start = new Date(item.startsAtUtc);
      const key = Number.isNaN(start.getTime()) ? 'sem-data' : spDateKey(start);
      let group = byKey.get(key);
      if (!group) {
        group = { key, label: dayLabel(start), items: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  });

  ngOnInit(): void {
    const placeId = this.route.snapshot.queryParamMap.get('placeId');
    if (placeId) this.placeId.set(placeId);
    this.load();
    this.realtimeSubscription = this.realtime.reservationChanged$.subscribe(() =>
      this.scheduleSilentReload(),
    );
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.silentTimer) clearTimeout(this.silentTimer);
    this.realtimeSubscription?.unsubscribe();
  }

  retry(): void {
    this.load();
  }

  // ----- filtros -----

  setPeriod(period: OwnerReservationPeriod): void {
    if (this.period() === period) return;
    this.period.set(period);
    this.loadList();
  }

  /** Contador de pendentes: fila de decisão (todos os períodos). */
  showPending(): void {
    this.period.set('all');
    this.statusFilter.set('pending');
    this.loadList();
  }

  onPlaceChange(value: string): void {
    this.placeId.set(value);
    this.loadList();
  }

  onStatusChange(value: string): void {
    this.statusFilter.set(value as ReservationStatus | '');
    this.loadList();
  }

  onSearchChange(value: string): void {
    this.searchText.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.loadList();
    }, 350);
  }

  clearFilters(): void {
    this.placeId.set('');
    this.statusFilter.set('');
    this.searchText.set('');
    this.loadList();
  }

  placeOptionLabel(place: OwnerReservationPlace): string {
    return place.pendingCount > 0
      ? `${place.name} · ${place.pendingCount} ${place.pendingCount === 1 ? 'pendente' : 'pendentes'}`
      : place.name;
  }

  emptyLabel(): string {
    if (!this.hasPlaces()) {
      return 'Você ainda não tem locais cadastrados. Cadastre um local em Meus locais e as reservas dele aparecem aqui.';
    }
    if (this.hasFilters()) {
      return 'Nenhuma reserva com esses filtros. Tente outro local, status ou nome de cliente.';
    }
    switch (this.period()) {
      case 'today':
        return 'Nenhuma reserva para hoje. Pedido novo aparece aqui na hora e chega um aviso para você.';
      case 'upcoming':
        return 'Nenhuma reserva próxima. Quando alguém pedir mesa, vaga ou horário nos seus locais, aparece aqui.';
      case 'past':
        return 'Nenhuma reserva passada por aqui ainda.';
      default:
        return 'Ainda não chegou nenhum pedido de reserva nos seus locais.';
    }
  }

  // ----- apresentação do card -----

  typeLabel(reservation: ReservationResponse): string {
    return placeTypeMeta(reservation.placeType).label;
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

  durationLabel(reservation: ReservationResponse): string {
    return reservationDurationLabel(reservation.durationMinutes);
  }

  /** "Mesa para 4 pessoas" / "Vaga para 2 veículos" / "Horário". */
  partyLine(reservation: ReservationResponse): string {
    const unit = reservationUnit(reservation.placeType);
    const label = unit.singular.charAt(0).toUpperCase() + unit.singular.slice(1);
    if (reservation.placeType === 'beautyStudio' && reservation.services?.length) {
      return label;
    }
    return `${label} para ${reservationPartyLabel(reservation.placeType, reservation.partySize)}`;
  }

  /** Serviços do agendamento (snapshot), um por linha do card. */
  serviceLines(reservation: ReservationResponse): string[] {
    if (reservation.services?.length) {
      return reservation.services.map(
        (service) =>
          `${service.name} · ${reservationDurationLabel(service.durationMinutes)} · ${formatMenuPrice(service.price)}`,
      );
    }
    if (reservation.serviceName) {
      const parts = [reservation.serviceName];
      if (reservation.serviceDurationMinutes) {
        parts.push(reservationDurationLabel(reservation.serviceDurationMinutes));
      }
      if (reservation.servicePrice) parts.push(formatMenuPrice(reservation.servicePrice));
      return [parts.join(' · ')];
    }
    return [];
  }

  /** Total do agendamento; null = sem total para mostrar. */
  totalLabel(reservation: ReservationResponse): string | null {
    const total =
      reservation.totalPrice ??
      reservation.servicePrice ??
      (reservation.services?.length
        ? reservation.services.reduce((sum, service) => sum + (service.price || 0), 0)
        : null);
    if (total === null || total === undefined) return null;
    return formatMenuPrice(total);
  }

  createdLabel(reservation: ReservationResponse): string {
    return reservationCreatedLabel(reservation);
  }

  whatsAppUrl(reservation: ReservationResponse): string | null {
    const digits = (reservation.phone ?? '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    return `https://wa.me/${digits.length <= 11 ? `55${digits}` : digits}`;
  }

  telUrl(reservation: ReservationResponse): string | null {
    const digits = (reservation.phone ?? '').replace(/\D/g, '');
    return digits.length >= 8 ? `tel:+${digits.length <= 11 ? `55${digits}` : digits}` : null;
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

  // ----- ações conforme status e horário (rotas do local) -----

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
      this.dialogError.set('Conte o motivo da recusa — o cliente vê essa mensagem.');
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
    this.reservations
      .ownerAction(reservation.placeId, reservation.id, action, reason)
      .subscribe({
        next: (updated) => {
          this.setBusy(reservation.id, false);
          this.closeDialog();
          this.items.update((items) =>
            items.map((item) =>
              item.id === updated.id ? { ...item, ...updated } : item,
            ),
          );
          this.toast.success(feedbackFor(action, updated));
          // Contadores, badge e filtros refletem o servidor.
          this.loadList(true);
          this.loadCounts(true);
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

  // ----- carregamento -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.loadList();
    this.loadCounts(true);
  }

  private loadList(silent = false): void {
    const generation = ++this.loadGeneration;
    if (!silent) {
      this.listLoading.set(true);
      this.listError.set(null);
    }
    this.reservations
      .listOwner({
        placeId: this.placeId() || undefined,
        status: this.statusFilter(),
        period: this.period(),
        search: this.searchText(),
      })
      .subscribe({
        next: (response) => {
          if (generation !== this.loadGeneration) return;
          this.listLoading.set(false);
          this.items.set(response.items ?? []);
          this.places.set(response.places ?? []);
          this.pendingCount.set(response.pendingCount ?? null);
          if (typeof response.todayCount === 'number') {
            this.todayCount.set(response.todayCount);
          }
          if (typeof response.upcomingCount === 'number') {
            this.upcomingCount.set(response.upcomingCount);
          }
          this.closeDialogIfStale(this.items());
          this.state.set('ready');
        },
        error: (err: unknown) => {
          if (generation !== this.loadGeneration) return;
          this.listLoading.set(false);
          if (err instanceof HttpErrorResponse && err.status === 404) {
            // API antiga, sem a central: estado honesto, sem retry em loop.
            this.state.set('unavailable');
            return;
          }
          const message = apiErrorMessage(
            err,
            'Não foi possível carregar as reservas agora.',
          );
          if (this.state() === 'ready') {
            if (!silent) this.listError.set(message);
          } else {
            this.state.set('error');
            this.error.set(message);
          }
        },
      });
  }

  /**
   * Contadores Hoje/Próximas: a resposta da lista já traz
   * todayCount/upcomingCount quando a API manda; sem eles, conta
   * pelos itens de chamadas sem filtro (dono tem poucos locais —
   * duas chamadas leves, sem polling).
   */
  private loadCounts(silent = false): void {
    void silent;
    for (const period of ['today', 'upcoming'] as const) {
      this.reservations.listOwner({ period }).subscribe({
        next: (response) => {
          const count =
            period === 'today' ? response.todayCount : response.upcomingCount;
          const value = typeof count === 'number' ? count : (response.items?.length ?? 0);
          if (period === 'today') this.todayCount.set(value);
          else this.upcomingCount.set(value);
          if (typeof response.pendingCount === 'number') {
            this.pendingCount.set(response.pendingCount);
          }
          if (response.places?.length && this.places().length === 0) {
            this.places.set(response.places);
          }
        },
        error: () => undefined, // contador é apoio; a lista manda no erro
      });
    }
  }

  /** Agrupa rajadas do tempo real numa recarga silenciosa só. */
  private scheduleSilentReload(): void {
    if (this.silentTimer) return;
    this.silentTimer = setTimeout(() => {
      this.silentTimer = null;
      if (this.state() === 'unavailable') return;
      if (this.state() === 'error') {
        this.load();
        return;
      }
      this.loadList(true);
      this.loadCounts(true);
    }, 300);
  }

  /**
   * Diálogo aberto só continua se o status recarregado ainda combinar
   * (ex.: cliente cancelou enquanto o dono digitava a recusa).
   */
  private closeDialogIfStale(items: ReservationResponse[]): void {
    const dialog = this.dialog();
    if (!dialog) return;
    const current = items.find((item) => item.id === dialog.id);
    if (!current) return;
    const expected = dialog.kind === 'reject' ? 'pending' : 'confirmed';
    if (current.status !== expected) this.closeDialog();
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

/**
 * Ordem da lista: passadas da mais recente para a mais antiga; nos
 * demais períodos, do início mais perto para o mais longe — em
 * "Todas", o que ainda vem primeiro e o passado depois.
 */
function sortItems(
  items: ReservationResponse[],
  period: OwnerReservationPeriod,
): ReservationResponse[] {
  const now = Date.now();
  return [...items].sort((a, b) => {
    const aStart = new Date(a.startsAtUtc).getTime();
    const bStart = new Date(b.startsAtUtc).getTime();
    if (period === 'past') return bStart - aStart;
    if (period === 'all') {
      const aFuture = aStart >= now;
      const bFuture = bStart >= now;
      if (aFuture && bFuture) return aStart - bStart;
      if (aFuture) return -1;
      if (bFuture) return 1;
      return bStart - aStart;
    }
    return aStart - bStart;
  });
}

function spDateKey(date: Date): string {
  return date.toLocaleDateString('en-CA', { timeZone: SP });
}

/** "Hoje", "Amanhã", "Ontem" ou "sex., 02/01/2027" (São Paulo). */
function dayLabel(date: Date): string {
  if (Number.isNaN(date.getTime())) return 'Sem data';
  const key = spDateKey(date);
  const today = spDateKey(new Date());
  if (key === today) return 'Hoje';
  const tomorrow = spDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
  if (key === tomorrow) return 'Amanhã';
  const yesterday = spDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
  if (key === yesterday) return 'Ontem';
  return date.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: SP,
  });
}

function feedbackFor(
  action: OwnerReservationAction,
  reservation: ReservationResponse,
): string {
  switch (action) {
    case 'confirm':
      return `Reserva de ${reservation.visitorName} confirmada. O cliente foi avisado.`;
    case 'reject':
      return `Pedido de ${reservation.visitorName} recusado, com o motivo enviado.`;
    case 'cancel':
      return `Reserva de ${reservation.visitorName} cancelada. O cliente foi avisado.`;
    case 'complete':
      return `Reserva de ${reservation.visitorName} concluída.`;
    case 'no-show':
      return `Reserva de ${reservation.visitorName} marcada como não compareceu.`;
  }
}
