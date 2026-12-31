import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccountSyncService } from '../../../core/account-sync.service';
import { apiErrorMessage } from '../../../core/api-error';
import { ParkingLotsService } from '../../../core/parking-lots.service';
import { RealtimeService } from '../../../core/realtime.service';
import { ReservationsService } from '../../../core/reservations.service';
import { ToastService } from '../../../core/toast.service';
import { LiveStatus, ParkingLotResponse } from '../../../shared/models';
import {
  LIVE_STATUS_OPTIONS,
  LiveStatusChip,
  PlaceTags,
  PlaceTypeBadge,
  liveStatusLabel,
  menuLabel,
  priceLevelLabel,
} from '../../../shared/place-type';
import { AmenityChips } from '../../../shared/amenities';
import { isMenuOrderingType } from '../../../shared/menu-orders';
import { OpeningBadge } from '../../../shared/opening-badge';
import { ParkingPhoto } from '../../../shared/parking-photo';
import { RatingStars } from '../../../shared/rating-stars';
import {
  APPROVAL_META,
  ApprovalBadge,
  ApprovalStatus,
  VerifiedBadge,
  approvalStatusOf,
  isPlaceLive,
} from '../../../shared/approval';
import {
  OWNER_ACCESS_META,
  OwnerAccessBadge,
  OwnerRequestSummary,
} from '../../../shared/owner-access';

