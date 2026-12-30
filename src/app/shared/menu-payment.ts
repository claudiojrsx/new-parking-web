import { Component, effect, inject, input, output, signal } from '@angular/core';
import QRCode from 'qrcode';
import { ToastService } from '../core/toast.service';
import {
  MenuOrder,
  MenuOrderPaymentStatus,
  formatBrl,
  menuOrderPaymentClass,
  menuOrderPaymentLabel,
} from './menu-orders';

/**
 * Pagamento Pix da comanda (pacote Goomer), compartilhado entre o
 * detalhe público (pedido recém-enviado), Meus pedidos (pedido
 * inteiro e partes da divisão) e a fila do dono (selo).
 *
 * O Pix é manual: o servidor gera o copia-e-cola (pixPayload), o QR
 * é desenhado no aparelho com a lib `qrcode` (nenhum serviço
 * externo), o cliente paga no banco dele, avisa "Já paguei" e o
 * local confirma o recebimento na fila. A tela diz isso com todas
 * as letras — nada de prometer confirmação automática.
 */

/** Selo do pagamento do pedido (cliente e dono usam o mesmo). */
@Component({
  selector: 'app-menu-order-payment',
  template: `<span class="payment-chip" [class]="chipClass()">{{ label() }}</span>`,
  styles: `
    :host { display: inline-flex; }
    .payment-chip {
      padding: 0.14rem 0.65rem; border-radius: 999px;
      border: 1px solid var(--border-strong); background: var(--surface-2);
      color: var(--text-2); font-size: 0.8rem; font-weight: 800; white-space: nowrap;
    }
    .payment-chip.is-paid {
      background: var(--success-soft); border-color: var(--success-border);
      color: var(--success-ink-strong);
    }
    .payment-chip.is-awaiting {
      background: var(--accent-soft); border-color: var(--accent-border);
      color: var(--accent-ink-strong);
    }
    .payment-chip.is-unpaid {
      background: var(--primary-soft); border-color: var(--primary-border);
      color: var(--primary-ink);
    }
    .payment-chip.is-refund {
      background: var(--danger-soft); border-color: var(--danger-border);
      color: var(--danger-ink);
    }
  `,
})
export class MenuOrderPaymentChip {
  readonly order = input.required<MenuOrder>();

  protected label(): string {
    return menuOrderPaymentLabel(this.order());
  }

  protected chipClass(): string {
    return `payment-chip ${menuOrderPaymentClass(this.order())}`;
  }
}

/**
 * Painel Pix de um valor (pedido inteiro ou parte da divisão):
 * QR + copia-e-cola com copiar + "Já paguei" enquanto não pago.
 * Quem chama decide o que o claim faz (pedido ou parte).
 */
