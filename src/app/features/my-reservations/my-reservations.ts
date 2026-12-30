import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { RealtimeService } from '../../core/realtime.service';
import { ReservationsService } from '../../core/reservations.service';
import { ToastService } from '../../core/toast.service';
import { ReservationResponse } from '../../shared/models';
import { PlaceTypeBadge } from '../../shared/place-type';
import { serviceDurationLabel } from '../../shared/studio-booking';
import {
  CALENDAR_ICON_PATHS,
  reservationCreatedLabel,
  reservationDurationLabel,
  reservationPartyLabel,
  reservationStatusClass,
  reservationStatusLabel,
  reservationUnit,
  reservationWhenLabel,
  visitorCanCancel,
} from '../../shared/reservations';

type MyReservationsState = 'loading' | 'ready' | 'error';

/**
 * Minhas reservas (/minhas-reservas, só logado): pedidos de mesa/vaga
 * da conta (GET /me/reservations), separados em próximas (aguardando
 * ou confirmadas, ainda por vir, da mais perto para a mais longe) e
 * histórico (desfechos e as que já passaram, recentes primeiro).
 *
 * Status em pt-BR com selo no tema, motivo quando o local recusou ou
 * cancelou, link para a página do local e cancelar (aguardando ou
 * confirmada futura) com confirmação na tela — erro do servidor
 * aparece no card sem perder o estado. Vazio amigável com atalho
 * para a busca.
 *
 * Com a página aberta, o tempo real recarrega em silêncio quando uma
 * reserva muda (dono confirmou/recusou/cancelou): o selo troca
 * sozinho, sem skeleton piscando. Sem conexão, vale recarregar ao
 * abrir/navegar, como antes.
 */
@Component({
  selector: 'app-my-reservations',
  imports: [RouterLink, PlaceTypeBadge, NgTemplateOutlet],
  templateUrl: './my-reservations.html',
  styleUrl: './my-reservations.css',
})
export class MyReservations implements OnInit {
  private readonly reservations = inject(ReservationsService);
  private readonly toast = inject(ToastService);
  private readonly realtime = inject(RealtimeService);
  private readonly destroyRef = inject(DestroyRef);
  private silentReloadTimer: ReturnType<typeof setTimeout> | null = null;
  private silentReloadInFlight = false;
  private silentReloadQueued = false;

  protected readonly calendarPaths = CALENDAR_ICON_PATHS;

  readonly state = signal<MyReservationsState>('loading');
  readonly error = signal<string | null>(null);
  readonly items = signal<ReservationResponse[]>([]);
  /** Reserva com a confirmação de cancelamento aberta. */
  readonly confirmCancelId = signal<string | null>(null);
  /** Reservas com cancelamento em andamento. */
  readonly cancellingIds = signal<ReadonlySet<string>>(new Set());
  /** Erro do último cancelamento, por reserva. */
  readonly cancelErrors = signal<ReadonlyMap<string, string>>(new Map());

  /** Próximas: aguardando/confirmadas que ainda não começaram. */
  readonly upcoming = computed<ReservationResponse[]>(() =>
    this.items()
      .filter(
        (item) =>
          (item.status === 'pending' || item.status === 'confirmed') &&
          new Date(item.startsAtUtc).getTime() > Date.now(),
      )
      .sort(
        (a, b) =>
          new Date(a.startsAtUtc).getTime() - new Date(b.startsAtUtc).getTime(),
      ),
  );

  /** Histórico: todo o resto, recentes primeiro. */
  readonly history = computed<ReservationResponse[]>(() => {
    const upcomingIds = new Set(this.upcoming().map((item) => item.id));
    return this.items()
      .filter((item) => !upcomingIds.has(item.id))
      .sort(
        (a, b) =>
          new Date(b.startsAtUtc).getTime() - new Date(a.startsAtUtc).getTime(),
      );
  });

  ngOnInit(): void {
    this.load();
    const realtime = this.realtime.reservationChanged$.subscribe(() =>
      this.scheduleSilentReload(),
    );
    this.destroyRef.onDestroy(() => {
      realtime.unsubscribe();
      if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    });
  }

