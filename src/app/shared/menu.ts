import { Component, computed, effect, input, signal } from '@angular/core';
import { resolvePhotoUrl } from './parking-photo';

/**
 * Helpers e miniatura do cardápio (quiosque/bar), compartilhados entre
 * o editor do dono e a seção pública do detalhe.
 */

/** Preço do item em pt-BR; 0 (ou negativo, defensivo) = "Consultar". */
export function formatMenuPrice(price: number): string {
  if (!price || price <= 0) return 'Consultar';
  return price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Valor para o campo de preço do editor: "12,90" (sem R$); 0 = vazio,
 * porque vazio também significa "Consultar" ao salvar.
 */
export function formatMenuPriceInput(price: number): string {
  if (!price || price <= 0) return '';
  return price.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Lê o preço digitado em pt-BR: aceita vírgula ("12,90"), ponto
 * ("12.90"), milhar ("1.234,56"), "R$" na frente e vazio/0 como
 * "Consultar" (retorna 0). Retorna null se não for um preço válido
 * (texto, negativo ou mais de 2 casas decimais).
 */
export function parseMenuPriceInput(raw: string): number | null {
  let text = raw.trim().replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  if (text === '') return 0;
  if (text.startsWith('-') || text.startsWith('+')) return null;

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');
  if (hasComma && hasDot) {
    // 1.234,56 → ponto é milhar, vírgula é decimal.
    text = text.replace(/\./g, '').replace(',', '.');
  } else if (hasComma) {
    text = text.replace(',', '.');
  }
  if (text.startsWith('.')) text = `0${text}`;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;

  const value = Number(text);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

/** Normaliza para busca: minúsculas e sem acento ("acai" acha "Açaí"). */
export function normalizeMenuSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Miniatura do item do cardápio: foto quando há; sem foto (ou se a
 * imagem falhar), placeholder no tema — gradiente azul-petróleo/
 * champanhe com talheres. O tamanho quem manda é a classe do pai.
 */
@Component({
  selector: 'app-menu-item-thumb',
  template: `
    @if (src() && !failed()) {
      <img class="thumb-img" [src]="src()" [alt]="'Foto de ' + name()" loading="lazy" (error)="failed.set(true)" />
    } @else {
      <span class="thumb-placeholder" role="img" [attr.aria-label]="'Sem foto de ' + name()">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 3v7" /><path d="M4.5 3v4a2.5 2.5 0 0 0 5 0V3" /><path d="M7 10v11" />
          <path d="M17 3c-1.7 1.6-2.5 4-2.5 6.5 0 2 .8 3.5 2.5 3.5V21" /><path d="M17 3v18" />
        </svg>
      </span>
    }
  `,
  styles: `
    :host { display: block; overflow: hidden; background: var(--surface-2); }
    .thumb-img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .thumb-placeholder {
      display: grid; place-items: center; width: 100%; height: 100%;
      color: var(--accent);
      background:
        radial-gradient(120% 140% at 85% 0%, rgb(198 165 107 / 0.35), transparent 55%),
        linear-gradient(135deg, var(--primary) 0%, var(--primary-dark) 100%);
    }
  `,
})
export class MenuItemThumb {
  readonly photoUrl = input<string | null>(null);
  readonly name = input('');
  /** URL já pronta (preview local do arquivo escolhido no editor). */
  readonly previewUrl = input<string | null>(null);

  protected readonly failed = signal(false);
  protected readonly src = computed(() => this.previewUrl() ?? resolvePhotoUrl(this.photoUrl()));

  constructor() {
    // Foto trocou: tenta carregar de novo, mesmo se a anterior falhou.
    effect(() => {
      this.src();
      this.failed.set(false);
    });
  }
}
