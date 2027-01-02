import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  ViewChild,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { AccountSyncService } from '../core/account-sync.service';
import { apiErrorMessage } from '../core/api-error';
import {
  PlanPaymentCreated,
  PlanPaymentService,
  PlanPaymentStatus,
} from '../core/plan-payment.service';
import { PlanId, planName } from './plans.config';

/**
 * Checkout Pix do plano (Mercado Pago): folha/modal da Maré aberta
 * a partir de /planos com a conta logada. Cria a cobrança ao abrir,
 * mostra QR + copia-e-cola com contagem regressiva e acompanha o
 * status ao vivo (polling leve) até pagar, expirar ou fechar.
 * Fechar NÃO cancela a cobrança: o Pix continua pagável até
 * expirar, e quem libera o plano é o backend ao confirmar.
 */

type CheckoutPhase = 'creating' | 'error' | PlanPaymentStatus;

const POLL_MS = 4000;

@Component({
  selector: 'app-plan-checkout',
  template: `
    <div class="checkout-backdrop" (click)="close()">
      <div
        class="checkout"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-checkout-title"
        (click)="$event.stopPropagation()">
        <div class="checkout-head">
          <h2 id="plan-checkout-title">Pagar o {{ name() }} com Pix</h2>
          <button
            #closeButton
            type="button"
            class="checkout-close"
            aria-label="Fechar pagamento"
            (click)="close()">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        @switch (phase()) {
          @case ('creating') {
            <p class="checkout-status" role="status">
              <span class="spinner" aria-hidden="true"></span>
              Gerando seu Pix…
            </p>
          }
          @case ('error') {
            <p class="alert alert-error" role="alert">{{ errorMessage() }}</p>
            <button type="button" class="btn btn-primary checkout-wide" (click)="create()">
              Tentar de novo
            </button>
          }
          @case ('paid') {
            <div class="checkout-done" role="status">
              <span class="checkout-done-icon" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11" /></svg>
              </span>
              <p>
                <strong>Pagamento confirmado</strong> — plano {{ name() }} liberado
                @if (planExpiresLabel(); as until) {
                  até {{ until }}
                }
                na sua conta.
              </p>
            </div>
            <button type="button" class="btn btn-primary checkout-wide" (click)="close()">
              Pronto
            </button>
          }
          @case ('pending') {
            @if (charge(); as payment) {
              <p class="checkout-amount">
                {{ money(payment.amount) }}
                @if (placesNote(); as note) {
                  <span class="checkout-places">{{ note }}</span>
                }
              </p>
              @if (payment.qrCodeBase64) {
                <img
                  class="checkout-qr"
                  [src]="'data:image/png;base64,' + payment.qrCodeBase64"
                  width="208"
                  height="208"
                  [alt]="'QR code Pix de ' + money(payment.amount) + ' para o plano ' + name()" />
              }
              <p class="checkout-note">
                Aponte a câmera do aplicativo do seu banco para o QR — ou copie o
                código abaixo e cole no Pix copia-e-cola. Assim que o pagamento
                confirmar, o plano libera sozinho na sua conta.
              </p>
              <label class="checkout-code-label">
                <span>Pix copia-e-cola</span>
                <span class="checkout-code-row">
                  <input
                    #codeInput
                    type="text"
                    readonly
                    [value]="payment.qrCode"
                    aria-label="Código Pix copia-e-cola"
                    (focus)="codeInput.select()" />
                  <button
                    type="button"
                    class="btn btn-secondary"
                    aria-live="polite"
                    (click)="copyCode(payment.qrCode, codeInput)">
                    {{ copied() ? 'Copiado' : 'Copiar' }}
                  </button>
                </span>
              </label>
              <p class="checkout-waiting" role="status">
                <span class="spinner" aria-hidden="true"></span>
                Aguardando pagamento… expira em
                <strong>{{ countdownLabel() }}</strong>
              </p>
              <p class="checkout-note">
                Fechar não cancela a cobrança: você pode pagar este Pix até ele
                expirar.
                @if (payment.ticketUrl) {
                  <a [href]="payment.ticketUrl" target="_blank" rel="noopener">
                    Abrir a página de pagamento
                  </a>
                }
              </p>
            }
          }
          @default {
            <p class="checkout-note checkout-terminal" role="status">{{ terminalMessage() }}</p>
            <button type="button" class="btn btn-primary checkout-wide" (click)="create()">
              Gerar novo Pix
            </button>
          }
        }

        @if (contactUrl(); as url) {
          <p class="checkout-help">
            Precisa de ajuda?
            <a [href]="url" target="_blank" rel="noopener">Fale com a equipe no WhatsApp</a>
          </p>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: contents; }
    .checkout-backdrop {
      position: fixed; inset: 0; z-index: 80;
      display: grid; place-items: center; padding: 1rem;
      background: rgb(19 40 58 / 0.52);
    }
    .checkout {
      width: min(460px, 100%); max-height: calc(100dvh - 2rem); overflow: auto;
      display: grid; gap: 0.85rem; padding: 1.35rem 1.25rem 1.15rem;
      background: var(--surface); color: var(--text);
      border: 1px solid var(--border); border-radius: var(--radius-lg);
      box-shadow: var(--shadow-hover);
      animation: page-in 0.25s var(--ease-out) both;
    }
    .checkout-head {
      display: flex; align-items: flex-start; gap: 0.75rem;
    }
    .checkout-head h2 {
      flex: 1; min-width: 0; margin: 0;
      font-size: 1.25rem; font-weight: 700; letter-spacing: -0.02em;
      color: var(--heading);
    }
    .checkout-close {
      flex: none; width: 38px; height: 38px;
      display: grid; place-items: center;
      border: 1px solid var(--border); border-radius: 50%;
      background: var(--surface-2); color: var(--text-2); cursor: pointer;
    }
    .checkout-close:hover { background: var(--surface-hover); }
    .checkout-close:focus-visible { outline: none; box-shadow: var(--ring); }
    .checkout-status {
      display: flex; align-items: center; gap: 0.55rem; margin: 0;
      color: var(--muted); font-weight: 600;
    }
    .checkout-amount {
      margin: 0; font-size: 1.6rem; font-weight: 750;
      letter-spacing: -0.03em; color: var(--heading);
    }
    .checkout-places {
      display: block; margin-top: 0.1rem;
      font-size: 0.9rem; font-weight: 600; letter-spacing: 0; color: var(--muted);
    }
    .checkout-qr {
      justify-self: center; width: 208px; height: 208px; max-width: 100%;
      border: 1px solid var(--border); border-radius: var(--radius-sm);
      background: #fff; padding: 8px; box-sizing: border-box;
    }
    .checkout-note { margin: 0; color: var(--muted); font-size: 0.92rem; line-height: 1.55; }
    .checkout-note a { color: var(--primary-ink); font-weight: 600; }
    .checkout-terminal { color: var(--text-2); }
    .checkout-code-label {
      display: grid; gap: 0.3rem;
      font-weight: 600; font-size: 0.85rem; color: var(--text-2);
    }
    .checkout-code-row { display: flex; gap: 0.5rem; }
    .checkout-code-row input {
      flex: 1; min-width: 0; min-height: 42px; padding: 0.5rem 0.7rem;
      font: inherit; font-size: 0.82rem;
      border: 1px solid var(--border-strong); border-radius: var(--radius-sm);
      background: var(--surface-2); color: var(--text); text-overflow: ellipsis;
    }
    .checkout-code-row input:focus {
      outline: none; border-color: var(--primary-ink); box-shadow: var(--ring);
    }
    .checkout-code-row .btn { flex: none; }
    .checkout-waiting {
      display: flex; align-items: center; gap: 0.5rem; margin: 0;
      padding: 0.65rem 0.8rem; border-radius: var(--radius-sm);
      border: 1px solid var(--accent-border); background: var(--accent-soft);
      color: var(--accent-ink-strong); font-weight: 600; font-size: 0.92rem;
    }
    .checkout-done {
      display: grid; justify-items: center; gap: 0.7rem;
      padding: 0.6rem 0 0.2rem; text-align: center;
    }
    .checkout-done-icon {
      width: 54px; height: 54px; display: grid; place-items: center;
      border-radius: 50%; border: 1px solid var(--success-border);
      background: var(--success-soft); color: var(--success-ink-strong);
    }
    .checkout-done p { margin: 0; color: var(--text-2); line-height: 1.55; max-width: 36ch; }
    .checkout-wide { justify-content: center; width: 100%; }
    .checkout-help {
      margin: 0; padding-top: 0.7rem; border-top: 1px solid var(--border);
      color: var(--muted); font-size: 0.88rem; text-align: center;
    }
    .checkout-help a { color: var(--primary-ink); font-weight: 600; }
    @media (max-width: 640px) {
      .checkout-backdrop { place-items: end stretch; padding: 0; }
      .checkout {
        width: 100%; max-height: 92dvh;
        border-radius: var(--radius-lg) var(--radius-lg) 0 0;
        border-bottom: 0;
        padding-bottom: calc(1.15rem + env(safe-area-inset-bottom));
      }
      .checkout-code-row { flex-wrap: wrap; }
      .checkout-code-row .btn { flex: 1 1 auto; justify-content: center; }
    }
  `,
})
export class PlanCheckout implements OnInit, AfterViewInit {
  private readonly payments = inject(PlanPaymentService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly destroyRef = inject(DestroyRef);

  /** Plano pago sendo assinado/renovado. */
  readonly plan = input.required<PlanId>();
  /** WhatsApp/e-mail da equipe (ajuda discreta no rodapé da folha). */
  readonly contactUrl = input<string | null>(null);
  readonly closed = output<void>();

  @ViewChild('closeButton') private closeButton?: ElementRef<HTMLButtonElement>;

  protected readonly phase = signal<CheckoutPhase>('creating');
  protected readonly charge = signal<PlanPaymentCreated | null>(null);
  protected readonly errorMessage = signal('');
  protected readonly copied = signal(false);
  private readonly secondsLeft = signal(0);
  private readonly planExpiresAtUtc = signal<string | null>(null);

  private destroyed = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;

  protected readonly name = computed(() => planName(this.plan()));

  /** "Plus × 2 locais" — só Plus/Pro cobram por local. */
  protected readonly placesNote = computed<string | null>(() => {
    const payment = this.charge();
    if (!payment || this.plan() === 'multi' || payment.placesCount <= 1) return null;
    return `${this.name()} × ${payment.placesCount} locais`;
  });

  protected readonly countdownLabel = computed(() => {
    const total = Math.max(0, this.secondsLeft());
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  });

  protected readonly planExpiresLabel = computed<string | null>(() => {
    const iso = this.planExpiresAtUtc() ?? this.accountSync.planExpiresAtUtc();
    if (!iso) return null;
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? null
      : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  });

  protected readonly terminalMessage = computed(() => {
    switch (this.phase()) {
      case 'expired':
        return 'Este Pix expirou e não pode mais ser pago. Gere um novo para continuar — o valor é o mesmo.';
      case 'rejected':
        return 'O pagamento foi recusado e nenhum valor foi cobrado. Gere um novo Pix para tentar de novo.';
      case 'cancelled':
        return 'Esta cobrança foi cancelada. Gere um novo Pix para continuar.';
      case 'refunded':
        return 'Este pagamento foi estornado. Se quiser assinar de novo, gere um novo Pix.';
      default:
        return '';
    }
  });

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.stopTimers();
    });
    this.create();
  }

  ngAfterViewInit(): void {
    this.closeButton?.nativeElement.focus();
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    this.close();
  }

  protected money(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  protected create(): void {
    this.stopTimers();
    this.phase.set('creating');
    this.copied.set(false);
    this.payments.create(this.plan()).subscribe({
      next: (payment) => {
        this.charge.set(payment);
        this.applyStatus(payment.status, payment.expiresAtUtc, null);
      },
      error: (err: unknown) => {
        this.phase.set('error');
        this.errorMessage.set(
          apiErrorMessage(
            err,
            'Não foi possível gerar o Pix agora. Tente de novo ou fale com a equipe.',
          ),
        );
      },
    });
  }

  protected async copyCode(code: string, input: HTMLInputElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Sem clipboard (permissão/navegador antigo): seleciona para
      // a pessoa copiar na mão, sem fingir que copiou.
      input.focus();
      input.select();
      return;
    }
    this.copied.set(true);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(false), 2500);
  }

  protected close(): void {
    this.stopTimers();
    this.closed.emit();
  }

  private applyStatus(
    status: PlanPaymentStatus,
    expiresAtUtc: string,
    planExpiresAtUtc: string | null | undefined,
  ): void {
    if (planExpiresAtUtc) this.planExpiresAtUtc.set(planExpiresAtUtc);
    this.phase.set(status);
    if (status === 'pending') {
      this.startTimers(expiresAtUtc);
      return;
    }
    this.stopTimers();
    if (status === 'paid') {
      // Perfil fresco: plano/validade novos valem na tela inteira
      // (card "Seu plano atual", cadeados, /conta) sem F5.
      void this.accountSync.loadProfile().catch(() => undefined);
    }
  }

  private startTimers(expiresAtUtc: string): void {
    this.stopTimers();
    if (this.destroyed) return;
    const tick = (): boolean => {
      const left = Math.ceil((new Date(expiresAtUtc).getTime() - Date.now()) / 1000);
      this.secondsLeft.set(Math.max(0, left));
      if (left > 0) return true;
      // Zerou: uma última conferência decide — pagou no limite,
      // o status vem paid; senão a folha mostra expirado.
      this.stopTimers();
      this.pollOnce(true);
      return false;
    };
    if (!tick()) return;
    this.countdownTimer = setInterval(tick, 1000);
    this.pollTimer = setInterval(() => this.pollOnce(false), POLL_MS);
  }

  private pollOnce(final: boolean): void {
    const payment = this.charge();
    if (!payment || this.polling) return;
    this.polling = true;
    this.payments.status(payment.id).subscribe({
      next: (status) => {
        this.polling = false;
        if (status.status === 'pending' && final) {
          this.applyStatus('expired', status.expiresAtUtc, status.planExpiresAtUtc);
          return;
        }
        if (status.status !== 'pending') {
          this.applyStatus(status.status, status.expiresAtUtc, status.planExpiresAtUtc);
        }
      },
      error: () => {
        // Falha passageira de rede não derruba a folha: o próximo
        // polling tenta de novo; na conferência final, expirado.
        this.polling = false;
        if (final) this.applyStatus('expired', payment.expiresAtUtc, null);
      },
    });
  }

  private stopTimers(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.pollTimer = null;
    this.countdownTimer = null;
    this.copiedTimer = null;
  }
}