@Component({
  selector: 'app-pix-payment',
  template: `
    <div class="pix-panel">
      @if (status() === 'paid') {
        <p class="pix-done" role="status">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
          Pagamento confirmado pelo local. Obrigado!
        </p>
      } @else if (status() === 'refundedManual') {
        <p class="pix-note" role="status">Estorno manual registrado pelo local.</p>
      } @else if (payload()) {
        <div class="pix-main">
          @if (qrUrl()) {
            <img class="pix-qr" [src]="qrUrl()" width="168" height="168"
              [alt]="'QR code Pix de ' + money(amount())" />
          }
          <div class="pix-body">
            <p class="pix-amount">Pague <strong>{{ money(amount()) }}</strong> por Pix</p>
            <p class="pix-note">
              Aponte a câmera do aplicativo do seu banco para o QR — ou copie o
              código abaixo e cole no Pix copia-e-cola. Depois toque em
              <strong>“Já paguei”</strong>: o local confere o recebimento e
              confirma aqui (a confirmação é manual, pode levar alguns minutos).
            </p>
            <label class="pix-code-label">
              <span>Pix copia-e-cola</span>
              <span class="pix-code-row">
                <input type="text" readonly [value]="payload()" aria-label="Código Pix copia-e-cola"
                  (focus)="$any($event.target).select()" />
                <button type="button" class="btn btn-secondary" (click)="copyPayload()">
                  Copiar código
                </button>
              </span>
            </label>
            @if (status() === 'awaitingConfirmation') {
              <p class="pix-awaiting" role="status">
                Você já avisou o pagamento — aguardando o local confirmar o
                recebimento. Se pagou agora, aguarde um pouco; se algo der
                errado, fale com a equipe do local.
              </p>
            } @else {
              <button type="button" class="btn btn-primary pix-claim" [disabled]="busy()"
                (click)="claimPaid.emit()">
                @if (busy()) { <span class="spinner" aria-hidden="true"></span> Avisando… }
                @else { Já paguei }
              </button>
            }
          </div>
        </div>
      } @else {
        <p class="pix-note" role="status">
          O código Pix ainda não está disponível. Fale com a equipe do local
          para fechar a conta.
        </p>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .pix-panel {
      margin-top: 0.8rem; padding: 0.9rem 1rem;
      border: 1px solid var(--primary-border); border-radius: var(--radius);
      background: var(--surface);
    }
    .pix-main { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-start; }
    .pix-qr {
      flex: none; width: 168px; height: 168px; max-width: 100%;
      border: 1px solid var(--border); border-radius: var(--radius-sm);
      background: #fff; padding: 6px; box-sizing: border-box;
    }
    .pix-body { flex: 1; min-width: min(260px, 100%); display: grid; gap: 0.55rem; }
    .pix-amount { margin: 0; color: var(--text-2); }
    .pix-amount strong { color: var(--heading); font-size: 1.08rem; }
    .pix-note { margin: 0; color: var(--muted); font-size: 0.9rem; line-height: 1.5; }
    .pix-code-label { display: grid; gap: 0.3rem; font-weight: 600; font-size: 0.85rem; color: var(--text-2); }
    .pix-code-row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .pix-code-row input {
      flex: 1; min-width: 150px; min-height: 40px; padding: 0.5rem 0.7rem;
      font: inherit; font-size: 0.82rem; border: 1px solid var(--border-strong);
      border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text);
      text-overflow: ellipsis;
    }
    .pix-code-row input:focus { outline: none; border-color: var(--primary-ink); box-shadow: var(--ring); }
    .pix-claim { justify-self: start; }
    .pix-awaiting {
      margin: 0; padding: 0.65rem 0.8rem; border-radius: var(--radius-sm);
      border: 1px solid var(--accent-border); background: var(--accent-soft);
      color: var(--accent-ink-strong); font-weight: 600; font-size: 0.9rem; line-height: 1.5;
    }
    .pix-done {
      display: flex; align-items: center; gap: 0.45rem; margin: 0;
      color: var(--success-ink-strong); font-weight: 700;
    }
    @media (max-width: 480px) {
      .pix-main { flex-direction: column; align-items: stretch; }
      .pix-qr { align-self: center; }
      .pix-claim { justify-self: stretch; }
    }
  `,
})
export class PixPaymentPanel {
  private readonly toast = inject(ToastService);

  /** Copia-e-cola gerado pelo servidor; null = ainda sem código. */
  readonly payload = input<string | null | undefined>(null);
  readonly amount = input.required<number>();
  readonly status = input<MenuOrderPaymentStatus | undefined>('unpaid');
  readonly busy = input(false);
  /** Cliente tocou "Já paguei" (claim do pedido ou da parte). */
  readonly claimPaid = output<void>();

  protected readonly qrUrl = signal<string | null>(null);

  constructor() {
    effect(() => {
      const payload = this.payload();
      if (!payload) {
        this.qrUrl.set(null);
        return;
      }
      let cancelled = false;
      QRCode.toDataURL(payload, {
        margin: 1,
        width: 420,
        errorCorrectionLevel: 'M',
        color: { dark: '#13283a', light: '#ffffff' },
      })
        .then((url) => {
          if (!cancelled) this.qrUrl.set(url);
        })
        .catch(() => {
          // Sem QR desenhado, o copia-e-cola continua sendo o caminho.
          if (!cancelled) this.qrUrl.set(null);
        });
      return () => {
        cancelled = true;
      };
    });
  }

  protected money(value: number): string {
    return formatBrl(value);
  }

  protected async copyPayload(): Promise<void> {
    const payload = this.payload();
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      this.toast.success('Código Pix copiado. Cole no aplicativo do seu banco.');
    } catch {
      window.prompt('Copie o código Pix aqui:', payload);
    }
  }
}
