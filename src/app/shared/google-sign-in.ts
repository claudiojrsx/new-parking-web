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
        @if (divider()) {
          <p class="google-divider" aria-hidden="true"><span>ou</span></p>
        }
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
    /* No tema filled_black, o botão personalizado ("Continuar como…")
       desenha o logo G num bloco branco à direita — feio no escuro.
       Com o tema outline o botão inteiro é branco nos dois temas da
       Maré: o segmento do logo se funde ao fundo, sem bloco nem borda
       branca sobrando. O botão personalizado do Google é uma pílula
       (raio = metade da altura), então o host acompanha esse raio e
       não tem borda própria — com raio menor ou borda dupla, os cantos
       do host cortavam a curva oficial e sobrava um "cortinho".
       color-scheme light evita o navegador pintar o iframe de branco
       opaco por cima do tema escuro. A borda cinza-fria é do tema
       outline oficial e mora dentro do iframe (não dá para recolorir
       sem mexer no botão do Google); o anel interno abaixo cobre só
       esse perímetro com a cor de borda da Maré — areia no claro,
       azul-petróleo no escuro — e a sombra do tema assenta o botão
       no fundo, sem recortar logo nem texto. */
    .google-button-host {
      position: relative;
      display: flex; justify-content: center; align-items: center;
      width: min(400px, 100%); height: 40px; margin-inline: auto;
      overflow: hidden; border-radius: 999px;
      background: #ffffff;
      box-shadow: var(--shadow);
      transition: box-shadow 0.16s ease;
      color-scheme: light;
    }
    .google-button-host:hover { box-shadow: var(--shadow-hover); }
    .google-button-host::after {
      content: ''; position: absolute; inset: 0; z-index: 1;
      border-radius: inherit; pointer-events: none;
      box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--border) 78%, #ffffff);
    }
    .google-button-host ::ng-deep iframe {
      display: block; flex: none; border: 0; background: transparent;
      color-scheme: light;
    }
    /* Só no escuro: o fundo branco do host aparecia como pontinhas
       nos cantos fora da curva oficial. Transparente deixa o card
       aparecer ali; o anel sem mistura de branco fecha o perímetro
       na cor da Maré. O claro segue exatamente como aprovado. */
    :host-context(:root[data-theme="dark"]) .google-button-host {
      background: transparent;
    }
    :host-context(:root[data-theme="dark"]) .google-button-host::after {
      box-shadow: inset 0 0 0 2px var(--border-strong);
    }
    :host-context(:root[data-theme="dark"]) .google-button-host ::ng-deep iframe {
      border-radius: 999px;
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
  /** Divisor "ou" acima do botão; o convite de conta dispensa. */
  readonly divider = input(true);
  readonly credential = output<string>();
  readonly visible = signal(false);
  @ViewChild('buttonHost') private buttonHost?: ElementRef<HTMLElement>;

  constructor() {
    // Re-renderiza quando a Maré troca de tema, para o botão oficial
    // acompanhar sem ficar com a pintura do tema anterior.
    effect(() => {
      this.theme.resolved();
      if (!this.ready()) return;
      requestAnimationFrame(() => this.renderButton());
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

  private renderButton(): void {
    const host = this.buttonHost?.nativeElement;
    if (!host || !window.google) return;
    // Re-renderiza se o host mudar de largura (rotação/resize): o GIS
    // desenha em pixels fixos e, sem isso, o iframe fica mais largo
    // que o host e o overflow corta o logo à direita.
    if (!this.resizeObserver && typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => {
        if (Math.abs(host.clientWidth - this.lastWidth) >= 2) {
          requestAnimationFrame(() => this.renderButton());
        }
      });
      this.resizeObserver.observe(host);
    }
    this.lastWidth = host.clientWidth;
    host.replaceChildren();
    window.google.accounts.id.renderButton(host, {
      type: 'standard',
      // Outline nos dois temas: no filled_black o botão personalizado
      // põe o logo G num bloco branco à direita; no outline o fundo é
      // branco inteiro e o logo se funde, sem área branca destacada.
      theme: 'outline',
      size: 'large',
      text: this.text(),
      // Retangular (não pílula): na pílula personalizada o logo G fica
      // na borda e corta; no retangular ele vem com respiro interno.
      shape: 'rectangular',
      logo_alignment: 'left',
      locale: 'pt-BR',
      // Largura exata do host, sem recorte lateral: nada corta o logo.
      width: Math.min(400, Math.max(240, Math.floor(host.clientWidth || 320))),
    });
  }
}
