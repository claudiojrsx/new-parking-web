import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AdminPasswordResetLinkResponse, AdminService } from '../../core/admin.service';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import {
  AdminApproveAllResponse,
  AdminOwnerRequestResponse,
  AdminPaymentClientResponse,
  AdminPaymentResponse,
  AdminPaymentsOverviewResponse,
  AdminPlaceResponse,
  AdminSummaryResponse,
  AdminUserResponse,
  ApprovalStatus,
  OwnerAccessStatus,
  PlaceType,
} from '../../shared/models';
import { OWNER_ACCESS_META, OwnerAccessBadge } from '../../shared/owner-access';
import { APPROVAL_META, ApprovalBadge, VerifiedBadge } from '../../shared/approval';
import { amenityLabel } from '../../shared/amenities';
import { DAY_NAMES, WEEK_ORDER, openingDayLabel } from '../../shared/opening-hours';
import { resolvePhotoUrl } from '../../shared/parking-photo';
import { UserAvatar } from '../../shared/user-avatar';
import { PLAN_CARDS, PlanId, isPlanId, planName } from '../../shared/plans.config';
import { knownPrices, spotsState } from '../../shared/parking-info';
import { PlaceTags, PlaceTypeBadge, liveStatusLabel, menuLabel, placeTypeMeta, priceLevelLabel } from '../../shared/place-type';

type AdminTab = 'overview' | 'owners' | 'queue' | 'places' | 'users' | 'payments';
/** Filtro rápido da aba Usuários (recorte local da lista já carregada). */
type UserFilter = 'all' | 'admins' | 'owners' | 'pendingOwners' | 'paid' | 'blocked';
type DialogKind =
  | 'reject'
  | 'suspend'
  | 'block'
  | 'unblock'
  | 'rejectOwner'
  | 'deleteUser'
  | 'approveAllPlaces'
  | 'approveAllOwners'
  | 'resetLink';

interface AdminDialog {
  kind: DialogKind;
  place?: AdminPlaceResponse;
  user?: AdminUserResponse;
  ownerRequest?: AdminOwnerRequestResponse;
  /** Quantidade na fila ao abrir a confirmação de "Aprovar todos". */
  count?: number;
}

/**
 * Painel da administração (/admin, só isAdmin — guard na rota e 403
 * na API): visão geral, solicitações de dono (aprovar/recusar com
 * motivo), fila de aprovação de locais com prévia completa — as duas
 * filas têm "Aprovar todos" com confirmação mostrando a quantidade
 * e, se restar item (remainingCount/falha), o botão continua para
 * aprovar o restante —, locais
 * (busca/filtro/decisões) e usuários (plano da conta com validade
 * opcional — ativação manual do Plus/Pro/Multi —, bloquear/desbloquear e excluir
 * conta digitando o e-mail — irreversível, com resumo do que vai
 * embora; conta administradora e a própria não têm o botão).
 *
 * Aba pela URL: /admin?aba=overview|owners|queue|places|users abre
 * direto na aba (carregando os dados dela) — é o destino dos avisos
 * de administração (linkUrl /admin?aba=owners e /admin?aba=queue) e
 * do toque na notificação push, e F5 na URL volta na mesma aba.
 * Valor ausente ou inválido cai em overview, sem reescrever a URL.
 * Trocar de aba na tela atualiza o ?aba= com replaceUrl (o botão
 * voltar não vira um passeio pelas abas) e a assinatura do
 * queryParamMap cobre navegar para outra aba com o painel já aberto
 * (ex.: toque no push estando em /admin).
 */
@Component({
  selector: 'app-admin-panel',
  imports: [
    CurrencyPipe,
    DatePipe,
    FormsModule,
    NgTemplateOutlet,
    RouterLink,
    ApprovalBadge,
    OwnerAccessBadge,
    VerifiedBadge,
    PlaceTypeBadge,
    PlaceTags,
    UserAvatar,
  ],
  templateUrl: './admin-panel.html',
  styleUrl: './admin-panel.css',
})
export class AdminPanel implements OnInit {
  private readonly admin = inject(AdminService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly tab = signal<AdminTab>('overview');
  readonly error = signal<string | null>(null);

  // Visão geral
  readonly summary = signal<AdminSummaryResponse | null>(null);
  readonly summaryLoading = signal(true);
  readonly summaryError = signal<string | null>(null);

  // Solicitações de dono
  readonly ownerRequests = signal<AdminOwnerRequestResponse[]>([]);
  readonly ownerRequestsLoading = signal(false);
  readonly ownerRequestsError = signal<string | null>(null);
  readonly actingOwnerId = signal<string | null>(null);
  private ownerRequestsLoaded = false;

  // Fila de aprovação
  readonly queue = signal<AdminPlaceResponse[]>([]);
  readonly queueLoading = signal(false);
  readonly queueError = signal<string | null>(null);
  private queueLoaded = false;

  // Locais
  readonly places = signal<AdminPlaceResponse[]>([]);
  readonly placesLoading = signal(false);
  readonly placesError = signal<string | null>(null);
  readonly placesSearch = signal('');
  readonly placesStatus = signal<ApprovalStatus | ''>('');
  private placesLoaded = false;

  // Usuários
  readonly users = signal<AdminUserResponse[]>([]);
  readonly usersLoading = signal(false);
  readonly usersError = signal<string | null>(null);
  readonly usersSearch = signal('');
  /** Filtro rápido por papel/plano/status (só recorta a lista carregada). */
  readonly userFilter = signal<UserFilter>('all');
  readonly userFilterOptions: { value: UserFilter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'owners', label: 'Donos' },
    { value: 'pendingOwners', label: 'Dono em análise' },
    { value: 'paid', label: 'Plano pago' },
    { value: 'admins', label: 'Administração' },
    { value: 'blocked', label: 'Bloqueados' },
  ];
  /** Usuários depois do filtro rápido (a busca por nome/e-mail é da API). */
  readonly filteredUsers = computed(() => {
    const filter = this.userFilter();
    return this.users().filter((user) => {
      switch (filter) {
        case 'admins':
          return !!user.isAdmin;
        case 'owners':
          return user.ownerAccessStatus === 'approved';
        case 'pendingOwners':
          return user.ownerAccessStatus === 'pending';
        case 'paid':
          return !!user.plan && user.plan !== 'essential';
        case 'blocked':
          return !!user.isBlocked;
        default:
          return true;
      }
    });
  });
  private usersLoaded = false;

