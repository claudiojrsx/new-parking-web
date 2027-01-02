import { Injectable, signal } from '@angular/core';

/** Preferência de tema do aparelho: automática (segue o sistema), clara ou escura. */
export type ThemePreference = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'mare-theme';
const THEME_COLOR: Record<ResolvedTheme, string> = {
  light: '#fffaf1',
  dark: '#0b1620',
};

/**
 * Modo escuro da Maré (mesma identidade azul-petróleo + champanhe).
 * Padrão automático seguindo prefers-color-scheme; a escolha manual
 * (claro/escuro/automático) fica no localStorage do aparelho. O tema
 * resolvido vai para [data-theme] no <html> — o script inline do
 * index.html aplica antes da primeira pintura, sem piscar branco;
 * este serviço mantém tudo sincronizado depois (troca no interruptor
 * e mudança do tema do sistema no modo automático).
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly preference = signal<ThemePreference>(readPreference());
  readonly resolved = signal<ResolvedTheme>('light');

  private readonly media =
    typeof matchMedia === 'function'
      ? matchMedia('(prefers-color-scheme: dark)')
      : null;

  constructor() {
    this.apply();
    this.media?.addEventListener('change', () => {
      if (this.preference() === 'auto') this.apply();
    });
  }

  setPreference(preference: ThemePreference): void {
    this.preference.set(preference);
    try {
      if (preference === 'auto') localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // localStorage indisponível (modo privado): vale só nesta sessão.
    }
    this.apply();
  }

  /** Alternância rápida do topo: claro ↔ escuro (escolha manual). */
  toggle(): void {
    this.setPreference(this.resolved() === 'dark' ? 'light' : 'dark');
  }

  private apply(): void {
    const preference = this.preference();
    const resolved: ResolvedTheme =
      preference === 'auto'
        ? this.media?.matches
          ? 'dark'
          : 'light'
        : preference;
    this.resolved.set(resolved);
    const root = document.documentElement;
    root.dataset['theme'] = resolved;
    root.style.colorScheme = resolved;
    // Meta theme-color ÚNICA, sem media do sistema: com metas por
    // esquema, a barra do Android seguia o tema do aparelho e ficava
    // azul no claro manual. Se uma versão antiga em cache ainda trouxer
    // metas extras com media, remove e mantém só a dinâmica — a barra
    // do celular acompanha a troca na hora, sem recarregar.
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    metas.forEach((meta, index) => {
      if (index === 0) {
        meta.removeAttribute('media');
        meta.setAttribute('content', THEME_COLOR[resolved]);
      } else {
        meta.remove();
      }
    });
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute('content', resolved);
  }
}

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}