  retry(): void {
    this.load();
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

  partyLabel(reservation: ReservationResponse): string {
    return reservationPartyLabel(reservation.placeType, reservation.partySize);
  }

  createdLabel(reservation: ReservationResponse): string {
    return reservationCreatedLabel(reservation);
  }

  /** "Corte · 45 min · com Ana" (agenda do estúdio); null = genérica. */
  serviceLine(reservation: ReservationResponse): string | null {
    if (!reservation.serviceName && !reservation.professionalName) return null;
    const parts: string[] = [];
    if (reservation.serviceName) parts.push(reservation.serviceName);
    if (reservation.serviceDurationMinutes) {
      parts.push(serviceDurationLabel(reservation.serviceDurationMinutes));
    }
    if (reservation.professionalName) parts.push(`com ${reservation.professionalName}`);
    return parts.join(' · ');
  }

  unitOfDefinite(reservation: ReservationResponse): string {
    return reservationUnit(reservation.placeType).ofDefinite;
  }

  canCancel(reservation: ReservationResponse): boolean {
    return visitorCanCancel(reservation);
  }

  isCancelling(id: string): boolean {
    return this.cancellingIds().has(id);
  }

  cancelError(id: string): string | undefined {
    return this.cancelErrors().get(id);
  }

  askCancel(reservation: ReservationResponse): void {
    this.setCancelError(reservation.id, null);
    this.confirmCancelId.set(reservation.id);
  }

  dismissCancel(): void {
    this.confirmCancelId.set(null);
  }

  cancel(reservation: ReservationResponse): void {
    if (this.isCancelling(reservation.id)) return;
    this.setCancelling(reservation.id, true);
    this.setCancelError(reservation.id, null);
    this.reservations.cancelMine(reservation.id).subscribe({
      next: (updated) => {
        this.setCancelling(reservation.id, false);
        this.confirmCancelId.set(null);
        this.items.update((items) =>
          items.map((item) => (item.id === updated.id ? updated : item)),
        );
        this.toast.success(
          `Reserva em ${updated.placeName} cancelada. O local foi avisado.`,
        );
      },
      error: (err: unknown) => {
        this.setCancelling(reservation.id, false);
        this.setCancelError(
          reservation.id,
          apiErrorMessage(err, 'Não foi possível cancelar agora. Tente de novo.'),
        );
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
   * Recarrega sem skeleton: a lista atual fica até a nova chegar.
   * Confirmação de cancelamento aberta só continua se a reserva
   * ainda puder ser cancelada; feedback e erros por card ficam.
   * Falha em silêncio — a lista atual continua valendo.
   */
  private reloadSilently(): void {
    if (this.state() === 'loading') return; // a carga inicial já traz
    if (this.state() === 'error') {
      this.load();
      return;
    }
    if (this.silentReloadInFlight) {
      this.silentReloadQueued = true;
      return;
    }
    this.silentReloadInFlight = true;
    this.reservations.listMine().subscribe({
      next: (response) => {
        const items = response.items ?? [];
        this.items.set(items);
        this.state.set('ready');
        const confirmId = this.confirmCancelId();
        if (confirmId) {
          const current = items.find((item) => item.id === confirmId);
          if (!current || !visitorCanCancel(current)) this.confirmCancelId.set(null);
        }
        this.finishSilentReload();
      },
      error: () => this.finishSilentReload(),
    });
  }

  private finishSilentReload(): void {
    this.silentReloadInFlight = false;
    if (this.silentReloadQueued) {
      this.silentReloadQueued = false;
      this.scheduleSilentReload();
    }
  }

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.reservations.listMine().subscribe({
      next: (response) => {
        this.items.set(response.items ?? []);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        this.state.set('error');
        this.error.set(
          apiErrorMessage(err, 'Não foi possível carregar suas reservas agora.'),
        );
      },
    });
  }

  private setCancelling(id: string, cancelling: boolean): void {
    this.cancellingIds.update((ids) => {
      const next = new Set(ids);
      if (cancelling) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  private setCancelError(id: string, message: string | null): void {
    this.cancelErrors.update((errors) => {
      const next = new Map(errors);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });
  }
}