  // Pagamentos
  readonly paymentsOverview = signal<AdminPaymentsOverviewResponse | null>(null);
  readonly paymentsLoading = signal(false);
  readonly paymentsError = signal<string | null>(null);
  readonly paymentsSearch = signal('');
  readonly paymentBusyId = signal<string | null>(null);
  readonly paymentFormClient = signal<AdminPaymentClientResponse | null>(null);
  readonly paymentDraft = signal({ plan: 'pro' as PlanId, amount: 49.9, status: 'paid' as 'paid'|'pending', dueDate: '', months: 1, reference: '', notes: '' });
  private paymentsLoaded = false;
  /** Opções do select de plano de cada conta (aba Usuários). */
  readonly planOptions = PLAN_CARDS;
  /** Rascunho de plano/validade por usuário, antes de salvar. */
  readonly planDrafts = signal<Record<string, { plan: PlanId; expiresDate: string }>>({});
  /** Usuário com troca de plano em andamento. */
  readonly savingPlanId = signal<string | null>(null);

  /** Prévia completa expandida (detalhe buscado por local). */
  readonly expandedId = signal<string | null>(null);
  readonly details = signal<Record<string, AdminPlaceResponse>>({});
  readonly detailLoadingId = signal<string | null>(null);
  readonly detailError = signal<string | null>(null);

  /** Ação em andamento (aprovar/reativar/decisão do diálogo). */
  readonly actingId = signal<string | null>(null);
  /** "Aprovar todos" em andamento, por fila (botão desabilitado). */
  readonly approvingAll = signal<'queue' | 'owners' | null>(null);
  readonly dialog = signal<AdminDialog | null>(null);
  readonly dialogReason = signal('');
  /** E-mail digitado para confirmar a exclusão de conta. */
  readonly dialogConfirmEmail = signal('');
  /** Link de redefinição gerado (mostrado uma vez, para copiar). */
  readonly resetLink = signal<AdminPasswordResetLinkResponse | null>(null);
  readonly resetLinkCopied = signal(false);
  readonly dialogError = signal<string | null>(null);
  readonly dialogBusy = signal(false);

  readonly statusOptions: { value: ApprovalStatus | ''; label: string }[] = [
    { value: '', label: 'Todos os status' },
    { value: 'pending', label: 'Aguardando aprovação' },
    { value: 'approved', label: 'Aprovados · no ar' },
    { value: 'rejected', label: 'Recusados' },
    { value: 'suspended', label: 'Suspensos' },
  ];

  private searchTimers: Record<string, ReturnType<typeof setTimeout>> = {};

  ngOnInit(): void {
    // Resumo sempre (números da visão geral e badges das abas), mesmo
    // abrindo direto numa fila pelo aviso de administração.
    this.loadSummary();
    // Aba da URL (?aba=): vale na abertura/F5 e em navegação com o
    // painel já aberto. Inválida/ausente = overview.
    const params = this.route.queryParamMap.subscribe((query) => {
      this.applyTab(tabFromQuery(query.get('aba')));
    });
    this.destroyRef.onDestroy(() => params.unsubscribe());
  }

