import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccountInviteReason, AccountInviteService } from '../core/account-invite.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { GoogleSignIn } from './google-sign-in';

const COPY: Record<AccountInviteReason, { title: string; text: string }> = {
  favorite: {
    title: 'Guardado nos favoritos ❤️',
    text: 'Com uma conta grátis, seus favoritos ficam salvos em qualquer aparelho — e você ainda ganha cupons e pontos.',
  },
  coupon: {
    title: 'Cupom na mão 🎟️',
    text: 'Com uma conta grátis, seus cupons e pontos ficam guardados e você não perde nenhum vencimento.',
  },
  reservation: {
    title: 'Falta pouquinho pra reservar',
    text: 'Crie sua conta grátis (ou entre com o Google) e confirme sua reserva em segundos.',
  },
  more: {
    title: 'Curtindo a Maré? 🌊',
    text: 'Com uma conta grátis você favorita lugares, pega cupons, junta pontos e reserva — tudo salvo pra você.',
  },
};

/**
 * Folha inferior do convite suave de conta: aparece nos momentos de
 * valor (ver AccountInviteService), sem travar a descoberta e sem
 * fundo bloqueando a tela. Google em destaque; e-mail como caminho
 * alternativo; "Agora não" dispensa com silêncio de 14 dias.
 * Cores só por variáveis do tema: claro areia e escuro iguais.
 */
@Component({
  selector: 'app-account-invite',
  imports: [GoogleSignIn, RouterLink],
  template: `
    @if (invite.reason(); as reason) {
      <section class="account-invite" role="dialog" aria-label="Criar conta grátis na Maré">
        <button
          type="button"
          class="account-invite-close"
          aria-label="Agora não"
          (click)="invite.dismiss()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <h2>{{ copy().title }}</h2>
        <p>{{ copy().text }}</p>
        <app-google-sign-in [divider]="false" (credential)="googleCredential($event)" />
        <div class="account-invite-actions">
          <a
            class="btn btn-primary"
            routerLink="/register"
            [queryParams]="{ returnUrl: returnUrl() }"
            (click)="invite.close()">
            Criar conta grátis
          </a>
          <a
            class="btn btn-ghost"
            routerLink="/login"
            [queryParams]="{ returnUrl: returnUrl() }"
            (click)="invite.close()">
            Já tenho conta
          </a>
        </div>
        <button type="button" class="account-invite-later" (click)="invite.dismiss()">
          Agora não, quero só olhar
        </button>
      </section>
    }
  `,
  styles: [`
    .account-invite {
      position: fixed;
      left: 50%;
      bottom: max(0.9rem, env(safe-area-inset-bottom));
      transform: translateX(-50%);
      z-index: 90;
      width: min(440px, calc(100vw - 1.6rem));
      padding: 1.15rem 1.2rem 1rem;
      border-radius: 20px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text, inherit);
      box-shadow: 0 18px 48px rgb(10 28 42 / 0.28);
      animation: account-invite-in 0.32s var(--ease-out, ease-out);
    }
    @keyframes account-invite-in {
      from { opacity: 0; transform: translate(-50%, 16px); }
      to { opacity: 1; transform: translate(-50%, 0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .account-invite { animation: none; }
    }
    .account-invite h2 {
      margin: 0 2rem 0.35rem 0;
      font-size: 1.12rem;
      line-height: 1.25;
    }
    .account-invite p {
      margin: 0 0 0.4rem;
      color: var(--muted);
      font-size: 0.92rem;
      line-height: 1.45;
    }
    .account-invite-close {
      position: absolute;
      top: 0.55rem;
      right: 0.55rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      padding: 0;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }
    .account-invite-close svg {
      width: 17px;
      height: 17px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.2;
      stroke-linecap: round;
    }
    .account-invite-actions {
      display: flex;
      gap: 0.6rem;
      margin-top: 0.85rem;
    }
    .account-invite-actions .btn {
      flex: 1;
      justify-content: center;
      text-align: center;
    }
    .account-invite-later {
      display: block;
      margin: 0.7rem auto 0;
      padding: 0.3rem 0.6rem;
      border: 0;
      background: transparent;
      color: var(--muted);
      font: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
    }
  `],
})
export class AccountInvite {
  protected readonly invite = inject(AccountInviteService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly entering = signal(false);

  protected readonly copy = computed(() => COPY[this.invite.reason() ?? 'more']);
  protected readonly returnUrl = computed(() => this.router.url.split('?')[0]);

  constructor() {
    // Entrou por qualquer caminho: o convite some na hora.
    effect(() => {
      if (this.auth.isAuthenticated()) this.invite.close();
    });
  }

  protected googleCredential(idToken: string): void {
    if (this.entering()) return;
    this.entering.set(true);
    this.auth.googleLogin({ idToken }).subscribe({
      next: () => {
        this.entering.set(false);
        this.invite.close();
        this.toast.success('Prontinho! Sua conta Maré está ativa 🌊');
      },
      error: () => {
        this.entering.set(false);
        this.toast.error('Não foi possível entrar com o Google agora. Tente de novo.');
      },
    });
  }
}
