import { Component, inject } from '@angular/core';
import { ThemePreference, ThemeService } from '../core/theme.service';

/**
 * Interruptor de tema em três opções (Automático / Claro / Escuro),
 * usado no menu da conta, no menu mobile e no rodapé. A escolha fica
 * salva no aparelho; automático segue o tema do sistema.
 */
@Component({
  selector: 'app-theme-toggle',
  template: `
    <div class="theme-toggle" role="group" aria-label="Tema da Maré">
      <span class="theme-toggle-label" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 14.5A8.5 8.5 0 1 1 9.5 3.6a7 7 0 1 0 10.9 10.9Z" /></svg>
        Tema
      </span>
      <span class="theme-toggle-options">
        @for (option of options; track option.value) {
          <button
            type="button"
            class="theme-toggle-option"
            [class.is-active]="theme.preference() === option.value"
            [attr.aria-pressed]="theme.preference() === option.value"
            (click)="theme.setPreference(option.value)">
            {{ option.label }}
          </button>
        }
      </span>
    </div>
  `,
  styles: `
    .theme-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.8rem;
      flex-wrap: wrap;
    }
    .theme-toggle-label {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      font-weight: 600;
      color: var(--text-2);
    }
    .theme-toggle-options {
      display: inline-flex;
      max-width: 100%;
      gap: 2px;
      padding: 2px;
      border: 1px solid var(--border-strong);
      border-radius: 999px;
      background: var(--surface-2);
    }
    .theme-toggle-option {
      border: 0;
      background: transparent;
      color: var(--muted);
      font: inherit;
      font-size: 0.84rem;
      font-weight: 600;
      min-height: 36px;
      padding: 0.45rem 0.75rem;
      border-radius: 999px;
      cursor: pointer;
      touch-action: manipulation;
      transition: background-color var(--dur-fast) ease, color var(--dur-fast) ease;
    }
    .theme-toggle-option:hover {
      background: var(--chip-hover-bg);
      color: var(--heading);
    }
    .theme-toggle-option.is-active {
      background: var(--primary);
      color: #fff;
    }
    .theme-toggle-option.is-active:hover {
      background: var(--primary-hover);
      color: #fff;
    }
    /* dentro dos menus azul-marinho (conta e mobile), que são escuros
       nos dois temas: rótulo e opções em tons claros, sem pílula branca */
    :host-context(.account-menu-theme) .theme-toggle-label,
    :host-context(.topbar-menu-theme) .theme-toggle-label {
      color: #d9e2e9;
    }
    :host-context(.account-menu-theme) .theme-toggle-options,
    :host-context(.topbar-menu-theme) .theme-toggle-options {
      background: rgb(255 255 255 / 0.08);
      border-color: rgb(255 255 255 / 0.22);
    }
    :host-context(.account-menu-theme) .theme-toggle-option,
    :host-context(.topbar-menu-theme) .theme-toggle-option {
      color: #c7d5df;
    }
    :host-context(.account-menu-theme) .theme-toggle-option:hover,
    :host-context(.topbar-menu-theme) .theme-toggle-option:hover {
      background: rgb(255 255 255 / 0.14);
      color: #fff;
    }
    :host-context(.account-menu-theme) .theme-toggle-option.is-active,
    :host-context(.topbar-menu-theme) .theme-toggle-option.is-active {
      background: #2e6488;
      color: #fff;
    }
  `,
})
export class ThemeToggle {
  readonly theme = inject(ThemeService);
  readonly options: { value: ThemePreference; label: string }[] = [
    { value: 'auto', label: 'Automático' },
    { value: 'light', label: 'Claro' },
    { value: 'dark', label: 'Escuro' },
  ];
}
