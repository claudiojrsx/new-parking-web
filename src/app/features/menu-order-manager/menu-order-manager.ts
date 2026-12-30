import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import QRCode from 'qrcode';
import { AccountSyncService } from '../../core/account-sync.service';
import { apiErrorMessage } from '../../core/api-error';
import {
  MenuOrdersService,
  OwnerMenuOrderAction,
} from '../../core/menu-orders.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { ParkingLotResponse } from '../../shared/models';
import { MenuOrderPaymentChip } from '../../shared/menu-payment';
import {
  MenuOrder,
  MenuOrderItemOption,
  MenuOrderSettings,
  MenuOrderSplitPart,
  MenuOrderStatusChip,
  MenuOrderTable,
  MenuOrderValidationMode,
  PIX_MODE_OPTIONS,
  PixMode,
  VALIDATION_MODE_OPTIONS,
  formatBrl,
  hasSplit,
  isMenuOrderingType,
  isPixOrder,
  localDateKey,
  menuOrderPaymentLabel,
  menuOrderStatusLabel,
  menuOrderWhenLabel,
  splitPartNumber,
  splitPartPaymentLabel,
  validUntilLabel,
} from '../../shared/menu-orders';
import { PlanLock } from '../../shared/plan-lock';
import { PlaceTypeBadge, placeTypeMeta } from '../../shared/place-type';

type ManagerState = 'loading' | 'ready' | 'not-found' | 'error';
type DialogKind = 'reject' | 'cancel';

/** Polling leve da fila (reserva, além do tempo real). */
const POLL_MS = 15_000;

/**
 * Comanda digital do local na visão do dono
 * (/meus-locais/:id/pedidos, tipos de comida):
 *
 * - Fila do dia em grupos (novos, em preparo, prontos, histórico),
 *   com ações aceitar / marcar pronto / entregue / recusar com
 *   motivo / cancelar. Atualiza pelo tempo real (menuOrderChanged e
 *   o aviso genérico) e por polling leve de reserva.
 * - Configuração: ligar/desligar (recurso do plano Pro, com cadeado),
 *   modo de validação (código do local, QR da mesa ou os dois) e por
 *   quantas horas o código vale.
 * - Código do local: gerar/trocar mostrando o valor uma vez, com
 *   validade — o anterior para de valer na hora.
 * - Mesas: CRUD + QR por mesa gerado no aparelho (lib `qrcode`, sem
 *   serviço externo), baixar/imprimir/copiar link e regenerar token
 *   (o QR impresso antigo para de valer).
 * - Pagamento Pix (pacote Goomer): modo desligado/opcional/só Pix,
 *   chave (mascarada na leitura, trocar/limpar), nome e cidade do
 *   recebedor. Na fila, selo de pagamento, confirmar recebimento,
 *   confirmar parte da divisão e marcar estorno manual quando o
 *   pedido pago foi recusado/cancelado (refundPending).
 * - Impressão de cozinha: cupom 80mm (@media print global) por
 *   pedido e auto-imprimir opcional (desligado por padrão, guardado
 *   no aparelho): quando um pedido novo aparece na fila de hoje
 *   (tempo real ou polling), imprime o mais novo uma vez. Se a aba
 *   estiver oculta, espera ela voltar para não perder o cupom.
 *
 * Travado pelo plano, a configuração não salva, mas a fila continua
 * visível e acionável — pedido que já chegou não fica sem resposta.
 */
@Component({
  selector: 'app-menu-order-manager',
  imports: [
    FormsModule,
    RouterLink,
    PlaceTypeBadge,
    PlanLock,
    MenuOrderStatusChip,
    MenuOrderPaymentChip,
    NgTemplateOutlet,
  ],
  templateUrl: './menu-order-manager.html',
  styleUrl: './menu-order-manager.css',
})
export class MenuOrderManager implements OnInit, OnDestroy {
  private readonly accountSync = inject(AccountSyncService);
  private readonly toast = inject(ToastService);
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly menuOrders = inject(MenuOrdersService);
  private readonly realtime = inject(RealtimeService);
  private readonly route = inject(ActivatedRoute);
  private lotId = '';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private silentReloadTimer: ReturnType<typeof setTimeout> | null = null;
  private subscriptions: { unsubscribe(): void }[] = [];

  readonly state = signal<ManagerState>('loading');
  readonly lot = signal<ParkingLotResponse | null>(null);
  readonly error = signal<string | null>(null);

