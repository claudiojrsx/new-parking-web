import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MenuService } from '../../core/menu.service';
import { MetricsService } from '../../core/metrics.service';
import { MenuCategoryResponse, MenuItemResponse, MenuResponse } from '../../shared/models';
import { MenuItemThumb, formatMenuPrice, normalizeMenuSearch } from '../../shared/menu';
import { PlaceType, menuPhrases } from '../../shared/place-type';
import { serviceDurationLabel } from '../../shared/studio-booking';

type MenuState = 'hidden' | 'loading' | 'ready' | 'error';

/**
 * Seção "Cardápio" do detalhe público (quiosque/bar/pizzaria/café/sorveteria;
 * "Serviços" no estúdio de beleza): destaques da casa
 * primeiro, chips de categorias com rolagem suave, busca dentro do
 * cardápio (nome/descrição, sem acento/caixa) e itens com miniatura,
 * preço em pt-BR (0 = "Consultar") e selos Destaque/Esgotado.
 *
 * Sem cardápio, a seção não polui o detalhe: se o DTO já diz
 * hasMenu=false nem busca; 404 ou cardápio vazio também somem.
 * Erro de rede vira um aviso discreto com "tentar de novo" — nunca
 * quebra o resto da página. Quando a seção entra na tela, registra
 * o evento menuView uma vez (deduplicado por sessão no MetricsService).
 */
@Component({
  selector: 'app-menu-section',
  imports: [FormsModule, MenuItemThumb],
  templateUrl: './menu-section.html',
  styleUrl: './menu-section.css',
})
export class MenuSection implements OnInit, OnDestroy {
  private readonly menuService = inject(MenuService);
  private readonly metrics = inject(MetricsService);
  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;

  readonly lotId = input.required<string>();
  /** Do DTO do detalhe; false = sem cardápio (nem busca), undefined = busca e decide. */
  readonly hasMenu = input<boolean | undefined>(undefined);
  /** Tipo do local: decide o rótulo da seção (Cardápio × Serviços). */
  readonly placeType = input<PlaceType>('bar');
  /** Rótulos da seção já com artigo/preposição ("nos serviços"...). */
  readonly phrases = computed(() => menuPhrases(this.placeType()));

  private readonly sectionEl = viewChild<ElementRef<HTMLElement>>('menuSection');
  private observer: IntersectionObserver | null = null;
  private menuViewRecorded = false;

  readonly state = signal<MenuState>('hidden');
  readonly menu = signal<MenuResponse | null>(null);
  readonly query = signal('');
  readonly activeChip = signal<string | null>(null);

  /** Categorias com itens (categoria vazia não aparece no público). */
  private readonly categoriesWithItems = computed<MenuCategoryResponse[]>(() =>
    (this.menu()?.categories ?? [])
      .map((category) => ({
        ...category,
        items: [...category.items].sort((a, b) => a.sortOrder - b.sortOrder),
      }))
      .filter((category) => category.items.length > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder),
  );

  readonly totalItems = computed(() =>
    this.categoriesWithItems().reduce((sum, category) => sum + category.items.length, 0),
  );

  /** Destaques da casa, na ordem do cardápio. */
  readonly featuredItems = computed<MenuItemResponse[]>(() =>
    this.categoriesWithItems().flatMap((category) =>
      category.items.filter((item) => item.isFeatured),
    ),
  );

  readonly searching = computed(() => normalizeMenuSearch(this.query()).length > 0);

  /** Categorias visíveis: com busca, só itens que casam nome/descrição. */
  readonly visibleCategories = computed<MenuCategoryResponse[]>(() => {
    const term = normalizeMenuSearch(this.query());
    const categories = this.categoriesWithItems();
    if (!term) return categories;
    return categories
      .map((category) => ({
        ...category,
        items: category.items.filter(
          (item) =>
            normalizeMenuSearch(item.name).includes(term) ||
            normalizeMenuSearch(item.description ?? '').includes(term),
        ),
      }))
      .filter((category) => category.items.length > 0);
  });

  readonly visibleCount = computed(() =>
    this.visibleCategories().reduce((sum, category) => sum + category.items.length, 0),
  );

  constructor() {
    // menuView: observa a seção quando ela renderiza com itens e
    // registra uma única vez ao entrar na tela. À prova de falha:
    // qualquer problema aqui é engolido, métrica nunca quebra a página.
    effect(() => {
      const element = this.sectionEl()?.nativeElement;
      if (this.state() !== 'ready' || !element || this.menuViewRecorded || this.observer) return;
      try {
        if (typeof IntersectionObserver === 'undefined') {
          this.recordMenuView();
          return;
        }
        this.observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) this.recordMenuView();
          },
          { threshold: 0.08, rootMargin: '0px 0px -8% 0px' },
        );
        this.observer.observe(element);
      } catch {
        this.observer = null;
      }
    });
  }

  ngOnInit(): void {
    if (this.hasMenu() === false) {
      this.state.set('hidden');
      return;
    }
    this.load();
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  retry(): void {
    this.load();
  }

  clearQuery(): void {
    this.query.set('');
  }

  /** Chip de categoria: rola suavemente até a categoria (âncora interna). */
  scrollTo(targetId: string): void {
    this.activeChip.set(targetId);
    try {
      const target = this.host.nativeElement.querySelector<HTMLElement>(`#${CSS.escape(targetId)}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch {
      // Sem rolagem suave disponível: o clique simplesmente não rola.
    }
  }

  categoryAnchor(categoryId: string): string {
    return `menu-cat-${categoryId}`;
  }

  priceLabel(item: MenuItemResponse): string {
    return formatMenuPrice(item.price);
  }

  /** "45 min" (só estúdio); null nos outros tipos/API antiga sem campo. */
  durationLabel(item: MenuItemResponse): string | null {
    if (this.placeType() !== 'beautyStudio') return null;
    return serviceDurationLabel(item.durationMinutes);
  }

  private recordMenuView(): void {
    if (this.menuViewRecorded) return;
    this.menuViewRecorded = true;
    this.observer?.disconnect();
    this.observer = null;
    try {
      this.metrics.recordMenuView(this.lotId());
    } catch {
      // Métrica nunca quebra a experiência.
    }
  }

  private load(): void {
    this.state.set('loading');
    this.menuService.getPublicMenu(this.lotId()).subscribe({
      next: (menu) => {
        this.menu.set(menu);
        const hasItems = menu.categories.some((category) => category.items.length > 0);
        this.state.set(hasItems ? 'ready' : 'hidden');
      },
      error: (err: unknown) => {
        // 404 = sem cardápio acessível: some sem poluir o detalhe.
        // Outro erro só aparece se o DTO prometia cardápio (hasMenu),
        // e mesmo assim discreto, com tentar de novo.
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.state.set('hidden');
          return;
        }
        this.state.set(this.hasMenu() ? 'error' : 'hidden');
      },
    });
  }
}
