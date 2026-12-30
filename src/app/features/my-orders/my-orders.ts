import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { MenuOrdersService } from '../../core/menu-orders.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import {
  MENU_ORDER_STEPS,
  MenuOrder,
  MenuOrderStatusChip,
  formatBrl,
  isActiveMenuOrder,
  menuOrderStepIndex,
  menuOrderWhenLabel,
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
 * recarrega em silêncio; polling leve cobre a queda da conexão.
 * A conta fecha no local — a tela repete isso sem prometer pagamento.
 */
@Component({
  selector: 'app-my-orders',
  imports: [RouterLink, NgTemplateOutlet, MenuOrderStatusChip],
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
      if (document.visibilityState === 'visible' && this.active().length > 0) {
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
