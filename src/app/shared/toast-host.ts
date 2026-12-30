import { Component, inject } from '@angular/core';
import { ToastService } from '../core/toast.service';

/**
 * Pilha de toasts (montada uma vez no app-root). Visual no styles.css
 * global (.toast-stack/.toast): pílula azul-marinho com check champanhe,
 * a mesma identidade de antes — só que agora some sozinha, empilha sem
 * sobrepor, fecha no × e pausa com o mouse em cima.
 *
 * Acessibilidade: sucesso/info anunciam educadamente (role="status",
 * aria-live="polite"); erro interrompe (role="alert"). O botão de
 * fechar tem rótulo e alvo de toque confortável.
 */
@Component({
  selector: 'app-toast-host',
  template: `
    <div class="toast-stack">
      @for (toast of toastService.toasts(); track toast.id) {
        <div
          class="toast"
          [class.is-error]="toast.kind === 'error'"
          [class.is-info]="toast.kind === 'info'"
          [class.is-leaving]="toast.leaving"
          [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
          [attr.aria-live]="toast.kind === 'error' ? 'assertive' : 'polite'"
          (mouseenter)="toastService.pause(toast.id)"
          (mouseleave)="toastService.resume(toast.id)"
          (focusin)="toastService.pause(toast.id)"
          (focusout)="toastService.resume(toast.id)"
        >
          @if (toast.kind === 'error') {
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16.5v.01" />
            </svg>
          } @else if (toast.kind === 'info') {
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5M12 7.5v.01" />
            </svg>
          } @else {
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          }
          <span class="toast-message">{{ toast.message }}</span>
          <button
            type="button"
            class="toast-close"
            aria-label="Fechar aviso"
            (click)="toastService.dismiss(toast.id)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      }
    </div>
  `,
})
export class ToastHost {
  readonly toastService = inject(ToastService);
}