  /** Troca manual de aba: reflete na URL sem empilhar histórico. */
  selectTab(tab: AdminTab): void {
    this.applyTab(tab);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { aba: tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Abre a aba e carrega os dados dela na primeira vez. */
  private applyTab(tab: AdminTab): void {
    this.tab.set(tab);
    if (tab === 'owners' && !this.ownerRequestsLoaded) this.loadOwnerRequests();
    if (tab === 'queue' && !this.queueLoaded) this.loadQueue();
    if (tab === 'places' && !this.placesLoaded) this.loadPlaces();
    if (tab === 'users' && !this.usersLoaded) this.loadUsers();
    if (tab === 'payments' && !this.paymentsLoaded) this.loadPayments();
  }

  /** Card da visão geral leva à lista já filtrada. */
  goToStatus(status: ApprovalStatus): void {
    if (status === 'pending') {
      this.selectTab('queue');
      return;
    }
    this.placesStatus.set(status);
    this.placesLoaded = false;
    this.selectTab('places');
  }

  // ----- carregamentos (cada seção com seu loading/erro/retry) -----

  loadSummary(): void {
    this.summaryLoading.set(true);
    this.summaryError.set(null);
    this.admin.summary().subscribe({
      next: (summary) => {
        this.summary.set(summary);
        this.summaryLoading.set(false);
      },
      error: (err: unknown) => {
        this.summaryLoading.set(false);
        if (!this.handleForbidden(err)) {
          this.summaryError.set(apiErrorMessage(err, 'Não foi possível carregar os números.'));
        }
      },
    });
  }

  loadOwnerRequests(): void {
    this.ownerRequestsLoading.set(true);
    this.ownerRequestsError.set(null);
    this.admin.ownerRequests('pending').subscribe({
      next: (requests) => {
        this.ownerRequests.set(requests);
        this.ownerRequestsLoaded = true;
        this.ownerRequestsLoading.set(false);
        this.admin.notePendingOwnerRequests(requests.length);
      },
      error: (err: unknown) => {
        this.ownerRequestsLoading.set(false);
        if (!this.handleForbidden(err)) {
          this.ownerRequestsError.set(
            apiErrorMessage(err, 'Não foi possível carregar as solicitações de dono.'),
          );
        }
      },
    });
  }

  loadQueue(): void {
    this.queueLoading.set(true);
    this.queueError.set(null);
    this.admin.places('pending').subscribe({
      next: (places) => {
        this.queue.set(places);
        this.queueLoaded = true;
        this.queueLoading.set(false);
        this.admin.notePending(places.length);
      },
      error: (err: unknown) => {
        this.queueLoading.set(false);
        if (!this.handleForbidden(err)) {
          this.queueError.set(apiErrorMessage(err, 'Não foi possível carregar a fila.'));
        }
      },
    });
  }

  loadPlaces(): void {
    this.placesLoading.set(true);
    this.placesError.set(null);
    this.admin.places(this.placesStatus(), this.placesSearch()).subscribe({
      next: (places) => {
        this.places.set(places);
        this.placesLoaded = true;
        this.placesLoading.set(false);
      },
      error: (err: unknown) => {
        this.placesLoading.set(false);
        if (!this.handleForbidden(err)) {
          this.placesError.set(apiErrorMessage(err, 'Não foi possível carregar os locais.'));
        }
      },
    });
  }

  // ----- plano da conta (aba Usuários) -----

  /** Nome do plano atual da conta (ausente em API antiga = Essencial). */
  userPlanName(user: AdminUserResponse): string {
    return planName(user.plan);
  }

  /** Rascunho do select/data: o editado, ou o plano atual da conta. */
  planDraft(user: AdminUserResponse): { plan: PlanId; expiresDate: string } {
    return (
      this.planDrafts()[user.id] ?? {
        plan: isPlanId(user.plan) ? user.plan : 'essential',
        expiresDate: user.planExpiresAtUtc ? user.planExpiresAtUtc.slice(0, 10) : '',
      }
    );
  }

  onPlanDraftChange(user: AdminUserResponse, plan: string): void {
    if (!isPlanId(plan)) return;
    const draft = this.planDraft(user);
    this.planDrafts.update((all) => ({ ...all, [user.id]: { ...draft, plan } }));
  }

  onPlanExpiresChange(user: AdminUserResponse, expiresDate: string): void {
    const draft = this.planDraft(user);
    this.planDrafts.update((all) => ({ ...all, [user.id]: { ...draft, expiresDate } }));
  }

  /** Rascunho diferente do plano atual? (senão o Salvar nem aparece ativo) */
  planDraftDirty(user: AdminUserResponse): boolean {
    const draft = this.planDraft(user);
    const currentPlan = isPlanId(user.plan) ? user.plan : 'essential';
    const currentDate = user.planExpiresAtUtc ? user.planExpiresAtUtc.slice(0, 10) : '';
    const draftDate = draft.plan === 'essential' ? '' : draft.expiresDate;
    return draft.plan !== currentPlan || draftDate !== currentDate;
  }

  /**
   * Salva o plano da conta (PUT /admin-api/users/{id}/plan) — é a
   * ativação manual do Plus/Pro/Multi. Validade opcional vai como
   * fim do dia (UTC) da data escolhida; Essencial vai sem validade.
   * Sucesso/erro no padrão do painel (toast/alerta no topo).
   */
  saveUserPlan(user: AdminUserResponse): void {
    if (this.savingPlanId() || !this.planDraftDirty(user)) return;
    const draft = this.planDraft(user);
    this.savingPlanId.set(user.id);
    this.error.set(null);
    this.admin
      .updateUserPlan(user.id, {
        plan: draft.plan,
        planExpiresAtUtc:
          draft.plan !== 'essential' && draft.expiresDate
            ? `${draft.expiresDate}T23:59:59Z`
            : null,
      })
      .subscribe({
        next: (updated) => {
          this.savingPlanId.set(null);
          const next: AdminUserResponse = {
            ...user,
            ...(updated ?? {}),
            plan: updated?.plan ?? draft.plan,
            planExpiresAtUtc:
              updated && 'planExpiresAtUtc' in updated
                ? updated.planExpiresAtUtc
                : draft.plan !== 'essential' && draft.expiresDate
                  ? `${draft.expiresDate}T23:59:59Z`
                  : null,
          };
          this.users.update((list) =>
            list.map((item) => (item.id === user.id ? next : item)),
          );
          this.planDrafts.update((all) => {
            const rest = { ...all };
            delete rest[user.id];
            return rest;
          });
          this.toast.success(
            `Plano de ${user.name} agora é o ${planName(next.plan)}` +
              (next.planExpiresAtUtc
                ? `, válido até ${formatPlanDate(next.planExpiresAtUtc)}.`
                : '.'),
          );
        },
        error: (err: unknown) => {
          this.savingPlanId.set(null);
          if (!this.handleForbidden(err)) {
            this.error.set(
              apiErrorMessage(err, 'Não foi possível trocar o plano. Tente de novo.'),
            );
          }
        },
      });
  }


  loadPayments(): void {
    this.paymentsLoading.set(true); this.paymentsError.set(null);
    this.admin.payments(this.paymentsSearch()).subscribe({
      next: (data) => { this.paymentsOverview.set(data); this.paymentsLoaded = true; this.paymentsLoading.set(false); },
      error: (err) => { this.paymentsLoading.set(false); this.paymentsError.set(apiErrorMessage(err, 'Não foi possível carregar os pagamentos.')); },
    });
  }
  onPaymentsSearch(value: string): void { this.paymentsSearch.set(value); this.debounce('payments', () => this.loadPayments()); }
  clientPlanName(client: AdminPaymentClientResponse): string { return planName(client.plan); }
  paymentPlanName(payment: AdminPaymentResponse): string { return planName(payment.plan); }
  paymentStatusLabel(status: string): string {
    return status === 'paid' ? 'Pago · ativo' : status === 'pending' ? 'Pendente' : status === 'overdue' ? 'Atrasado' : status === 'cancelled' ? 'Cancelado' : status === 'expired' ? 'Expirado' : status === 'rejected' ? 'Recusado' : status === 'refunded' ? 'Estornado' : 'Essencial';
  }
  /** Origem da cobrança no histórico: Pix automático × registro manual. */
  paymentProviderLabel(payment: AdminPaymentResponse): string {
    return payment.provider === 'mercadopago' ? 'Pix Mercado Pago' : 'Pix manual';
  }
  /** Referência curta no card; a completa fica no title (hover/toque longo). */
  paymentReferenceLabel(payment: AdminPaymentResponse): string | null {
    const reference = payment.reference?.trim();
    if (!reference) return null;
    return reference.length > 24 ? `ref. …${reference.slice(-6)}` : reference;
  }
  /**
   * Marcar pago na mão só faz sentido no registro manual: cobrança
   * do Mercado Pago confirma sozinha (webhook) e marcar na mão
   * poderia duplicar a renovação. Cancelar vale para as duas
   * enquanto pendentes (cancelamento local, endpoint existente).
   */
  canMarkPaymentPaid(payment: AdminPaymentResponse): boolean {
    return payment.provider !== 'mercadopago' && (payment.status === 'pending' || payment.status === 'overdue');
  }
  canCancelPayment(payment: AdminPaymentResponse): boolean {
    return payment.status === 'pending' || payment.status === 'overdue';
  }
  openPaymentForm(client: AdminPaymentClientResponse): void {
    const plan = client.plan !== 'essential' ? client.plan : 'pro';
    const card = PLAN_CARDS.find((c) => c.id === plan);
    this.paymentFormClient.set(client);
    this.paymentDraft.set({ plan, amount: card?.monthlyPriceBrl || 49.9, status: 'paid', dueDate: new Date().toISOString().slice(0,10), months: 1, reference: '', notes: '' });
  }
  closePaymentForm(): void { this.paymentFormClient.set(null); }
  updatePaymentDraft(patch: Partial<ReturnType<typeof this.paymentDraft>>): void {
    const next = { ...this.paymentDraft(), ...patch };
    if (patch.plan) { const card = PLAN_CARDS.find((c) => c.id === patch.plan); if (card) next.amount = card.monthlyPriceBrl; }
    this.paymentDraft.set(next);
  }
  savePayment(): void {
    const client = this.paymentFormClient(); const draft = this.paymentDraft();
    if (!client || this.paymentBusyId()) return;
    this.paymentBusyId.set(client.userId);
    const date = draft.dueDate ? `${draft.dueDate}T12:00:00.000Z` : null;
    this.admin.createPayment(client.userId, { plan: draft.plan, amount: Number(draft.amount), method: 'pix', status: draft.status, dueAtUtc: date, paidAtUtc: draft.status === 'paid' ? date : null, months: Number(draft.months) || 1, reference: draft.reference.trim() || null, notes: draft.notes.trim() || null }).subscribe({
      next: () => { this.paymentBusyId.set(null); this.closePaymentForm(); this.toast.success(draft.status === 'paid' ? `Pagamento de ${client.name} registrado e plano renovado.` : `Cobrança de ${client.name} registrada como pendente.`); this.loadPayments(); this.usersLoaded = false; },
      error: (err) => { this.paymentBusyId.set(null); this.toast.error(apiErrorMessage(err, 'Não foi possível registrar o pagamento.')); },
    });
  }
  markPaymentPaid(payment: AdminPaymentResponse): void {
    if (this.paymentBusyId()) return; this.paymentBusyId.set(payment.id);
    this.admin.markPaymentPaid(payment.id).subscribe({
      next: () => { this.paymentBusyId.set(null); this.toast.success(`Pagamento de ${payment.userName} marcado como pago e plano renovado.`); this.loadPayments(); this.usersLoaded = false; },
      error: (err) => { this.paymentBusyId.set(null); this.toast.error(apiErrorMessage(err, 'Não foi possível marcar como pago.')); },
    });
  }
  cancelPayment(payment: AdminPaymentResponse): void {
    if (this.paymentBusyId()) return; this.paymentBusyId.set(payment.id);
    this.admin.cancelPayment(payment.id).subscribe({
      next: () => { this.paymentBusyId.set(null); this.toast.success('Cobrança cancelada.'); this.loadPayments(); },
      error: (err) => { this.paymentBusyId.set(null); this.toast.error(apiErrorMessage(err, 'Não foi possível cancelar.')); },
    });
  }

  loadUsers(): void {
    this.usersLoading.set(true);
    this.usersError.set(null);
    this.admin.users(this.usersSearch()).subscribe({
      next: (users) => {
        this.users.set(users);
        this.usersLoaded = true;
        this.usersLoading.set(false);
      },
      error: (err: unknown) => {
        this.usersLoading.set(false);
        if (!this.handleForbidden(err)) {
          this.usersError.set(apiErrorMessage(err, 'Não foi possível carregar os usuários.'));
        }
      },
    });
  }

  onPlacesSearch(value: string): void {
    this.placesSearch.set(value);
    this.debounce('places', () => this.loadPlaces());
  }

  onPlacesStatus(value: ApprovalStatus | ''): void {
    this.placesStatus.set(value);
    this.loadPlaces();
  }

  onUsersSearch(value: string): void {
    this.usersSearch.set(value);
    this.debounce('users', () => this.loadUsers());
  }

  private debounce(key: string, run: () => void): void {
    clearTimeout(this.searchTimers[key]);
    this.searchTimers[key] = setTimeout(run, 350);
  }

  /** 403 = a conta não é (mais) admin: sai do painel com aviso. */
  private handleForbidden(err: unknown): boolean {
    if (err instanceof HttpErrorResponse && err.status === 403) {
      this.auth.updateUser({ isAdmin: false });
      void this.router.navigate(['/'], { queryParams: { aviso: 'sem-acesso-admin' } });
      return true;
    }
    return false;
  }

  // ----- prévia completa -----

  toggleDetail(place: AdminPlaceResponse): void {
    if (this.expandedId() === place.id) {
      this.expandedId.set(null);
      return;
    }
    this.expandedId.set(place.id);
    this.detailError.set(null);
    if (this.details()[place.id]) return;
    this.detailLoadingId.set(place.id);
    this.admin.place(place.id).subscribe({
      next: (detail) => {
        this.details.update((all) => ({ ...all, [place.id]: { ...place, ...detail } }));
        this.detailLoadingId.set(null);
      },
      error: (err: unknown) => {
        this.detailLoadingId.set(null);
        if (!this.handleForbidden(err)) {
          this.detailError.set(
            apiErrorMessage(err, 'Não foi possível carregar a prévia completa.'),
          );
        }
      },
    });
  }

  detailOf(place: AdminPlaceResponse): AdminPlaceResponse {
    return this.details()[place.id] ?? place;
  }

  // ----- decisões sobre locais -----

  approve(place: AdminPlaceResponse): void {
    this.decide(place, () => this.admin.approve(place.id),
      `“${place.name}” foi aprovado e já está no ar, com o selo de local verificado.`);
  }

  reactivate(place: AdminPlaceResponse): void {
    this.decide(place, () => this.admin.reactivate(place.id),
      `“${place.name}” foi reativado e voltou para a busca pública.`);
  }

  private decide(
    place: AdminPlaceResponse,
    call: () => ReturnType<AdminService['approve']>,
    success: string,
  ): void {
    if (this.actingId() || this.approvingAll()) return;
    this.actingId.set(place.id);
    this.error.set(null);
    call().subscribe({
      next: (updated) => {
        this.actingId.set(null);
        this.applyPlaceUpdate(place, updated);
        this.toast.success(success);
      },
      error: (err: unknown) => {
        this.actingId.set(null);
        if (!this.handleForbidden(err)) {
          this.error.set(apiErrorMessage(err, 'Não foi possível concluir a ação. Tente de novo.'));
        }
      },
    });
  }

  /** Reflete a decisão nas listas e nos números, sem recarregar tudo. */
  private applyPlaceUpdate(place: AdminPlaceResponse, updated: AdminPlaceResponse | null): void {
    const next: AdminPlaceResponse = { ...place, ...(updated ?? {}) };
    this.queue.update((list) =>
      next.approvalStatus === 'pending'
        ? list.map((item) => (item.id === place.id ? next : item))
        : list.filter((item) => item.id !== place.id),
    );
    this.places.update((list) =>
      list
        .map((item) => (item.id === place.id ? next : item))
        .filter(
          (item) =>
            item.id !== place.id ||
            !this.placesStatus() ||
            item.approvalStatus === this.placesStatus(),
        ),
    );
    this.details.update((all) => ({ ...all, [place.id]: next }));
    this.admin.refreshPendingCount(true);
    if (this.summary()) this.loadSummaryQuiet();
  }

  // ----- decisões sobre solicitações de dono -----

  approveOwner(request: AdminOwnerRequestResponse): void {
    if (this.actingOwnerId() || this.approvingAll()) return;
    this.actingOwnerId.set(request.userId);
    this.error.set(null);
    this.admin.approveOwnerRequest(request.userId).subscribe({
      next: (updated) => {
        this.actingOwnerId.set(null);
        this.applyOwnerRequestUpdate(request, updated);
        this.toast.success(
          `${request.name} foi aprovado como dono de “${request.establishmentName}” e já pode cadastrar o local.`,
        );
      },
      error: (err: unknown) => {
        this.actingOwnerId.set(null);
        if (!this.handleForbidden(err)) {
          this.error.set(
            apiErrorMessage(err, 'Não foi possível aprovar a solicitação. Tente de novo.'),
          );
        }
      },
    });
  }

  /** Sai da fila pendente e reflete nos números/usuários, sem recarregar tudo. */
  private applyOwnerRequestUpdate(
    request: AdminOwnerRequestResponse,
    updated: AdminOwnerRequestResponse | null,
  ): void {
    const next: AdminOwnerRequestResponse = { ...request, ...(updated ?? {}) };
    this.ownerRequests.update((list) =>
      next.ownerAccessStatus === 'pending'
        ? list.map((item) => (item.userId === request.userId ? next : item))
        : list.filter((item) => item.userId !== request.userId),
    );
    this.users.update((list) =>
      list.map((user) =>
        user.id === request.userId
          ? { ...user, ownerAccessStatus: next.ownerAccessStatus }
          : user,
      ),
    );
    this.admin.notePendingOwnerRequests(this.ownerRequests().length);
    this.admin.refreshPendingCount(true);
    if (this.summary()) this.loadSummaryQuiet();
  }

  // ----- aprovação em lote ("Aprovar todos") -----

  /** Abre a confirmação com a quantidade atual da fila. */
  openApproveAll(kind: 'approveAllPlaces' | 'approveAllOwners'): void {
    if (this.approvingAll()) return;
    const count = kind === 'approveAllPlaces' ? this.queue().length : this.ownerRequests().length;
    if (count === 0) return;
    this.dialog.set({ kind, count });
    this.dialogReason.set('');
    this.dialogConfirmEmail.set('');
    this.dialogError.set(null);
  }

  /**
   * Confirmou no diálogo: fecha, o botão da fila fica "Aprovando…"
   * desabilitado e, ao voltar, lista + números/badge recarregam. Se
   * restar item aguardando, a lista recarregada traz o botão de novo
   * para aprovar o restante; falha de item vira aviso, sem travar.
   */
  private approveAll(kind: 'approveAllPlaces' | 'approveAllOwners'): void {
    const queueKind = kind === 'approveAllPlaces';
    this.dialog.set(null);
    this.approvingAll.set(queueKind ? 'queue' : 'owners');
    this.error.set(null);
    const call = queueKind ? this.admin.approveAllPlaces() : this.admin.approveAllOwnerRequests();
    call.subscribe({
      next: (result) => {
        this.approvingAll.set(null);
        // A outra lista que reflete a decisão busca de novo ao abrir.
        if (queueKind) this.placesLoaded = false;
        else this.usersLoaded = false;
        if (queueKind) this.loadQueue();
        else this.loadOwnerRequests();
        this.admin.refreshPendingCount(true);
        if (this.summary()) this.loadSummaryQuiet();
        this.toast.success(this.approveAllFeedback(queueKind, result));
        // A mensagem do servidor já conta as falhas; o alerta separado
        // só entra se ela não mencionar (sem duplicar a informação).
        if (result.failedCount > 0 && !/não pôde|não puderam/.test(result.message ?? '')) {
          this.error.set(
            result.failedCount === 1
              ? '1 item não pôde ser aprovado e continua aguardando na fila.'
              : `${result.failedCount} itens não puderam ser aprovados e continuam aguardando na fila.`,
          );
        }
      },
      error: (err: unknown) => {
        this.approvingAll.set(null);
        if (!this.handleForbidden(err)) {
          this.error.set(
            apiErrorMessage(
              err,
              queueKind
                ? 'Não foi possível aprovar os locais. Tente de novo.'
                : 'Não foi possível aprovar as solicitações. Tente de novo.',
            ),
          );
        }
      },
    });
  }

  /** Mensagem do servidor + o que restou, se restou. */
  private approveAllFeedback(queueKind: boolean, result: AdminApproveAllResponse): string {
    const fallback =
      result.approvedCount === 1
        ? queueKind
          ? '1 local foi aprovado e já está no ar.'
          : '1 solicitação de dono foi aprovada.'
        : queueKind
          ? `${result.approvedCount} locais foram aprovados e já estão no ar.`
          : `${result.approvedCount} solicitações de dono foram aprovadas.`;
    const base = result.message?.trim() || fallback;
    // A mensagem do servidor já diz quantos restaram; não repetir.
    if (result.remainingCount <= 0 || /[Rr]est(ou|aram|am)\b/.test(base)) return base;
    const rest =
      result.remainingCount === 1
        ? queueKind
          ? 'Restou 1 local aguardando aprovação'
          : 'Restou 1 solicitação de dono aguardando'
        : queueKind
          ? `Restaram ${result.remainingCount} locais aguardando aprovação`
          : `Restaram ${result.remainingCount} solicitações de dono aguardando`;
    return `${base} ${rest} — toque em “Aprovar todos” de novo para aprovar o restante.`;
  }

  private loadSummaryQuiet(): void {
    this.admin.summary().subscribe({
      next: (summary) => this.summary.set(summary),
      error: () => undefined,
    });
  }

  // ----- diálogo (recusar/suspender com motivo, bloquear/desbloquear) -----

  openDialog(
    kind: DialogKind,
    place?: AdminPlaceResponse,
    user?: AdminUserResponse,
    ownerRequest?: AdminOwnerRequestResponse,
  ): void {
    this.dialog.set({ kind, place, user, ownerRequest });
    this.dialogReason.set('');
    this.dialogConfirmEmail.set('');
    this.dialogError.set(null);
    this.resetLink.set(null);
    this.resetLinkCopied.set(false);
  }

  closeDialog(): void {
    if (this.dialogBusy()) return;
    this.dialog.set(null);
    this.resetLink.set(null);
    this.resetLinkCopied.set(false);
  }

  /** Copia o link de redefinição gerado para entregar à pessoa. */
  async copyResetLink(): Promise<void> {
    const link = this.resetLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.resetUrl);
      this.resetLinkCopied.set(true);
    } catch {
      this.dialogError.set('Não consegui copiar automaticamente — selecione o link e copie manualmente.');
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeDialog();
  }

  /**
   * Excluir conta só aparece para quem pode ser excluído: nunca a
   * própria conta nem outra conta administradora (o servidor também
   * recusa os dois casos).
   */
  canDeleteUser(user: AdminUserResponse): boolean {
    return !user.isAdmin && user.id !== this.auth.user()?.id;
  }

  /** O e-mail digitado confere com o da conta (sem diferenciar maiúsculas)? */
  deleteConfirmMatches(user: AdminUserResponse | undefined): boolean {
    if (!user) return false;
    return this.dialogConfirmEmail().trim().toLowerCase() === user.email.trim().toLowerCase();
  }

  confirmDialog(): void {
    const dialog = this.dialog();
    if (!dialog || this.dialogBusy()) return;
    const reason = this.dialogReason().trim();

    if (dialog.kind === 'reject' && !reason) {
      this.dialogError.set('Escreva o motivo da recusa — é ele que o dono vai ler para corrigir.');
      return;
    }
    if (dialog.kind === 'rejectOwner' && !reason) {
      this.dialogError.set(
        'Escreva o motivo da recusa — é ele que a pessoa vai ler para corrigir e reenviar.',
      );
      return;
    }
    if (dialog.kind === 'approveAllPlaces' || dialog.kind === 'approveAllOwners') {
      // Fecha o diálogo: o carregando fica no botão "Aprovar todos".
      this.approveAll(dialog.kind);
      return;
    }
    this.dialogBusy.set(true);
    this.dialogError.set(null);
    this.error.set(null);

    const done = (message: string) => {
      this.dialogBusy.set(false);
      this.dialog.set(null);
      this.toast.success(message);
    };
    const failed = (err: unknown) => {
      this.dialogBusy.set(false);
      if (!this.handleForbidden(err)) {
        this.dialogError.set(apiErrorMessage(err, 'Não foi possível concluir. Tente de novo.'));
      }
    };

    if (dialog.kind === 'reject' && dialog.place) {
      const place = dialog.place;
      this.admin.reject(place.id, reason).subscribe({
        next: (updated) => {
          this.applyPlaceUpdate(place, updated);
          done(`“${place.name}” foi recusado. O dono vê o motivo e pode corrigir e reenviar.`);
        },
        error: failed,
      });
    } else if (dialog.kind === 'suspend' && dialog.place) {
      const place = dialog.place;
      this.admin.suspend(place.id, reason).subscribe({
        next: (updated) => {
          this.applyPlaceUpdate(place, updated);
          done(`“${place.name}” foi suspenso e saiu da busca pública.`);
        },
        error: failed,
      });
    } else if (dialog.kind === 'rejectOwner' && dialog.ownerRequest) {
      const request = dialog.ownerRequest;
      this.admin.rejectOwnerRequest(request.userId, reason).subscribe({
        next: (updated) => {
          this.applyOwnerRequestUpdate(request, updated);
          done(
            `A solicitação de ${request.name} (“${request.establishmentName}”) foi recusada. A pessoa vê o motivo e pode corrigir e reenviar.`,
          );
        },
        error: failed,
      });
    } else if (dialog.kind === 'deleteUser' && dialog.user) {
      const user = dialog.user;
      if (!this.deleteConfirmMatches(user)) {
        this.dialogBusy.set(false);
        this.dialogError.set(
          'Digite o e-mail da conta exatamente como aparece acima para confirmar a exclusão.',
        );
        return;
      }
      this.admin.deleteUser(user.id, this.dialogConfirmEmail()).subscribe({
        next: () => {
          this.users.update((list) => list.filter((item) => item.id !== user.id));
          // A pessoa pode ter local na fila/lista e solicitação pendente:
          // recarrega os números e marca as listas para buscar de novo.
          this.queueLoaded = false;
          this.placesLoaded = false;
          this.ownerRequestsLoaded = false;
          this.admin.refreshPendingCount(true);
          if (this.summary()) this.loadSummaryQuiet();
          done(`A conta de ${user.name} (${user.email}) foi excluída.`);
        },
        error: failed,
      });
    } else if (dialog.kind === 'resetLink' && dialog.user) {
      const user = dialog.user;
      this.admin.passwordResetLink(user.id).subscribe({
        next: (link) => {
          this.dialogBusy.set(false);
          this.resetLink.set(link);
          this.resetLinkCopied.set(false);
        },
        error: failed,
      });
    } else if ((dialog.kind === 'block' || dialog.kind === 'unblock') && dialog.user) {
      const user = dialog.user;
      const call = dialog.kind === 'block'
        ? this.admin.blockUser(user.id)
        : this.admin.unblockUser(user.id);
      call.subscribe({
        next: (updated) => {
          const next: AdminUserResponse = {
            ...user,
            ...(updated ?? {}),
            isBlocked: updated?.isBlocked ?? dialog.kind === 'block',
          };
          this.users.update((list) => list.map((item) => (item.id === user.id ? next : item)));
          done(
            dialog.kind === 'block'
              ? `${user.name} foi bloqueado e não consegue mais entrar na conta.`
              : `${user.name} foi desbloqueado e já pode entrar de novo.`,
          );
        },
        error: failed,
      });
    }
  }

  // ----- leitura dos campos (lista enxuta × detalhe completo) -----

  ownerName(place: AdminPlaceResponse): string {
    return place.owner?.name ?? place.ownerName ?? 'Dono não informado';
  }

  ownerEmail(place: AdminPlaceResponse): string | null {
    return place.owner?.email ?? place.ownerEmail ?? null;
  }

  photosOf(place: AdminPlaceResponse): string[] {
    const urls = (place.photos ?? [])
      .map((photo) => resolvePhotoUrl(photo.url))
      .filter((url): url is string => !!url);
    if (urls.length) return urls;
    const cover = resolvePhotoUrl(place.photoUrl);
    return cover ? [cover] : [];
  }

  addressOf(place: AdminPlaceResponse): string {
    const parts = [place.address, place.neighborhood].filter(Boolean);
    const base = parts.join(' · ') || 'Endereço não informado';
    return place.postalCode ? `${base} · CEP ${place.postalCode}` : base;
  }

  whatsAppUrl(place: AdminPlaceResponse): string | null {
    const digits = (place.whatsApp ?? '').replace(/\D/g, '');
    return digits ? `https://wa.me/${digits.startsWith('55') ? digits : `55${digits}`}` : null;
  }

  weekHours(place: AdminPlaceResponse): { day: string; label: string }[] {
    const hours = place.weeklyHours ?? [];
    return WEEK_ORDER.flatMap((day) => {
      const hour = hours.find((item) => item.dayOfWeek === day);
      return hour ? [{ day: DAY_NAMES[day], label: openingDayLabel(hour) }] : [];
    });
  }

  amenityLabels(place: AdminPlaceResponse): string[] {
    return (place.amenities ?? []).map((code) => amenityLabel(code));
  }

  protected readonly knownPrices = knownPrices;
  protected readonly spotsState = spotsState;

  priceLevel(place: AdminPlaceResponse): string | null {
    return priceLevelLabel(place.priceLevel);
  }

  liveLabel(place: AdminPlaceResponse): string | null {
    return liveStatusLabel(place.liveStatus);
  }

  placeTypeLabel(type: PlaceType): string {
    return placeTypeMeta(type).label;
  }

  /** Papel principal da conta, para o selo da aba Usuários. */
  userRoleLabel(user: AdminUserResponse): string {
    if (user.isAdmin) return 'Administração';
    if (user.ownerAccessStatus === 'approved') return 'Dono de estabelecimento';
    if (user.ownerAccessStatus === 'pending') return 'Dono em análise';
    if (user.ownerAccessStatus === 'rejected') return 'Dono recusado';
    return 'Visitante';
  }

  /** Selo discreto do acesso de dono na aba Usuários. */
  ownerStatusShortLabel(status: OwnerAccessStatus): string {
    switch (status) {
      case 'pending':
        return 'Dono em análise';
      case 'approved':
        return 'Dono aprovado';
      case 'rejected':
        return 'Dono recusado';
      default:
        return OWNER_ACCESS_META[status].label;
    }
  }

  whatsAppUrlForPhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    return `https://wa.me/${digits.startsWith('55') ? digits : `55${digits}`}`;
  }

