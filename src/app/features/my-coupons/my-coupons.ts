import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { CouponsService, MyCouponEntry } from '../../core/coupons.service';
import { CouponQr, couponDateLabel, myCouponStatusLabel } from '../../shared/coupons';

/**
 * Página Meus cupons (/meus-cupons), conta opcional: deslogado, os
 * cupons deste aparelho; logado, os da conta (qualquer aparelho)
 * fundidos com os do aparelho ainda não migrados, sem duplicar código.
 * QR/código para apresentar no local; ao abrir, confere o status no
 * servidor e, sem rede, mostra o retrato guardado com aviso discreto.
 */
@Component({
  selector: 'app-my-coupons',
  imports: [RouterLink, CouponQr],
  templateUrl: './my-coupons.html',
  styleUrl: './my-coupons.css',
})
export class MyCoupons implements OnInit {
  private readonly couponsService = inject(CouponsService);
  private readonly auth = inject(AuthService);
  readonly isAuthenticated = this.auth.isAuthenticated;

  readonly refreshing = signal(false);
  readonly refreshError = signal<string | null>(null);
  readonly refreshed = signal(false);
  readonly confirmRemoveCode = signal<string | null>(null);
  readonly copiedCode = signal<string | null>(null);
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Válidos primeiro (os que vencem antes na frente), depois usados e
   * expirados — o que dá para usar hoje é o que importa no balcão.
   */
  readonly coupons = computed<MyCouponEntry[]>(() => {
    const order = { claimed: 0, redeemed: 1, expired: 2 };
    return [...this.couponsService.myCoupons()].sort(
      (a, b) =>
        order[a.status] - order[b.status] ||
        new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime() ||
        b.savedAt - a.savedAt,
    );
  });

  readonly usableCount = this.couponsService.usableCount;

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    if (this.refreshing()) return;
    if (this.couponsService.count() === 0 && !this.isAuthenticated()) return;
    this.refreshing.set(true);
    this.refreshError.set(null);
    this.couponsService.refreshStatus().subscribe({
      next: () => {
        this.refreshing.set(false);
        this.refreshed.set(true);
      },
      error: (err: unknown) => {
        this.refreshing.set(false);
        this.refreshError.set(
          apiErrorMessage(
            err,
            'Não consegui conferir o status agora — mostrando o que está guardado.',
          ),
        );
      },
    });
  }

  statusLabel(entry: MyCouponEntry): string {
    return myCouponStatusLabel(entry.status);
  }

  validityLabel(entry: MyCouponEntry): string {
    return couponDateLabel(entry.endsAt);
  }

  redeemedLabel(entry: MyCouponEntry): string {
    return couponDateLabel(entry.redeemedAt);
  }

  askRemove(code: string): void {
    this.confirmRemoveCode.set(code);
  }

  cancelRemove(): void {
    this.confirmRemoveCode.set(null);
  }

  remove(entry: MyCouponEntry): void {
    this.couponsService.removeLocal(entry.code);
    this.confirmRemoveCode.set(null);
  }

  async copyCode(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      window.prompt('Copie o código do cupom:', code);
      return;
    }
    this.copiedCode.set(code);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copiedCode.set(null), 2500);
  }
}
