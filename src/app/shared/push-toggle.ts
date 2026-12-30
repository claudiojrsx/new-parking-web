import { Component, OnInit, computed, inject, input } from '@angular/core';
import { PushService } from '../core/push.service';

/**
 * Interruptor "Avisos neste aparelho" (push no celular), usado em
 * /avisos (cartão) e em /conta, na seção Avisos (linha simples) —
 * mesmo serviço (core/push.service.ts), sem lógica duplicada.
 *
 * A permissão do navegador só é pedida no toque de ligar. Cada
 * estado tem texto honesto: navegador sem suporte, permissão
 * bloqueada (e como reativar), servidor sem push configurado,
 * iPhone/iPad precisando do PWA instalado, ligado/desligado.
 */
@Component({
  selector: 'app-push-toggle',
  template: `
    <section
      class="push-toggle"
      [class.is-card]="variant() === 'card'"
      aria-labelledby="push-titulo">
      <div class="push-row">
        <span class="push-icon" aria-hidden="true">
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.1"
            stroke-linecap="round"
            stroke-linejoin="round">
            <path d="M6 8.5a6 6 0 0 1 12 0c0 5 1.5 6.5 1.5 6.5h-15S6 13.5 6 8.5" />
            <path d="M10.3 19a2 2 0 0 0 3.4 0" />
          </svg>
        </span>
        <span class="push-text">
          <strong id="push-titulo">Avisos neste aparelho</strong>
          <span class="muted small">{{ hint() }}</span>
        </span>
        <input
          type="checkbox"
          class="switch"
          role="switch"
          aria-label="Avisos neste aparelho"
          [checked]="push.isOn()"
          [disabled]="switchDisabled()"
          (change)="onToggle($event)" />
      </div>

      @if (push.busy()) {
        <p class="muted small push-note" role="status">
          <span class="spinner" aria-hidden="true"></span>
          {{ push.isOn() ? 'Desligando…' : 'Ligando…' }}
        </p>
      } @else if (push.feedback()) {
        <p class="alert alert-success push-note" role="status">{{ push.feedback() }}</p>
      }
      @if (push.error()) {
        <p class="alert alert-error push-note" role="alert">{{ push.error() }}</p>
      }
      @if (push.status() === 'error') {
        <button type="button" class="btn btn-ghost btn-small push-retry" (click)="retry()">
          Tentar de novo
        </button>
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }

    /* Em /avisos vira cartão próprio; em /conta é linha da seção. */
    .push-toggle.is-card {
      padding: 0.95rem 1.05rem;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--surface);
      box-shadow: var(--shadow);
    }

    .push-row {
      display: flex;
      align-items: center;
      gap: 0.85rem;
      min-height: 56px;
    }

    .push-icon {
      width: 40px;
      height: 40px;
      flex: none;
      display: grid;
      place-items: center;
      border-radius: 12px;
      border: 1px solid var(--accent-border);
      background: var(--accent-soft);
      color: var(--accent-ink);
    }

    .push-text {
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      flex: 1;
      min-width: 0;
    }

    .push-text strong {
      color: var(--heading);
    }

    .push-note {
      margin: 0.7rem 0 0;
    }

    .push-retry {
      margin-top: 0.55rem;
    }

    .btn-small {
      min-height: 34px;
      padding: 0.32rem 0.8rem;
      font-size: 0.86rem;
    }

    /* Mesmo interruptor das preferências de avisos em /conta. */
    .switch {
      appearance: none;
      -webkit-appearance: none;
      width: 48px;
      height: 28px;
      flex: none;
      margin: 0;
      border: 1px solid var(--border-strong);
      border-radius: 999px;
      background: var(--surface-2);
      position: relative;
      cursor: pointer;
      transition:
        background 0.18s ease,
        border-color 0.18s ease;
    }

    .switch::after {
      content: '';
      position: absolute;
      top: 2px;
      left: 2px;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      box-shadow: 0 1px 3px rgb(19 40 58 / 0.18);
      transition: transform 0.18s ease;
    }

    .switch:checked {
      background: var(--primary);
      border-color: var(--primary-ink);
    }

    .switch:checked::after {
      transform: translateX(20px);
      border-color: transparent;
    }

    .switch:focus-visible {
      outline: 2px solid var(--primary);
      outline-offset: 2px;
    }

    .switch:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
  `,
})
export class PushToggle implements OnInit {
  readonly variant = input<'card' | 'plain'>('plain');
  protected readonly push = inject(PushService);

  /**
   * Interruptor travado quando não dá para ligar (sem suporte, sem
   * permissão, servidor sem push, conferindo). Já ligado, sempre dá
   * para desligar — mesmo se o servidor desativar o push depois.
   */
  readonly switchDisabled = computed(() => {
    if (this.push.busy()) return true;
    if (this.push.isOn()) return false;
    return this.push.status() !== 'off';
  });

  readonly hint = computed<string>(() => {
    const status = this.push.status();
    if (this.push.isOn() && this.push.serverDisabled()) {
      return 'Ligado neste aparelho, mas o servidor da Maré está sem push no momento: nenhum aviso novo chega até ele ser ativado. Os avisos continuam no sino e na central.';
    }
    switch (status) {
      case 'loading':
        return 'Conferindo este aparelho…';
      case 'on':
        return 'Ligado neste aparelho: os avisos chegam aqui mesmo com a Maré fechada, nas categorias que você escolheu.';
      case 'off':
        return this.push.permission() === 'granted'
          ? 'Permissão já concedida neste navegador. Ligue para este aparelho começar a receber os avisos, mesmo com a Maré fechada.'
          : 'Receba cupons, reservas e outros avisos neste aparelho, mesmo com a Maré fechada. Ao ligar, o navegador pede a sua permissão.';
      case 'denied':
        return 'A permissão de notificações está bloqueada neste navegador. Para reativar: toque no cadeado (ou no ícone ao lado do endereço) → Permissões/Configurações do site → Notificações → Permitir, e volte aqui. No aplicativo instalado, confira também em Configurações do aparelho → Aplicativos → Maré → Notificações.';
      case 'server-disabled':
        return 'Os avisos push ainda não estão ativados no servidor da Maré. Por enquanto, os avisos continuam no sino e na central de avisos.';
      case 'ios-install':
        return 'No iPhone/iPad, aviso push só funciona com a Maré instalada: no Safari, toque em Compartilhar → Adicionar à Tela de Início, abra pelo ícone e ligue aqui (iOS 16.4 ou mais novo).';
      case 'insecure':
        return 'Avisos push exigem conexão segura (HTTPS). Abra a Maré pelo endereço oficial ou pelo aplicativo instalado e tente de novo.';
      case 'dev':
        return 'No ambiente de desenvolvimento (npm start) o push fica desligado. Teste no site publicado ou com npm run start:pwa.';
      case 'unsupported':
        return 'Este navegador não oferece avisos push para a Maré. Tente no Chrome do Android ou com a Maré instalada na tela de início.';
      case 'error':
        return 'Não foi possível conferir os avisos deste aparelho agora.';
    }
  });

  ngOnInit(): void {
    void this.push.refresh();
  }

  onToggle(event: Event): void {
    const input = event.target as HTMLInputElement;
    const wanted = input.checked;
    // Sem otimismo: o interruptor só muda de verdade quando o
    // servidor confirma (ligar) ou remove (desligar).
    input.checked = this.push.isOn();
    void this.push.setEnabled(wanted);
  }

  retry(): void {
    void this.push.refresh();
  }
}