  statusLabel(status: ApprovalStatus): string {
    return APPROVAL_META[status].adminLabel;
  }

  /** Resumo de cardápio/cupons/câmeras, do que o detalhe trouxer. */
  extrasSummary(place: AdminPlaceResponse): string[] {
    const raw = place as unknown as Record<string, unknown>;
    const lines: string[] = [];

    const menuItems = countOf(raw, 'menuItemCount') ?? nestedCount(raw['menu'], 'categories', 'items');
    if (place.type !== 'parking') {
      lines.push(
        menuItems && menuItems > 0
          ? `${menuLabel(place.type)}: ${menuItems} ${menuItems === 1 ? 'item' : 'itens'}`
          : place.hasMenu
            ? `${menuLabel(place.type)}: cadastrado`
            : `${menuLabel(place.type)}: nenhum item`,
      );
    }

    const coupons = countOf(raw, 'couponCount') ?? arrayCount(raw['coupons']) ?? arrayCount(raw['couponCampaigns']);
    lines.push(
      coupons && coupons > 0
        ? `Cupons: ${coupons} ${coupons === 1 ? 'campanha' : 'campanhas'}`
        : place.hasCoupon
          ? 'Cupons: campanha ativa'
          : 'Cupons: nenhuma campanha',
    );

    const cameras = countOf(raw, 'liveCameraCount') ?? arrayCount(raw['cameras']);
    lines.push(
      cameras && cameras > 0
        ? `Câmeras ao vivo: ${cameras}`
        : place.hasLiveCamera
          ? 'Câmeras ao vivo: sim'
          : 'Câmeras ao vivo: nenhuma',
    );
    return lines;
  }
}

/** ?aba= da URL → aba do painel; ausente ou inválida cai em overview. */
function tabFromQuery(value: string | null): AdminTab {
  switch (value) {
    case 'owners':
    case 'queue':
    case 'places':
    case 'users':
    case 'payments':
      return value;
    default:
      return 'overview';
  }
}

function countOf(raw: Record<string, unknown>, key: string): number | null {
  const value = raw[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function arrayCount(value: unknown): number | null {
  return Array.isArray(value) ? value.length : null;
}

/** Conta itens aninhados (ex.: menu.categories[].items[]). */
function nestedCount(value: unknown, listKey: string, itemKey: string): number | null {
  if (!value || typeof value !== 'object') return null;
  const list = (value as Record<string, unknown>)[listKey];
  if (!Array.isArray(list)) return null;
  return list.reduce((total, entry) => {
    const items = (entry as Record<string, unknown> | null)?.[itemKey];
    return total + (Array.isArray(items) ? items.length : 0);
  }, 0);
}

/** "2027-01-31T23:59:59Z" -> "31/01/2027" (data como gravada). */
function formatPlanDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return day && month && year ? `${day}/${month}/${year}` : iso;
}
