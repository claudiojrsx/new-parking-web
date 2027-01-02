import {
  AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, effect, inject, input, output, signal,
} from '@angular/core';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
          }): void;
          renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
        };
      };
    };
  }
}

let scriptPromise: Promise<void> | null = null;
function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { scriptPromise = null; reject(new Error('google-script')); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/**
 * Botão oficial "Continuar com Google" (Google Identity Services).
 * Só aparece se a API responder enabled em GET /auth/google/config
 * (Client ID configurado no servidor); sem isso, some sem erro e o
 * login por e-mail/senha segue igual. Emite o ID token; quem chama
 * troca pelo JWT da Maré em POST /auth/google.
 */
@Component({
  selector: 'app-google-sign-in',
  template: `
    @if (visible()) {
      <div class="google-sign-in">
        <p class="google-divider" aria-hidden="true"><span>ou</span></p>
        <div #buttonHost class="google-button-host"></div>
      </div>
    }
  `,
  styles: [`
    .google-sign-in { margin-top: 1.1rem; }
    .google-divider {
      display: flex; align-items: center; gap: 0.8rem;
      margin: 0 0 1rem; color: var(--muted); font-size: 0.85rem; font-weight: 600;
    }
    .google-divider::before, .google-divider::after {
      content: ''; flex: 1; height: 1px; background: var(--border);
    }
    /* O iframe oficial desenha o botão inset num fundo branco: sobra uma
       borda branca ao redor (e, na pílula personalizada, o logo G corta
       à direita). O host é 6px mais estreito e 40px de altura, com
       overflow hidden e fundo da cor do botão, recortando esse perímetro
       branco sem cortar logo/texto (que têm respiro interno). */
    .google-button-host {
      display: flex; justify-content: center; align-items: center;
      width: min(394px, 100%); height: 40px; margin-inline: auto;
      overflow: hidden; border-radius: 14px;
      background: #ffffff; border: 1px solid #dadce0;
    }
    :host-context(html[data-theme='dark']) .google-button-host {
      background: #131314; border-color: rgba(255, 255, 255, 0.16);
    }
    .google-button-host ::ng-deep iframe {
      display: block; flex: none; border: 0; background: transparent;
    }
  `],
})
export class GoogleSignIn implements AfterViewInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly theme = inject(ThemeService);
  private readonly ready = signal(false);
  private resizeObserver: ResizeObserver | null = null;
  private lastWidth = 0;
  readonly text = input<'continue_with' | 'signup_with' | 'signin_with'>('continue_with');
  readonly credential = output<string>();
  readonly visible = signal(false);
  @ViewChild('buttonHost') private buttonHost?: ElementRef<HTMLElement>;

  constructor() {
    // O iframe oficial tem fundo próprio: no escuro, o tema "outline"
    // desenha uma caixa branca ao redor da pílula. Re-renderiza com o
    // tema oficial correspondente sempre que a Maré troca de tema.
    effect(() => {
      const resolved = this.theme.resolved();
      if (!this.ready()) return;
      requestAnimationFrame(() => this.renderButton(resolved));
    });
  }

  ngAfterViewInit(): void {
    this.auth.googleConfig().subscribe({
      next: async (config) => {
        if (!config.enabled || !config.clientId) return;
        try {
          await loadGoogleScript();
        } catch {
          return; // sem script do Google: só e-mail/senha, sem erro na tela
        }
        if (!window.google) return;
        window.google.accounts.id.initialize({
          client_id: config.clientId,
          auto_select: false,
          cancel_on_tap_outside: true,
          callback: (response) => {
            if (response.credential) this.credential.emit(response.credential);
          },
        });
        this.visible.set(true);
        // Espera o host renderizar antes de o GIS desenhar o botão.
        requestAnimationFrame(() => this.ready.set(true));
      },
      error: () => undefined,
    });
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
  }

  private renderButton(resolved: 'light' | 'dark'): void {
    const host = this.buttonHost?.nativeElement;
    if (!host || !window.google) return;
    // Re-renderiza se o host mudar de largura (rotação/resize): o GIS
    // desenha em pixels fixos e, sem isso, o iframe fica mais largo
    // que o host e o overflow corta o logo à direita.
    if (!this.resizeObserver && typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => {
        if (Math.abs(host.clientWidth - this.lastWidth) >= 2) {
          requestAnimationFrame(() => this.renderButton(this.theme.resolved()));
        }
      });
      this.resizeObserver.observe(host);
    }
    this.lastWidth = host.clientWidth;
    host.replaceChildren();
    window.google.accounts.id.renderButton(host, {
      type: 'standard',
      theme: resolved === 'dark' ? 'filled_black' : 'outline',
      size: 'large',
      text: this.text(),
      // Retangular (não pílula): na pílula personalizada o logo G fica
      // na borda e corta; no retangular ele vem com respiro interno.
      shape: 'rectangular',
      logo_alignment: 'left',
      locale: 'pt-BR',
      // +6px: o host recorta 3px de cada lado, onde fica o fundo
      // branco do iframe ao redor do botão.
      width: Math.min(400, Math.max(240, Math.floor((host.clientWidth || 320) + 6))),
    });
  }
}