  // Configuração
  readonly settings = signal<MenuOrderSettings | null>(null);
  readonly settingsError = signal<string | null>(null);
  readonly formEnabled = signal(false);
  readonly formMode = signal<MenuOrderValidationMode>('both');
  /** Input numérico: ngModel entrega number/null — nunca .trim() direto. */
  readonly formCodeValidHours = signal<number | string | null>(12);
  readonly settingsSaving = signal(false);
  // Pix do local (chave digitada só vai no salvar; leitura vem mascarada)
  readonly formPixMode = signal<PixMode>('off');
  readonly formPixKey = signal('');
  readonly formPixReceiverName = signal('');
  readonly formPixReceiverCity = signal('');
  readonly formClearPixKey = signal(false);

  // Código do local (valor só aparece ao gerar)
  readonly revealedCode = signal<{ code: string; codeExpiresAtUtc: string } | null>(null);
  readonly codeBusy = signal(false);

  // Mesas
  readonly tables = signal<MenuOrderTable[]>([]);
  readonly tablesError = signal<string | null>(null);
  readonly newTableName = signal('');
  readonly tableBusy = signal(false);
  readonly editingTableId = signal<string | null>(null);
  readonly editingTableName = signal('');
  readonly confirmDeleteTableId = signal<string | null>(null);
  readonly confirmRegenTableId = signal<string | null>(null);
  /** QR (data URL) por mesa, gerado no aparelho. */
  readonly tableQrUrls = signal<ReadonlyMap<string, string>>(new Map());

  // Fila
  readonly orders = signal<MenuOrder[]>([]);
  readonly ordersLoading = signal(false);
  readonly ordersError = signal<string | null>(null);
  readonly dateFilter = signal(localDateKey());
  readonly busyIds = signal<ReadonlySet<string>>(new Set());
  readonly dialog = signal<{ id: string; kind: DialogKind } | null>(null);
  readonly dialogReason = signal('');
  readonly dialogError = signal<string | null>(null);
  /** Pedido no cupom de impressão (só aparece no @media print). */
  readonly printTicket = signal<MenuOrder | null>(null);
  /** Auto-imprimir pedido novo (padrão desligado, por aparelho/local). */
  readonly autoPrint = signal(false);
  /** Ids já vistos na fila de hoje (auto-imprimir só dispara p/ novo). */
  private knownOrderIds = new Set<string>();
  private queueSeeded = false;

  protected readonly modeOptions = VALIDATION_MODE_OPTIONS;
  protected readonly pixModeOptions = PIX_MODE_OPTIONS;

  readonly typeLabel = computed(() => placeTypeMeta(this.lot()?.type).label);
  readonly isFoodType = computed(() => isMenuOrderingType(this.lot()?.type));
  readonly notLive = computed(() => {
    const status = this.lot()?.approvalStatus;
    return !!status && status !== 'approved';
  });
  readonly orderingLocked = computed(() =>
    this.accountSync.isPlanLocked('menuOrdering'),
  );
  readonly formAcceptsCode = computed(
    () => this.formMode() === 'code' || this.formMode() === 'both',
  );
  readonly formAcceptsTableQr = computed(
    () => this.formMode() === 'tableQr' || this.formMode() === 'both',
  );
  readonly settingsDirty = computed(() => {
    const settings = this.settings();
    if (!settings) return false;
    return (
      this.formEnabled() !== settings.enabled ||
      this.formMode() !== settings.validationMode ||
      Number(this.formCodeValidHours()) !== Number(settings.codeValidHours ?? 12) ||
      this.formPixMode() !== (settings.pixMode ?? 'off') ||
      this.formPixKey().trim() !== '' ||
      this.formClearPixKey() ||
      this.formPixReceiverName().trim() !== (settings.pixReceiverName ?? '') ||
      this.formPixReceiverCity().trim() !== (settings.pixReceiverCity ?? '')
    );
  });
  readonly isToday = computed(() => this.dateFilter() === localDateKey());

