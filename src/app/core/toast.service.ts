import { Injectable, signal } from '@angular/core';

/**
 * Toast global da Maré (feedback flutuante embaixo da tela).
 *
 * Antes cada tela tinha seu próprio `feedback` + `<p class="toast">`:
 * algumas esqueciam o timer e a notificaçãozinha nunca sumia sozinha
 * (admin, Meus locais, avaliações...). Agora o ciclo de vida mora aqui,
 * num lugar só: sucesso some em ~4s, erro fica um pouco mais, dá para
 * fechar na mão, passar o mouse pausa a contagem e vários toasts
 * empilham sem sobrepor (ver shared/toast-host.ts).
 */
export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  /** Saindo: animação de saída rodando antes de remover do DOM. */
  leaving: boolean;
}

const SUCCESS_MS = 4000;
const INFO_MS = 4500;
const ERROR_MS = 6500;
/** Duração da animação de saída (toast-out no styles.css). */
const LEAVE_MS = 260;
/** Teto da pilha: o mais antigo sai para o novo entrar. */
const MAX_TOASTS = 3;

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<ToastItem[]>([]);

  private nextId = 1;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();
  private remaining = new Map<number, number>();
  private startedAt = new Map<number, number>();

  success(message: string): void {
    this.show('success', message, SUCCESS_MS);
  }

  error(message: string): void {
    this.show('error', message, ERROR_MS);
  }

  info(message: string): void {
    this.show('info', message, INFO_MS);
  }

  /** Fecha na mão (botão ×): sai com a mesma animação do auto-dismiss. */
  dismiss(id: number): void {
    this.beginLeave(id);
  }

  /** Mouse sobre o toast: pausa a contagem para dar tempo de ler. */
  pause(id: number): void {
    const timer = this.timers.get(id);
    if (!timer) return;
    clearTimeout(timer);
    this.timers.delete(id);
    const started = this.startedAt.get(id) ?? Date.now();
    const left = (this.remaining.get(id) ?? 0) - (Date.now() - started);
    this.remaining.set(id, Math.max(left, 600));
  }

  /** Mouse saiu: retoma de onde pausou. */
  resume(id: number): void {
    if (this.timers.has(id)) return;
    if (!this.toasts().some((toast) => toast.id === id && !toast.leaving)) return;
    this.arm(id, this.remaining.get(id) ?? SUCCESS_MS);
  }

  private show(kind: ToastKind, message: string, durationMs: number): void {
    const text = message.trim();
    if (!text) return;
    // Mesma mensagem repetida (ex.: aprovar vários seguidos): renova o
    // tempo do toast existente em vez de empilhar cópias iguais.
    const existing = this.toasts().find(
      (toast) => !toast.leaving && toast.kind === kind && toast.message === text,
    );
    if (existing) {
      this.remaining.set(existing.id, durationMs);
      if (this.timers.has(existing.id)) this.arm(existing.id, durationMs);
      return;
    }

    const id = this.nextId++;
    this.toasts.update((list) => {
      const next = [...list, { id, kind, message: text, leaving: false }];
      // Passou do teto: os mais antigos (fora os que já estão saindo) saem já.
      const active = next.filter((toast) => !toast.leaving);
      if (active.length > MAX_TOASTS) {
        const overflow = active.slice(0, active.length - MAX_TOASTS);
        for (const old of overflow) this.clearTimer(old.id);
        const overflowIds = new Set(overflow.map((toast) => toast.id));
        return next.filter((toast) => !overflowIds.has(toast.id));
      }
      return next;
    });
    this.remaining.set(id, durationMs);
    this.arm(id, durationMs);
  }

  private arm(id: number, durationMs: number): void {
    this.clearTimer(id);
    this.startedAt.set(id, Date.now());
    this.timers.set(
      id,
      setTimeout(() => this.beginLeave(id), durationMs),
    );
  }

  private beginLeave(id: number): void {
    this.clearTimer(id);
    this.remaining.delete(id);
    this.startedAt.delete(id);
    let found = false;
    this.toasts.update((list) =>
      list.map((toast) => {
        if (toast.id !== id) return toast;
        found = true;
        return { ...toast, leaving: true };
      }),
    );
    if (!found) return;
    setTimeout(() => {
      this.toasts.update((list) => list.filter((toast) => toast.id !== id));
    }, LEAVE_MS);
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
  }
}
