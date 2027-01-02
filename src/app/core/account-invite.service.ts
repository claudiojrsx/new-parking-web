import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';

/** Momento de valor que disparou o convite suave de conta. */
export type AccountInviteReason = 'favorite' | 'coupon' | 'reservation' | 'more';

const DISMISSED_KEY = 'mare.accountInvite.dismissedAt';
/** Depois de dispensar, silêncio por 14 dias: convite, não perseguição. */
const DISMISS_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Convite suave para criar conta (aprovado pelo Claudio em 02/01/2027):
 * a descoberta continua livre para todo mundo; o convite aparece só nos
 * momentos de valor — favoritar, pegar cupom, reservar e ver mais
 * locais —, é dispensável e não volta a incomodar: no máximo uma vez
 * por sessão e, se a pessoa dispensar, só de novo depois de 14 dias.
 * Intenção explícita (tocar em Entrar na reserva) força a exibição.
 */
@Injectable({ providedIn: 'root' })
export class AccountInviteService {
  private readonly auth = inject(AuthService);
  private shownThisSession = false;

  /** Motivo do convite visível agora; null = nenhum convite na tela. */
  readonly reason = signal<AccountInviteReason | null>(null);

  maybe(reason: AccountInviteReason, options?: { force?: boolean }): void {
    if (this.auth.isAuthenticated() || this.reason() !== null) return;
    if (!options?.force) {
      if (this.shownThisSession) return;
      if (this.dismissedRecently()) return;
    }
    this.shownThisSession = true;
    this.reason.set(reason);
  }

  /** Dispensou ("Agora não" ou X): fecha e respeita o silêncio de 14 dias. */
  dismiss(): void {
    try {
      localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    } catch {
      // Sem storage (modo privado): o limite da sessão já segura.
    }
    this.reason.set(null);
  }

  /** Fechou porque entrou/criou conta ou foi para o cadastro: sem castigo. */
  close(): void {
    this.reason.set(null);
  }

  private dismissedRecently(): boolean {
    try {
      const raw = localStorage.getItem(DISMISSED_KEY);
      if (!raw) return false;
      const at = Number(raw);
      return Number.isFinite(at) && Date.now() - at < DISMISS_COOLDOWN_MS;
    } catch {
      return false;
    }
  }
}