  readonly newOrders = computed(() =>
    this.orders().filter((order) => order.status === 'received'),
  );
  readonly preparingOrders = computed(() =>
    this.orders().filter(
      (order) => order.status === 'accepted' || order.status === 'preparing',
    ),
  );
  readonly readyOrders = computed(() =>
    this.orders().filter((order) => order.status === 'ready'),
  );
  readonly historyOrders = computed(() =>
    this.orders().filter(
      (order) =>
        order.status === 'delivered' ||
        order.status === 'rejected' ||
        order.status === 'cancelled',
    ),
  );
  readonly deliveredTotal = computed(() =>
    this.historyOrders()
      .filter((order) => order.status === 'delivered')
      .reduce((sum, order) => sum + order.total, 0),
  );

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.state.set('not-found');
      return;
    }
    this.lotId = id;
    try {
      this.autoPrint.set(localStorage.getItem(`mare.autoPrint.${id}`) === '1');
    } catch {
      this.autoPrint.set(false);
    }
    this.load();
    const reload = () => this.scheduleSilentReload();
    this.subscriptions.push(
      this.realtime.menuOrderChanged$.subscribe((event) => {
        if (event.placeId && event.placeId !== this.lotId) return;
        reload();
      }),
      // Aviso genérico também serve de gatilho (pedido novo/decisão).
      this.realtime.notificationCreated$.subscribe(reload),
    );
    this.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && this.isToday()) {
        this.loadOrders(true);
      }
    }, POLL_MS);
  }

  ngOnDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    for (const subscription of this.subscriptions) subscription.unsubscribe();
  }

  retry(): void {
    this.load();
  }

  // ----- carga -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.getById(this.lotId).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        this.state.set('ready');
        if (isMenuOrderingType(lot.type)) {
          this.loadSettings();
          this.loadTables();
          this.loadOrders(false);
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

  private loadSettings(): void {
    this.settingsError.set(null);
    this.menuOrders.getSettings(this.lotId).subscribe({
      next: (settings) => this.applySettings(settings),
      error: (err: unknown) => {
        this.settingsError.set(
          apiErrorMessage(err, 'Não foi possível carregar a configuração da comanda.'),
        );
      },
    });
  }

  private applySettings(settings: MenuOrderSettings): void {
    this.settings.set(settings);
    this.formEnabled.set(settings.enabled);
    this.formMode.set(settings.validationMode);
    this.formCodeValidHours.set(settings.codeValidHours ?? 12);
    this.formPixMode.set(settings.pixMode ?? 'off');
    this.formPixKey.set('');
    this.formPixReceiverName.set(settings.pixReceiverName ?? '');
    this.formPixReceiverCity.set(settings.pixReceiverCity ?? '');
    this.formClearPixKey.set(false);
  }

  private loadTables(): void {
    this.tablesError.set(null);
    this.menuOrders.listTables(this.lotId).subscribe({
      next: (tables) => {
        this.tables.set(tables);
        void this.refreshTableQrs(tables);
      },
      error: (err: unknown) => {
        this.tablesError.set(apiErrorMessage(err, 'Não foi possível carregar as mesas.'));
      },
    });
  }

  loadOrders(silent: boolean): void {
    if (!silent) this.ordersLoading.set(true);
    this.menuOrders.listForPlace(this.lotId, '', this.dateFilter()).subscribe({
      next: (orders) => {
        this.ordersLoading.set(false);
        this.ordersError.set(null);
        const sorted = [...orders].sort(
          (a, b) =>
            new Date(a.createdAtUtc).getTime() - new Date(b.createdAtUtc).getTime(),
        );
        this.orders.set(sorted);
        this.maybeAutoPrint(sorted);
      },
      error: (err: unknown) => {
        this.ordersLoading.set(false);
        if (!silent) {
          this.ordersError.set(
            apiErrorMessage(err, 'Não foi possível carregar os pedidos.'),
          );
        }
      },
    });
  }

  onDateChange(date: string): void {
    this.dateFilter.set(date || localDateKey());
    this.queueSeeded = false;
    this.loadOrders(false);
  }

  backToToday(): void {
    this.dateFilter.set(localDateKey());
    this.queueSeeded = false;
    this.loadOrders(false);
  }

  private scheduleSilentReload(): void {
    if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    this.silentReloadTimer = setTimeout(() => {
      if (this.isToday()) this.loadOrders(true);
    }, 400);
  }

  // ----- configuração -----

  saveSettings(): void {
    if (this.settingsSaving() || this.orderingLocked()) return;
    const hours = Math.floor(Number(this.formCodeValidHours()));
    const pixMode = this.formPixMode();
    const pixKey = this.formPixKey().trim();
    const receiverName = this.formPixReceiverName().trim();
    const receiverCity = this.formPixReceiverCity().trim();
    if (pixMode !== 'off') {
      const hasKey =
        pixKey !== '' || (this.settings()?.hasPixKey === true && !this.formClearPixKey());
      if (!hasKey) {
        this.settingsError.set(
          'Para aceitar Pix, cadastre a chave Pix do local (e-mail, telefone, CPF/CNPJ ou chave aleatória).',
        );
        return;
      }
      if (!receiverName || !receiverCity) {
        this.settingsError.set(
          'Informe o nome e a cidade de quem recebe o Pix — eles vão no QR que o cliente paga.',
        );
        return;
      }
    }
    this.settingsSaving.set(true);
    this.settingsError.set(null);
    this.menuOrders
      .updateSettings(this.lotId, {
        enabled: this.formEnabled(),
        validationMode: this.formMode(),
        ...(Number.isFinite(hours) && hours > 0 ? { codeValidHours: hours } : {}),
        pixMode,
        pixReceiverName: receiverName || null,
        pixReceiverCity: receiverCity || null,
        // Chave omitida preserva a cadastrada; só manda quando digitada.
        ...(pixKey ? { pixKey } : {}),
        ...(this.formClearPixKey() ? { clearPixKey: true } : {}),
      })
      .subscribe({
        next: (settings) => {
          this.settingsSaving.set(false);
          this.applySettings(settings);
          this.toast.success(
            settings.enabled
              ? 'Comanda ligada: clientes já podem pedir pelo cardápio.'
              : 'Configuração da comanda salva.',
          );
        },
        error: (err: unknown) => {
          this.settingsSaving.set(false);
          const message = apiErrorMessage(
            err,
            'Não foi possível salvar a configuração da comanda.',
          );
          this.settingsError.set(message);
          this.toast.error(message);
        },
      });
  }

  regenerateCode(): void {
    if (this.codeBusy() || this.orderingLocked()) return;
    this.codeBusy.set(true);
    this.menuOrders.regenerateCode(this.lotId).subscribe({
      next: (response) => {
        this.codeBusy.set(false);
        this.revealedCode.set(response);
        this.settings.update((settings) =>
          settings
            ? { ...settings, hasCode: true, codeExpiresAtUtc: response.codeExpiresAtUtc }
            : settings,
        );
        this.toast.success('Código novo gerado. O anterior parou de valer.');
      },
      error: (err: unknown) => {
        this.codeBusy.set(false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível gerar o código agora.'));
      },
    });
  }

  hideRevealedCode(): void {
    this.revealedCode.set(null);
  }

  async copyText(text: string, successMessage: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.toast.success(successMessage);
    } catch {
      window.prompt('Copie aqui:', text);
    }
  }

  codeExpiresLabel(): string {
    const expires = this.settings()?.codeExpiresAtUtc;
    return expires ? validUntilLabel(expires) : '';
  }

  revealedCodeExpiresLabel(): string {
    const revealed = this.revealedCode();
    return revealed ? validUntilLabel(revealed.codeExpiresAtUtc) : '';
  }

  // ----- mesas -----

  /** Link completo do QR da mesa; null quando a API não devolveu token/caminho. */
  tableOrderUrl(table: MenuOrderTable): string | null {
    const path =
      table.orderUrlPath?.trim() ||
      (table.token ? `/local/${this.lotId}?mesa=${encodeURIComponent(table.token)}` : null);
    if (!path) return null;
    return path.startsWith('http') ? path : `${window.location.origin}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  private async refreshTableQrs(tables: MenuOrderTable[]): Promise<void> {
    const urls = new Map<string, string>();
    for (const table of tables) {
      const url = this.tableOrderUrl(table);
      if (!url) continue;
      try {
        urls.set(
          table.id,
          await QRCode.toDataURL(url, {
            margin: 1,
            width: 360,
            errorCorrectionLevel: 'M',
            color: { dark: '#13283a', light: '#ffffff' },
          }),
        );
      } catch {
        // Sem QR desenhado, o link copiável continua sendo o caminho.
      }
    }
    this.tableQrUrls.set(urls);
  }

  createTable(): void {
    const name = this.newTableName().trim();
    if (!name || this.tableBusy() || this.orderingLocked()) return;
    this.tableBusy.set(true);
    this.menuOrders.createTable(this.lotId, name).subscribe({
      next: (table) => {
        this.tableBusy.set(false);
        this.newTableName.set('');
        const tables = [...this.tables(), table];
        this.tables.set(tables);
        void this.refreshTableQrs(tables);
        this.toast.success(`Mesa “${table.name}” criada.`);
      },
      error: (err: unknown) => {
        this.tableBusy.set(false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível criar a mesa.'));
      },
    });
  }

  startRenameTable(table: MenuOrderTable): void {
    this.editingTableId.set(table.id);
    this.editingTableName.set(table.name);
  }

  cancelRenameTable(): void {
    this.editingTableId.set(null);
  }

  saveRenameTable(table: MenuOrderTable): void {
    const name = this.editingTableName().trim();
    if (!name || this.tableBusy()) return;
    this.tableBusy.set(true);
    this.menuOrders.renameTable(this.lotId, table.id, name).subscribe({
      next: (updated) => {
        this.tableBusy.set(false);
        this.editingTableId.set(null);
        this.replaceTable({ ...table, ...updated });
        this.toast.success('Mesa renomeada.');
      },
      error: (err: unknown) => {
        this.tableBusy.set(false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível renomear a mesa.'));
      },
    });
  }

  deleteTable(table: MenuOrderTable): void {
    if (this.tableBusy()) return;
    this.tableBusy.set(true);
    this.menuOrders.deleteTable(this.lotId, table.id).subscribe({
      next: () => {
        this.tableBusy.set(false);
        this.confirmDeleteTableId.set(null);
        const tables = this.tables().filter((item) => item.id !== table.id);
        this.tables.set(tables);
        void this.refreshTableQrs(tables);
        this.toast.success(`Mesa “${table.name}” excluída. O QR dela parou de valer.`);
      },
      error: (err: unknown) => {
        this.tableBusy.set(false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível excluir a mesa.'));
      },
    });
  }

  regenerateTableToken(table: MenuOrderTable): void {
    if (this.tableBusy() || this.orderingLocked()) return;
    this.tableBusy.set(true);
    this.menuOrders.regenerateTableToken(this.lotId, table.id).subscribe({
      next: (response) => {
        this.tableBusy.set(false);
        this.confirmRegenTableId.set(null);
        this.replaceTable({
          ...table,
          ...response.table,
          token: response.token,
          orderUrlPath: response.orderUrlPath,
        });
        this.toast.success(
          `QR novo da mesa “${table.name}” gerado. O impresso antigo parou de valer.`,
        );
      },
      error: (err: unknown) => {
        this.tableBusy.set(false);
        this.toast.error(
          apiErrorMessage(err, 'Não foi possível gerar um QR novo para a mesa.'),
        );
      },
    });
  }

  private replaceTable(table: MenuOrderTable): void {
    const tables = this.tables().map((item) => (item.id === table.id ? table : item));
    this.tables.set(tables);
    void this.refreshTableQrs(tables);
  }

  downloadTableQr(table: MenuOrderTable): void {
    const dataUrl = this.tableQrUrls().get(table.id);
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `qr-${table.name.toLowerCase().replace(/[^a-z0-9]+/gi, '-')}.png`;
    link.click();
  }

  printTableQr(table: MenuOrderTable): void {
    const dataUrl = this.tableQrUrls().get(table.id);
    const url = this.tableOrderUrl(table);
    if (!dataUrl || !url) return;
    const printWindow = window.open('', '_blank', 'width=480,height=640');
    if (!printWindow) {
      this.toast.error('O navegador bloqueou a janela de impressão. Baixe o QR e imprima o arquivo.');
      return;
    }
    const placeName = escapeHtml(this.lot()?.name ?? 'Maré');
    const tableName = escapeHtml(table.name);
    printWindow.document.write(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>QR ${tableName}</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;padding:32px;color:#13283a}
img{width:280px;height:280px}h1{margin:0 0 4px;font-size:22px}h2{margin:0 0 16px;font-size:17px;color:#24506b}
p{color:#3b4852}</style></head><body>
<h1>${placeName}</h1><h2>${tableName}</h2>
<img src="${dataUrl}" alt="QR code para pedir pelo cardápio">
<p>Aponte a câmera para pedir pelo cardápio.<br>Sem pagamento pelo aplicativo: a conta fecha no local.</p>
<script>window.onload=()=>window.print()</script></body></html>`);
    printWindow.document.close();
  }

  // ----- ações da fila -----

  money(value: number): string {
    return formatBrl(value);
  }

  whenLabel(order: MenuOrder): string {
    return menuOrderWhenLabel(order.createdAtUtc);
  }

  isBusy(orderId: string): boolean {
    return this.busyIds().has(orderId);
  }

  runAction(order: MenuOrder, action: OwnerMenuOrderAction, reason?: string): void {
    if (this.isBusy(order.id)) return;
    this.setOrderBusy(order.id, true);
    this.menuOrders.ownerAction(this.lotId, order.id, action, reason).subscribe({
      next: (updated) => {
        this.busyIds.update((ids) => {
          const next = new Set(ids);
          next.delete(order.id);
          return next;
        });
        this.dialog.set(null);
        this.dialogReason.set('');
        this.orders.update((orders) =>
          orders.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
        );
        this.toast.success(this.actionSuccessMessage(action));
      },
      error: (err: unknown) => {
        this.busyIds.update((ids) => {
          const next = new Set(ids);
          next.delete(order.id);
          return next;
        });
        const message = apiErrorMessage(err, 'Não foi possível concluir a ação agora.');
        this.dialogError.set(message);
        this.toast.error(message);
        // Estado pode ter mudado por outro aparelho: recarrega em silêncio.
        this.loadOrders(true);
      },
    });
  }

  openDialog(order: MenuOrder, kind: DialogKind): void {
    this.dialog.set({ id: order.id, kind });
    this.dialogReason.set('');
    this.dialogError.set(null);
  }

  closeDialog(): void {
    this.dialog.set(null);
    this.dialogReason.set('');
    this.dialogError.set(null);
  }

  confirmDialog(order: MenuOrder): void {
    const dialog = this.dialog();
    if (!dialog) return;
    const reason = this.dialogReason().trim();
    if (dialog.kind === 'reject' && !reason) {
      this.dialogError.set('Conte o motivo da recusa para o cliente entender.');
      return;
    }
    this.runAction(order, dialog.kind, reason || undefined);
  }

  // ----- pagamento na fila -----

  isPix(order: MenuOrder): boolean {
    return isPixOrder(order);
  }

  orderHasSplit(order: MenuOrder): boolean {
    return hasSplit(order);
  }

  /** "+ Bacon · + R$ 5,00" da opção escolhida no item do pedido. */
  optionLabel(option: MenuOrderItemOption): string {
    const delta = option.priceDelta > 0 ? ` · + ${formatBrl(option.priceDelta)}` : '';
    return `${option.groupName}: ${option.optionName}${delta}`;
  }

  /** Confirmar recebimento: Pix aguardando (avisado ou não pelo cliente). */
  canConfirmPayment(order: MenuOrder): boolean {
    return (
      this.isPix(order) &&
      !hasSplit(order) &&
      (order.paymentStatus === 'awaitingConfirmation' || order.paymentStatus === 'unpaid') &&
      order.status !== 'rejected' &&
      order.status !== 'cancelled'
    );
  }

  confirmPayment(order: MenuOrder): void {
    if (this.isBusy(order.id)) return;
    this.setOrderBusy(order.id, true);
    this.menuOrders.confirmPayment(this.lotId, order.id).subscribe({
      next: (updated) => {
        this.setOrderBusy(order.id, false);
        this.mergeOrder(updated);
        this.toast.success('Recebimento do Pix confirmado. O cliente já vê como pago.');
      },
      error: (err: unknown) => {
        this.setOrderBusy(order.id, false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível confirmar o recebimento agora.'));
        this.loadOrders(true);
      },
    });
  }

  refundManual(order: MenuOrder): void {
    if (this.isBusy(order.id)) return;
    this.setOrderBusy(order.id, true);
    this.menuOrders.refundManual(this.lotId, order.id).subscribe({
      next: (updated) => {
        this.setOrderBusy(order.id, false);
        this.mergeOrder(updated);
        this.toast.success('Estorno manual registrado.');
      },
      error: (err: unknown) => {
        this.setOrderBusy(order.id, false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível registrar o estorno agora.'));
        this.loadOrders(true);
      },
    });
  }

  canConfirmSplitPart(part: MenuOrderSplitPart): boolean {
    return part.paymentStatus === 'awaitingConfirmation' || part.paymentStatus === 'unpaid';
  }

  confirmSplitPart(order: MenuOrder, part: MenuOrderSplitPart): void {
    const key = `part:${part.id}`;
    if (this.busyIds().has(key)) return;
    this.setOrderBusy(key, true);
    this.menuOrders.confirmSplitPart(this.lotId, order.id, part.id).subscribe({
      next: (updated) => {
        this.setOrderBusy(key, false);
        this.mergeOrder(updated);
        this.toast.success(
          `Parte ${this.partNumber(order, part)} confirmada como paga.`,
        );
      },
      error: (err: unknown) => {
        this.setOrderBusy(key, false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível confirmar a parte agora.'));
        this.loadOrders(true);
      },
    });
  }

  partNumber(order: MenuOrder, part: MenuOrderSplitPart): number {
    return splitPartNumber(order, part);
  }

  partStatusLabel(part: MenuOrderSplitPart): string {
    return splitPartPaymentLabel(part);
  }

  isPartBusy(part: MenuOrderSplitPart): boolean {
    return this.busyIds().has(`part:${part.id}`);
  }

  private mergeOrder(updated: MenuOrder): void {
    this.orders.update((orders) =>
      orders.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
    );
  }

  private setOrderBusy(key: string, busy: boolean): void {
    this.busyIds.update((ids) => {
      const next = new Set(ids);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  // ----- impressão de cozinha (cupom 80mm) -----

  setAutoPrint(enabled: boolean): void {
    this.autoPrint.set(enabled);
    try {
      localStorage.setItem(`mare.autoPrint.${this.lotId}`, enabled ? '1' : '0');
    } catch {
      // Sem localStorage: vale só nesta sessão.
    }
    this.toast.info(
      enabled
        ? 'Auto-imprimir ligado: pedido novo na fila de hoje imprime o cupom sozinho.'
        : 'Auto-imprimir desligado.',
    );
  }

  /** Imprime o cupom do pedido (só ele aparece no @media print). */
  printOrder(order: MenuOrder): void {
    this.printTicket.set(order);
    // Espera o cupom entrar no DOM antes de abrir a impressão.
    requestAnimationFrame(() => {
      setTimeout(() => window.print(), 30);
    });
  }

  /**
   * Auto-imprimir: a primeira carga só registra o que já estava na
   * fila; depois, pedido novo de hoje imprime o mais novo uma vez
   * (vários de uma vez: imprime o mais novo e avisa quantos vieram).
   * Aba oculta não imprime nem marca como visto — imprime quando a
   * fila recarregar com a aba visível.
   */
  private maybeAutoPrint(orders: MenuOrder[]): void {
    if (!this.isToday()) return;
    if (!this.queueSeeded) {
      this.knownOrderIds = new Set(orders.map((order) => order.id));
      this.queueSeeded = true;
      return;
    }
    const fresh = orders.filter((order) => !this.knownOrderIds.has(order.id));
    if (fresh.length === 0) return;
    if (!this.autoPrint()) {
      for (const order of fresh) this.knownOrderIds.add(order.id);
      return;
    }
    if (document.visibilityState !== 'visible') return;
    for (const order of fresh) this.knownOrderIds.add(order.id);
    const newest = fresh[fresh.length - 1];
    if (fresh.length > 1) {
      this.toast.info(
        `${fresh.length} pedidos novos chegaram — imprimindo o mais novo. Confira os outros na fila.`,
      );
    }
    this.printOrder(newest);
  }

  /** Horário cheio do cupom ("30/12/2026 às 19:42"). */
  ticketWhen(order: MenuOrder): string {
    const date = new Date(order.createdAtUtc);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  ticketStatusLabel(order: MenuOrder): string {
    return menuOrderStatusLabel(order.status);
  }

  ticketPaymentLabel(order: MenuOrder): string {
    return menuOrderPaymentLabel(order);
  }

  private actionSuccessMessage(action: OwnerMenuOrderAction): string {
    switch (action) {
      case 'accept':
        return 'Pedido aceito. O cliente já foi avisado.';
      case 'ready':
        return 'Pedido pronto para entregar.';
      case 'deliver':
        return 'Pedido entregue. Bom trabalho!';
      case 'reject':
        return 'Pedido recusado e cliente avisado.';
      case 'cancel':
        return 'Pedido cancelado e cliente avisado.';
    }
  }
}

/** Nome do local/mesa na janela de impressão, sem virar HTML. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
