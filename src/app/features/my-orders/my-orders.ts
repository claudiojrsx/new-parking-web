import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { MenuOrdersService } from '../../core/menu-orders.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { MenuOrderPaymentChip, PixPaymentPanel } from '../../shared/menu-payment';
import {
  MENU_ORDER_STEPS,
  MenuOrder,
  MenuOrderItemOption,
  MenuOrderSplitPart,
  MenuOrderStatusChip,
  formatBrl,
  hasSplit,
  isActiveMenuOrder,
  isPixOrder,
  menuOrderStepIndex,
  menuOrderWhenLabel,
  splitPartNumber,
  splitPartPaymentLabel,
} from '../../shared/menu-orders';

type MyOrdersState = 'loading' | 'ready' | 'error';

/** Polling leve de reserva (além do tempo real). */
const POLL_MS = 20_000;

/**
 * Meus pedidos (/meus-pedidos, só logado): pedidos da comanda digital
 * da conta (GET /me/menu-orders), ativos primeiro com linha do tempo
 * (Recebido → Preparando → Pronto → Entregue), histórico depois.
 * Cancelar só antes de o local aceitar, com confirmação na tela.
 *
 * Status ao vivo: tempo real (menuOrderChanged e o aviso genérico)
 * recarrega em silêncio; polling leve cobre a queda da conexão
 * (inclusive esperando confirmação de Pix depois da entrega).
 *
 * Pagamento (pacote Goomer): pedido Pix mostra o selo do pagamento
 * e reabre QR/copia-e-cola + "Já paguei" aqui; a confirmação é
 * manual pelo local. Dá para dividir a conta em N partes iguais,
 * cada uma com seu Pix e seu "já paguei"; a soma das partes é
 * conferida na tela contra o total.
 */
@Component({
  selector: 'app-my-orders',
  imports: [
    RouterLink,
    NgTemplateOutlet,
    FormsModule,
    MenuOrderStatusChip,
    MenuOrderPaymentChip,
    PixPaymentPanel,
  ],
  templateUrl: './my-orders.html',
  styleUrl: './my-orders.css',
})
export class MyOrders implements OnInit {
  private readonly menuOrders = inject(MenuOrdersService);
  private readonly toast = inject(ToastService);
  private readonly realtime = inject(RealtimeService);
  private readonly destroyRef = inject(DestroyRef);
  private silentReloadTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly steps = MENU_ORDER_STEPS;

  readonly state = signal<MyOrdersState>('loading');
  readonly error = signal<string | null>(null);
  readonly items = signal<MenuOrder[]>([]);
  readonly confirmCancelId = signal<string | null>(null);
  readonly cancellingIds = signal<ReadonlySet<string>>(new Set());
  /** Operações de pagamento em andamento (claim/split por pedido/parte). */
  readonly paymentBusy = signal<ReadonlySet<string>>(new Set());
  /** Quantas pessoas na divisão, por pedido (input numérico: number/null). */
  readonly splitPeopleInput = signal<ReadonlyMap<string, number | string | null>>(new Map());
  /** Pedidos com o painel Pix aberto (reabrir QR/copia-e-cola). */
  readonly pixOpenIds = signal<ReadonlySet<string>>(new Set());

  readonly active = computed<MenuOrder[]>(() =>
    this.items()
      .filter(isActiveMenuOrder)
      .sort(
        (a, b) =>
          new Date(a.createdAtUtc).getTime() - new Date(b.createdAtUtc).getTime(),
      ),
  );

  readonly history = computed<MenuOrder[]>(() =>
    this.items()
      .filter((order) => !isActiveMenuOrder(order))
      .sort(
        (a, b) =>
          new Date(b.createdAtUtc).getTime() - new Date(a.createdAtUtc).getTime(),
      ),
  );