@Component({
  selector: 'app-parking-lot-list',
  imports: [CurrencyPipe, DatePipe, FormsModule, RouterLink, ParkingPhoto, OpeningBadge, AmenityChips, RatingStars, PlaceTypeBadge, LiveStatusChip, PlaceTags, ApprovalBadge, VerifiedBadge, OwnerAccessBadge, OwnerRequestSummary],
  templateUrl: './parking-lot-list.html',
  styleUrl: './parking-lot-list.css',
})
export class ParkingLotList implements OnInit {
  private readonly service = inject(ParkingLotsService);
  private readonly toast = inject(ToastService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly realtime = inject(RealtimeService);
  private readonly reservations = inject(ReservationsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private pendingBadgeTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingBadgeInFlight = false;
  private pendingBadgeQueued = false;

  /**
   * Acesso de dono: quem não pode criar locais (pending/rejected/none
   * sem locais) vê o status aqui, sem botão de novo local quebrado.
   * null = ainda não sabemos (retrato antigo); não esconde dono.
   */
  readonly ownerStatus = this.accountSync.ownerAccessStatus;
  readonly ownerRequest = this.accountSync.ownerRequest;
  readonly canCreatePlaces = this.accountSync.canCreatePlaces;
  readonly ownerMeta = computed(() => OWNER_ACCESS_META[this.ownerStatus()]);
  /** Badge de pendentes no atalho da central de reservas. */
  readonly ownerReservationsBadge = this.reservations.ownerPendingBadge;

  readonly lots = signal<ParkingLotResponse[]>([]);
  /** Texto da pesquisa em Meus locais (filtra no aparelho, sem chamar a API). */
  readonly searchText = signal('');
  readonly filteredLots = computed(() => {
    const term = normalizeSearch(this.searchText());
    if (!term) return this.lots();
    return this.lots().filter((lot) =>
      normalizeSearch(
        [lot.name, lot.address, lot.neighborhood ?? '', lot.description ?? '', ...(lot.tags ?? [])].join(' '),
      ).includes(term),
    );
  });
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  /** Ids com PATCH de disponibilidade/movimento em andamento. */
  readonly savingIds = signal<ReadonlySet<string>>(new Set());
  readonly liveStatusOptions = LIVE_STATUS_OPTIONS;
  /** Rótulo do botão de itens: Cardápio × Serviços × Produtos (perfumaria). */
  protected readonly menuLabel = menuLabel;
  /** Comanda digital: só tipos de comida têm botão Pedidos. */
  protected readonly isMenuOrderingType = isMenuOrderingType;
  readonly deletingId = signal<string | null>(null);
  readonly confirmDeleteId = signal<string | null>(null);
  /** Painel de transferência aberto (id do local) e campos dele. */
  readonly transferId = signal<string | null>(null);
  readonly transferringId = signal<string | null>(null);
  transferEmail = '';
  transferConfirmEmail = '';
  /** Recusado com o painel "corrigir e reenviar" aberto. */
  readonly confirmResubmitId = signal<string | null>(null);
  readonly resubmittingId = signal<string | null>(null);
  /** Aviso de chegada (local recém-criado aguardando aprovação etc.). */
  readonly arrivalNotice = signal<string | null>(null);
  /** Valor digitado no campo de vagas livres, por local. */
  readonly drafts: Record<string, number> = {};

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const created = params.get('criado');
    const createdLive = params.get('criadoNoAr');
    const resubmitted = params.get('reenviado');
    if (created) {
      this.arrivalNotice.set(
        `“${created}” foi cadastrado e está aguardando aprovação da administração. ` +
          'Ele ainda não aparece na busca pública — quando for aprovado, entra no ar com o selo de local verificado.',
      );
    } else if (createdLive) {
      this.arrivalNotice.set(`“${createdLive}” foi cadastrado e já está no ar na busca pública.`);
    } else if (resubmitted) {
      this.arrivalNotice.set(
        `“${resubmitted}” foi reenviado para aprovação. Ele volta à busca pública quando a administração aprovar.`,
      );
    }
    // Status de dono fresco (pode ter sido aprovado desde o login).
    void this.accountSync.loadProfile().catch(() => undefined);
    this.load();
    // Tempo real: reserva nova/decidida atualiza o badge de pendentes
    // do card sem recarregar a página (ver refreshPendingBadges).
    const realtime = this.realtime.reservationChanged$.subscribe(() =>
      this.schedulePendingBadgeRefresh(),
    );
    this.destroyRef.onDestroy(() => {
      realtime.unsubscribe();
      if (this.pendingBadgeTimer) clearTimeout(this.pendingBadgeTimer);
    });
  }

  statusOf(lot: ParkingLotResponse): ApprovalStatus {
    return approvalStatusOf(lot);
  }

  statusHint(lot: ParkingLotResponse): string {
    return APPROVAL_META[this.statusOf(lot)].ownerHint;
  }

  isLive(lot: ParkingLotResponse): boolean {
    return isPlaceLive(lot);
  }

  askResubmit(id: string): void {
    this.confirmResubmitId.set(id);
  }

  cancelResubmit(): void {
    this.confirmResubmitId.set(null);
  }

  /** Reenvia o recusado para análise (POST .../submit-review). */
  resubmit(lot: ParkingLotResponse): void {
    if (this.resubmittingId()) return;
    this.resubmittingId.set(lot.id);
    this.error.set(null);
    this.service.submitReview(lot.id).subscribe({
      next: (updated) => {
        this.lots.update((lots) =>
          lots.map((item) =>
            item.id === lot.id
              ? {
                  ...item,
                  ...(updated && typeof updated === 'object' ? updated : {}),
                  approvalStatus: updated?.approvalStatus ?? 'pending',
                  rejectionReason: updated?.rejectionReason ?? null,
                }
              : item,
          ),
        );
        this.resubmittingId.set(null);
        this.confirmResubmitId.set(null);
        this.toast.success(
          `“${lot.name}” foi reenviado e está aguardando aprovação. Ele volta à busca pública quando for aprovado.`,
        );
      },
      error: (err: unknown) => {
        this.resubmittingId.set(null);
        this.error.set(
          apiErrorMessage(err, 'Não foi possível reenviar para aprovação. Tente de novo.'),
        );
      },
    });
  }

  /** Copia o link público (só faz sentido com o local no ar). */
  async copyPublicLink(lot: ParkingLotResponse): Promise<void> {
    const url = `${window.location.origin}/local/${lot.id}`;
    try {
      await navigator.clipboard.writeText(url);
      this.toast.success(`Link público de “${lot.name}” copiado.`);
    } catch {
      window.prompt('Copie o link público do local:', url);
    }
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.service.listMine().subscribe({
      next: (lots) => {
        this.lots.set(lots);
        for (const lot of lots) {
          if (lot.availability) this.drafts[lot.id] = lot.availability.availableSpots;
        }
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar seus locais.'));
      },
    });
  }

  /** Agrupa rajadas de eventos numa conferência só. */
  private schedulePendingBadgeRefresh(): void {
    if (this.pendingBadgeTimer) return;
    this.pendingBadgeTimer = setTimeout(() => {
      this.pendingBadgeTimer = null;
      this.refreshPendingBadges();
    }, 250);
  }

  /**
   * Atualiza só o badge de reservas pendentes de cada card, em
   * silêncio: busca a lista e funde apenas pendingReservationsCount
   * por id — sem skeleton, sem mexer em vagas digitadas (drafts),
   * movimento ou qualquer outro campo que a pessoa esteja vendo.
   * Falha em silêncio; abrir a página de novo corrige.
   */
  private refreshPendingBadges(): void {
    if (this.loading()) {
      // A carga inicial ainda está a caminho: confere depois dela.
      this.schedulePendingBadgeRefresh();
      return;
    }
    if (this.pendingBadgeInFlight) {
      this.pendingBadgeQueued = true;
      return;
    }
    this.pendingBadgeInFlight = true;
    this.service.listMine().subscribe({
      next: (lots) => {
        const counts = new Map(lots.map((lot) => [lot.id, lot.pendingReservationsCount]));
        this.lots.update((current) =>
          current.map((lot) =>
            counts.has(lot.id)
              ? { ...lot, pendingReservationsCount: counts.get(lot.id) }
              : lot,
          ),
        );
        this.finishPendingBadgeRefresh();
      },
      error: () => this.finishPendingBadgeRefresh(),
    });
  }

  private finishPendingBadgeRefresh(): void {
    this.pendingBadgeInFlight = false;
    if (this.pendingBadgeQueued) {
      this.pendingBadgeQueued = false;
      this.schedulePendingBadgeRefresh();
    }
  }

  occupancy(lot: ParkingLotResponse): number {
    if (!lot.availability) return 0;
    const { totalSpots, availableSpots } = lot.availability;
    if (totalSpots <= 0) return 0;
    return Math.round(((totalSpots - availableSpots) / totalSpots) * 100);
  }

  priceLevel(lot: ParkingLotResponse): string | null {
    return priceLevelLabel(lot.priceLevel);
  }

  /**
   * Controle rápido do movimento agora (tipos que não são estacionamento), em um toque:
   * otimista, com rollback e erro se a API recusar.
   */
  setLiveStatus(lot: ParkingLotResponse, status: LiveStatus): void {
    if (lot.liveStatus === status || this.savingIds().has(lot.id)) return;
    const previous = {
      liveStatus: lot.liveStatus,
      liveStatusUpdatedAt: lot.liveStatusUpdatedAt,
    };
    this.error.set(null);
    this.setSaving(lot.id, true);
    this.patchLiveStatus(lot.id, status, new Date().toISOString());

    this.service.updateLiveStatus(lot.id, { liveStatus: status }).subscribe({
      next: (updated) => {
        // A API pode devolver o local inteiro ou só o movimento.
        if (updated && typeof updated === 'object' && 'name' in updated) {
          this.lots.update((lots) =>
            lots.map((item) =>
              item.id === lot.id ? { ...item, ...(updated as ParkingLotResponse) } : item,
            ),
          );
        } else {
          this.patchLiveStatus(
            lot.id,
            updated?.liveStatus ?? status,
            updated?.liveStatusUpdatedAt ?? new Date().toISOString(),
          );
        }
        this.setSaving(lot.id, false);
        this.toast.success(
          `Movimento de “${lot.name}” atualizado: ${liveStatusLabel(status)}.`,
        );
      },
      error: (err: unknown) => {
        this.patchLiveStatus(lot.id, previous.liveStatus, previous.liveStatusUpdatedAt);
        this.setSaving(lot.id, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível atualizar o movimento.'));
      },
    });
  }

  private patchLiveStatus(
    id: string,
    liveStatus: LiveStatus,
    liveStatusUpdatedAt: string | null,
  ): void {
    this.lots.update((lots) =>
      lots.map((lot) =>
        lot.id === id ? { ...lot, liveStatus, liveStatusUpdatedAt } : lot,
      ),
    );
  }

  /** Botões +/- : atualização otimista com rollback em erro. */
  changeSpots(lot: ParkingLotResponse, delta: number): void {
    if (!lot.availability) return;
    const next = lot.availability.availableSpots + delta;
    this.saveSpots(lot, next);
  }

  applyDraft(lot: ParkingLotResponse): void {
    const value = this.drafts[lot.id];
    if (value === undefined || value === null || Number.isNaN(value)) return;
    this.saveSpots(lot, Math.trunc(value));
  }

  private saveSpots(lot: ParkingLotResponse, next: number): void {
    if (!lot.availability) return;
    const total = lot.availability.totalSpots;
    const clamped = Math.max(0, Math.min(total, next));
    if (clamped === lot.availability.availableSpots || this.savingIds().has(lot.id)) {
      this.drafts[lot.id] = lot.availability.availableSpots;
      return;
    }

    const previous = lot.availability;
    this.error.set(null);
    this.setSaving(lot.id, true);
    // Otimista: reflete na tela antes da resposta.
    this.patchLot(lot.id, { ...previous, availableSpots: clamped });
    this.drafts[lot.id] = clamped;

    this.service.updateAvailability(lot.id, { availableSpots: clamped }).subscribe({
      next: (availability) => {
        this.patchLot(lot.id, availability);
        this.drafts[lot.id] = availability.availableSpots;
        this.setSaving(lot.id, false);
        this.toast.success(`Vagas de “${lot.name}” atualizadas: ${availability.availableSpots} livres.`);
      },
      error: (err: unknown) => {
        // Rollback
        this.patchLot(lot.id, previous);
        this.drafts[lot.id] = previous.availableSpots;
        this.setSaving(lot.id, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível atualizar as vagas.'));
      },
    });
  }

  private patchLot(id: string, availability: ParkingLotResponse['availability']): void {
    this.lots.update((lots) =>
      lots.map((lot) => (lot.id === id ? { ...lot, availability } : lot)),
    );
  }

  private setSaving(id: string, saving: boolean): void {
    this.savingIds.update((ids) => {
      const next = new Set(ids);
      if (saving) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  askTransfer(id: string): void {
    this.transferId.set(id);
    this.transferEmail = '';
    this.transferConfirmEmail = '';
    this.confirmDeleteId.set(null);
  }

  cancelTransfer(): void {
    this.transferId.set(null);
  }

  /** Transfere o local para outra conta dona, pelo e-mail confirmado. */
  transfer(lot: ParkingLotResponse): void {
    if (this.transferringId()) return;
    this.transferringId.set(lot.id);
    this.error.set(null);
    this.service
      .transfer(lot.id, {
        email: this.transferEmail.trim(),
        confirmEmail: this.transferConfirmEmail.trim(),
      })
      .subscribe({
        next: (result) => {
          this.lots.update((lots) => lots.filter((item) => item.id !== lot.id));
          this.transferringId.set(null);
          this.transferId.set(null);
          this.toast.success(
            result?.message ??
              `“${lot.name}” foi transferido e saiu da sua conta.`,
          );
        },
        error: (err: unknown) => {
          this.transferringId.set(null);
          this.error.set(
            apiErrorMessage(err, 'Não foi possível transferir o local. Tente de novo.'),
          );
        },
      });
  }

  askDelete(id: string): void {
    this.confirmDeleteId.set(id);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  delete(lot: ParkingLotResponse): void {
    this.deletingId.set(lot.id);
    this.error.set(null);
    this.service.delete(lot.id).subscribe({
      next: () => {
        this.lots.update((lots) => lots.filter((item) => item.id !== lot.id));
        this.deletingId.set(null);
        this.confirmDeleteId.set(null);
        this.toast.success(`“${lot.name}” foi excluído.`);
      },
      error: (err: unknown) => {
        this.deletingId.set(null);
        this.error.set(apiErrorMessage(err, 'Não foi possível excluir o local.'));
      },
    });
  }
}

/** Minúsculas e sem acento, para a pesquisa achar "sao" em "São". */
function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}