  ngOnInit(): void {
    this.load();
    const reload = () => this.scheduleSilentReload();
    const subscriptions = [
      this.realtime.menuOrderChanged$.subscribe(reload),
      this.realtime.notificationCreated$.subscribe(reload),
    ];
    const pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && this.needsPolling()) {
        this.load(true);
      }
    }, POLL_MS);
    this.destroyRef.onDestroy(() => {
      for (const subscription of subscriptions) subscription.unsubscribe();
      clearInterval(pollTimer);
      if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    });
  }

  retry(): void {
    this.load();
  }

  money(value: number): string {
    return formatBrl(value);
  }

  whenLabel(order: MenuOrder): string {
    return menuOrderWhenLabel(order.createdAtUtc);
  }

  stepIndex(order: MenuOrder): number {
    return menuOrderStepIndex(order.status);
  }

  canCancel(order: MenuOrder): boolean {
    return order.status === 'received';
  }

  /** Polling enquanto houver pedido ativo ou Pix esperando confirmação. */
  private needsPolling(): boolean {
    return this.items().some(
      (order) =>
        isActiveMenuOrder(order) ||
        order.paymentStatus === 'awaitingConfirmation' ||
        order.refundPending === true ||
        (order.splitParts ?? []).some(
          (part) => part.paymentStatus === 'awaitingConfirmation',
        ),
    );
  }

  // ----- pagamento Pix -----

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

  isPaymentBusy(key: string): boolean {
    return this.paymentBusy().has(key);
  }

  isPixOpen(order: MenuOrder): boolean {
    // Pedido Pix ainda não pago abre sozinho; pago fica recolhido.
    if (order.paymentStatus === 'unpaid' || order.paymentStatus === 'awaitingConfirmation') {
      return true;
    }
    return this.pixOpenIds().has(order.id);
  }

  togglePixOpen(order: MenuOrder): void {
    this.pixOpenIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(order.id)) next.delete(order.id);
      else next.add(order.id);
      return next;
    });
  }

  claimPaid(order: MenuOrder): void {
    const key = `claim:${order.id}`;
    if (this.isPaymentBusy(key)) return;
    this.setPaymentBusy(key, true);
    this.menuOrders.claimPaidMine(order.id).subscribe({
      next: (updated) => {
        this.setPaymentBusy(key, false);
        this.mergeOrder(updated);
        this.toast.success('Aviso enviado! Agora é aguardar o local confirmar o recebimento.');
      },
      error: (err: unknown) => {
        this.setPaymentBusy(key, false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível avisar o pagamento agora.'));
        this.load(true);
      },
    });
  }

  // ----- divisão da conta -----

  /** Pode dividir? Pix, sem divisão ainda e pedido não encerrado sem entrega. */
  canSplit(order: MenuOrder): boolean {
    return (
      this.isPix(order) &&
      !hasSplit(order) &&
      order.paymentStatus !== 'paid' &&
      order.status !== 'rejected' &&
      order.status !== 'cancelled'
    );
  }

  splitPeopleValue(order: MenuOrder): number | string | null {
    return this.splitPeopleInput().get(order.id) ?? 2;
  }

  setSplitPeople(order: MenuOrder, value: number | string | null): void {
    this.splitPeopleInput.update((map) => new Map(map).set(order.id, value));
  }

  /** Prévia por pessoa ("≈ R$ 25,00 por pessoa"); null = número inválido. */
  splitPreview(order: MenuOrder): string | null {
    const people = this.parsedSplitPeople(order);
    if (!people) return null;
    return `≈ ${formatBrl(Math.round((order.total / people) * 100) / 100)} por pessoa`;
  }

  private parsedSplitPeople(order: MenuOrder): number | null {
    const people = Number(String(this.splitPeopleValue(order) ?? '').trim());
    if (!Number.isInteger(people) || people < 2 || people > 20) return null;
    return people;
  }

  splitOrder(order: MenuOrder): void {
    const key = `split:${order.id}`;
    const people = this.parsedSplitPeople(order);
    if (!people || this.isPaymentBusy(key)) {
      if (!people) this.toast.error('Informe entre 2 e 20 pessoas para dividir a conta.');
      return;
    }
    this.setPaymentBusy(key, true);
    this.menuOrders.splitMine(order.id, people).subscribe({
      next: (updated) => {
        this.setPaymentBusy(key, false);
        this.mergeOrder(updated);
        this.toast.success(`Conta dividida em ${people} partes, cada uma com seu Pix.`);
      },
      error: (err: unknown) => {
        this.setPaymentBusy(key, false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível dividir a conta agora.'));
        this.load(true);
      },
    });
  }

  claimSplitPart(order: MenuOrder, part: MenuOrderSplitPart): void {
    const key = `claim-part:${part.id}`;
    if (this.isPaymentBusy(key)) return;
    this.setPaymentBusy(key, true);
    this.menuOrders.claimSplitPartMine(order.id, part.id).subscribe({
      next: (updated) => {
        this.setPaymentBusy(key, false);
        this.mergeOrder(updated);
        this.toast.success('Aviso enviado! O local confirma o recebimento da parte.');
      },
      error: (err: unknown) => {
        this.setPaymentBusy(key, false);
        this.toast.error(apiErrorMessage(err, 'Não foi possível avisar o pagamento da parte.'));
        this.load(true);
      },
    });
  }

  partNumber(order: MenuOrder, part: MenuOrderSplitPart): number {
    return splitPartNumber(order, part);
  }

  partStatusLabel(part: MenuOrderSplitPart): string {
    return splitPartPaymentLabel(part);
  }

  /** Soma das partes conferida contra o total (em centavos). */
  splitSumLabel(order: MenuOrder): string {
    const parts = order.splitParts ?? [];
    const sumCents = parts.reduce((sum, part) => sum + Math.round(part.amount * 100), 0);
    const totalCents = Math.round(order.total * 100);
    const sum = formatBrl(sumCents / 100);
    return sumCents === totalCents
      ? `Soma das partes: ${sum} — confere com o total.`
      : `Soma das partes: ${sum} (total do pedido: ${formatBrl(order.total)}).`;
  }

  private mergeOrder(updated: MenuOrder): void {
    this.items.update((items) =>
      items.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
    );
  }

  private setPaymentBusy(key: string, busy: boolean): void {
    this.paymentBusy.update((keys) => {
      const next = new Set(keys);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  cancel(order: MenuOrder): void {
    if (this.cancellingIds().has(order.id)) return;
    this.cancellingIds.update((ids) => new Set(ids).add(order.id));
    this.menuOrders.cancelMine(order.id).subscribe({
      next: (updated) => {
        this.cancellingIds.update((ids) => {
          const next = new Set(ids);
          next.delete(order.id);
          return next;
        });
        this.confirmCancelId.set(null);
        this.items.update((items) =>
          items.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
        );
        this.toast.success('Pedido cancelado.');
      },
      error: (err: unknown) => {
        this.cancellingIds.update((ids) => {
          const next = new Set(ids);
          next.delete(order.id);
          return next;
        });
        this.confirmCancelId.set(null);
        this.toast.error(
          apiErrorMessage(err, 'Não foi possível cancelar o pedido agora.'),
        );
        this.load(true);
      },
    });
  }

  private load(silent = false): void {
    if (!silent) {
      this.state.set('loading');
      this.error.set(null);
    }
    this.menuOrders.listMine().subscribe({
      next: (items) => {
        this.items.set(items);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        if (silent) return;
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar seus pedidos.'));
      },
    });
  }

  private scheduleSilentReload(): void {
    if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    this.silentReloadTimer = setTimeout(() => this.load(true), 400);
  }
}
