import { NgTemplateOutlet } from '@angular/common';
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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { MenuOrdersService } from '../../core/menu-orders.service';
import { MenuService } from '../../core/menu.service';
import { MetricsService } from '../../core/metrics.service';
import { ToastService } from '../../core/toast.service';
import {
  MenuCategoryResponse,
  MenuItemOption,
  MenuItemOptionGroup,
  MenuItemResponse,
  MenuResponse,
} from '../../shared/models';
import { MenuItemThumb, formatMenuPrice, normalizeMenuSearch } from '../../shared/menu';
import { MenuOrderPaymentChip, PixPaymentPanel } from '../../shared/menu-payment';
import {
  MenuOrder,
  MenuOrderPaymentChoice,
  MenuOrderStatusChip,
  MenuOrderValidation,
  MenuOrderingInfo,
  PixMode,
  formatBrl,
  isMenuOrderingType,
  isPixOrder,
  validUntilLabel,
} from '../../shared/menu-orders';
import { PlaceType, menuPhrases } from '../../shared/place-type';
import { serviceDurationLabel } from '../../shared/studio-booking';

type MenuState = 'hidden' | 'loading' | 'ready' | 'error';

/** Adicional escolhido numa linha do carrinho (snapshot p/ exibir). */
export interface CartLineOption {
  optionId: string;
  groupName: string;
  optionName: string;
  priceDelta: number;
}

/**
 * Linha do carrinho da comanda (snapshot do item + quantidade/obs.).
 * Mesmo item com adicionais diferentes = linhas separadas; `price`
 * é o unitário já com os adicionais somados.
 */
export interface CartLine {
  lineId: string;
  itemId: string;
  name: string;
  price: number;
  quantity: number;
  note: string;
  options: CartLineOption[];
}

const MAX_QUANTITY = 99;

/**
 * Seção "Cardápio" do detalhe público (quiosque/bar/pizzaria/café/sorveteria/padaria/churrascaria;
 * "Serviços" no estúdio de beleza, "Produtos" na perfumaria): destaques
 * primeiro, chips de categorias com rolagem suave, busca dentro do
 * cardápio (nome/descrição, sem acento/caixa) e itens com miniatura,
 * preço em pt-BR (0 = "Consultar") e selos Destaque/Esgotado.
 *
 * Comanda digital (tipos de comida com pedidos ligados no local):
 * o cardápio ganha carrinho — adicionar, quantidade e observação por
 * item, barra/resumo com total. Pedir exige login + validação de
 * presença: código do local (digitado) e/ou QR da mesa (chegar por
 * /local/{id}?mesa={token} valida sozinho e mostra a mesa vinculada).
 * Sem validação, a navegação continua livre e a tela explica onde
 * pegar o código. Item com preço 0 ("Consultar") não entra no
 * carrinho e esgotado (isSoldOut/estoque zerado) não adiciona.
 *
 * Pacote Goomer: item com grupos de adicionais abre a montagem
 * (modal) com validação de obrigatório/mínimo/máximo e preço
 * recalculando; cada montagem vira linha própria do carrinho.
 * Pagamento conforme o pixMode do local: 'off' fecha no local,
 * 'optional' deixa o cliente escolher Pix ou fechar no local e
 * 'required' só Pix. Pedido Pix mostra QR/copia-e-cola e "Já
 * paguei" (confirmação manual pelo local, dito na tela).
 * O carrinho fica guardado no aparelho por local, para sobreviver ao
 * login e a um F5 no meio do pedido.
 *
 * Sem cardápio, a seção não polui o detalhe: se o DTO já diz
 * hasMenu=false nem busca; 404 ou cardápio vazio também somem.
 * Erro de rede vira um aviso discreto com "tentar de novo" — nunca
 * quebra o resto da página. Quando a seção entra na tela, registra
 * o evento menuView uma vez (deduplicado por sessão no MetricsService).
 */
@Component({
  selector: 'app-menu-section',
  imports: [
    FormsModule,
    MenuItemThumb,
    NgTemplateOutlet,
    RouterLink,
    MenuOrderStatusChip,
    MenuOrderPaymentChip,
    PixPaymentPanel,
  ],
  templateUrl: './menu-section.html',
  styleUrl: './menu-section.css',
})
export class MenuSection implements OnInit, OnDestroy {
  private readonly menuService = inject(MenuService);
  private readonly menuOrders = inject(MenuOrdersService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly metrics = inject(MetricsService);
  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;

  readonly lotId = input.required<string>();
  /** Do DTO do detalhe; false = sem cardápio (nem busca), undefined = busca e decide. */
  readonly hasMenu = input<boolean | undefined>(undefined);
  /** Tipo do local: decide o rótulo da seção (Cardápio × Serviços × Produtos). */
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

  // ----- comanda digital -----

  /** Configuração pública de pedidos do local; null = desligado/sem resposta. */
  readonly ordering = signal<MenuOrderingInfo | null>(null);
  /** Token da mesa vindo do QR (?mesa=), quando a pessoa chegou por ele. */
  readonly mesaToken = signal<string | null>(null);
  /** Validação de presença aceita pelo servidor. */
  readonly validation = signal<MenuOrderValidation | null>(null);
  readonly validating = signal(false);
  readonly validationError = signal<string | null>(null);
  readonly codeInput = signal('');
  readonly cart = signal<CartLine[]>([]);
  readonly cartOpen = signal(false);
  readonly orderNote = signal('');
  readonly submitting = signal(false);
  readonly submitError = signal<string | null>(null);
  /** Pedido recém-enviado (painel de sucesso com status e atalho). */
  readonly placedOrder = signal<MenuOrder | null>(null);
  readonly claimingPlaced = signal(false);
  /** Como o cliente vai pagar (conforme o pixMode do local). */
  readonly paymentChoice = signal<MenuOrderPaymentChoice>('payAtPlace');

  // ----- montagem do item com adicionais -----
  readonly builderItem = signal<MenuItemResponse | null>(null);
  /** Opções marcadas na montagem, por grupo. */
  readonly builderSelection = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  readonly builderQuantity = signal(1);
  readonly builderNote = signal('');

  readonly isLoggedIn = this.auth.isAuthenticated;
  /** Dá para montar pedido agora (ligado e sem pausa anunciada). */
  readonly orderingOn = computed(() => this.ordering()?.enabled === true);
  readonly canOrderNow = computed(
    () => this.orderingOn() && !this.ordering()?.unavailableReason,
  );
  readonly acceptsCode = computed(() => {
    const mode = this.ordering()?.validationMode;
    return mode === 'code' || mode === 'both';
  });
  readonly acceptsTableQr = computed(() => {
    const mode = this.ordering()?.validationMode;
    return mode === 'tableQr' || mode === 'both';
  });
  /** Validação vigente (o servidor confere de novo no envio). */
  readonly isValidated = computed(() => {
    const validation = this.validation();
    return !!validation && new Date(validation.validUntilUtc).getTime() > Date.now();
  });
  readonly cartCount = computed(() =>
    this.cart().reduce((sum, line) => sum + line.quantity, 0),
  );
  readonly cartTotal = computed(() =>
    this.cart().reduce((sum, line) => sum + line.price * line.quantity, 0),
  );
  /** Modo Pix do local; API antiga sem o campo = desligado. */
  readonly pixMode = computed<PixMode>(() => this.ordering()?.pixMode ?? 'off');
  /** Texto honesto de pagamento conforme o modo do local. */
  readonly paymentHint = computed(() => {
    switch (this.pixMode()) {
      case 'required':
        return 'Neste local o pedido pelo cardápio paga por Pix ao pedir — o local confirma o recebimento.';
      case 'optional':
        return 'Você escolhe: pagar por Pix ao pedir ou fechar a conta no local.';
      default:
        return 'Sem pagamento pelo aplicativo: a conta fecha no local.';
    }
  });
  /** Para voltar a esta página (com ?mesa=) depois de entrar. */
  readonly loginReturnUrl = computed(() => this.router.url);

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
    this.mesaToken.set(this.route.snapshot.queryParamMap.get('mesa')?.trim() || null);
    this.restoreCart();
    if (isMenuOrderingType(this.placeType())) this.loadOrdering();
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

  // ----- carrinho -----

  /** Esgotado para o visitante: isSoldOut, estoque zerado ou indisponível. */
  isSoldOut(item: MenuItemResponse): boolean {
    return item.isSoldOut === true || item.stockQuantity === 0 || !item.isAvailable;
  }

  /** Item tem grupos de adicionais para montar? */
  hasOptionGroups(item: MenuItemResponse): boolean {
    return (item.optionGroups?.length ?? 0) > 0;
  }

  /** Item entra no carrinho? Preço 0 = consultar no local; esgotado não. */
  canAdd(item: MenuItemResponse): boolean {
    return this.canOrderNow() && !this.isSoldOut(item) && item.price > 0;
  }

  /** Quantidade do item simples (sem adicionais) — o stepper do card. */
  quantityOf(itemId: string): number {
    return this.cart()
      .filter((line) => line.itemId === itemId && line.options.length === 0)
      .reduce((sum, line) => sum + line.quantity, 0);
  }

  /** Quantidade total do item no pedido (todas as montagens). */
  totalQuantityOf(itemId: string): number {
    return this.cart()
      .filter((line) => line.itemId === itemId)
      .reduce((sum, line) => sum + line.quantity, 0);
  }

  addToCart(item: MenuItemResponse): void {
    if (!this.canAdd(item)) return;
    if (this.hasOptionGroups(item)) {
      this.openBuilder(item);
      return;
    }
    this.placedOrder.set(null);
    this.mergeLine({
      itemId: item.id,
      name: item.name,
      price: item.price,
      quantity: 1,
      note: '',
      options: [],
    });
    this.persistCart();
  }

  /** Junta na linha igual (mesmo item, mesmos adicionais, mesma obs.) ou cria linha nova. */
  private mergeLine(line: Omit<CartLine, 'lineId'>): void {
    const key = cartLineKey(line);
    this.cart.update((lines) => {
      const existing = lines.find((candidate) => cartLineKey(candidate) === key);
      if (existing) {
        return lines.map((candidate) =>
          candidate.lineId === existing.lineId
            ? {
                ...candidate,
                quantity: Math.min(MAX_QUANTITY, candidate.quantity + line.quantity),
              }
            : candidate,
        );
      }
      return [...lines, { ...line, lineId: newLineId() }];
    });
  }

  setQuantity(lineId: string, quantity: number): void {
    const clamped = Math.max(0, Math.min(MAX_QUANTITY, Math.floor(quantity) || 0));
    this.cart.update((lines) =>
      clamped === 0
        ? lines.filter((line) => line.lineId !== lineId)
        : lines.map((line) =>
            line.lineId === lineId ? { ...line, quantity: clamped } : line,
          ),
    );
    this.persistCart();
  }

  /** Stepper do card do item simples: mexe na linha sem adicionais. */
  setPlainQuantity(item: MenuItemResponse, quantity: number): void {
    const line = this.cart().find(
      (candidate) => candidate.itemId === item.id && candidate.options.length === 0,
    );
    if (line) this.setQuantity(line.lineId, quantity);
    else if (quantity > 0) this.addToCart(item);
  }

  setLineNote(lineId: string, note: string): void {
    this.cart.update((lines) =>
      lines.map((line) => (line.lineId === lineId ? { ...line, note } : line)),
    );
    this.persistCart();
  }

  /** "+ Bacon · R$ 5,00" / "+ Grande · sem custo extra". */
  cartOptionLabel(option: CartLineOption): string {
    const delta = option.priceDelta > 0 ? ` · + ${formatBrl(option.priceDelta)}` : '';
    return `${option.groupName}: ${option.optionName}${delta}`;
  }

  toggleCart(): void {
    this.cartOpen.update((open) => !open);
    if (this.cartOpen()) {
      requestAnimationFrame(() => {
        try {
          this.host.nativeElement
            .querySelector<HTMLElement>('#menu-cart-panel')
            ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch {
          // Sem rolagem suave: o painel já está aberto na tela.
        }
      });
    }
  }

  // ----- montagem do item com adicionais -----

  openBuilder(item: MenuItemResponse): void {
    if (!this.canAdd(item)) return;
    this.builderItem.set(item);
    this.builderSelection.set(new Map());
    this.builderQuantity.set(1);
    this.builderNote.set('');
  }

  closeBuilder(): void {
    this.builderItem.set(null);
    this.builderSelection.set(new Map());
  }

  /** Mínimo efetivo do grupo (obrigatório pede pelo menos 1). */
  groupMin(group: MenuItemOptionGroup): number {
    return group.required ? Math.max(1, group.minSelections) : Math.max(0, group.minSelections);
  }

  /** Máximo efetivo do grupo (sem teto válido = todas as opções). */
  groupMax(group: MenuItemOptionGroup): number {
    return group.maxSelections > 0 ? group.maxSelections : group.options.length;
  }

  /** "Obrigatório · escolha de 1 a 2" / "Opcional · até 3". */
  groupRuleLabel(group: MenuItemOptionGroup): string {
    const min = this.groupMin(group);
    const max = this.groupMax(group);
    const range =
      min > 0 && max > min
        ? `escolha de ${min} a ${max}`
        : max === 1
          ? 'escolha 1'
          : min > 0
            ? `escolha pelo menos ${min}`
            : `escolha até ${max}`;
    return `${group.required ? 'Obrigatório' : 'Opcional'} · ${range}`;
  }

  isOptionSelected(group: MenuItemOptionGroup, option: MenuItemOption): boolean {
    return this.builderSelection().get(group.id)?.has(option.id) ?? false;
  }

  selectedCount(group: MenuItemOptionGroup): number {
    return this.builderSelection().get(group.id)?.size ?? 0;
  }

  toggleOption(group: MenuItemOptionGroup, option: MenuItemOption): void {
    const selection = new Map(this.builderSelection());
    const chosen = new Set(selection.get(group.id) ?? []);
    if (chosen.has(option.id)) {
      chosen.delete(option.id);
    } else if (chosen.size >= this.groupMax(group)) {
      if (this.groupMax(group) === 1) {
        // Escolha única: marcar outra troca a anterior (como radio).
        chosen.clear();
        chosen.add(option.id);
      } else {
        this.toast.info(`Em “${group.name}” dá para escolher até ${this.groupMax(group)}.`);
        return;
      }
    } else {
      chosen.add(option.id);
    }
    selection.set(group.id, chosen);
    this.builderSelection.set(selection);
  }

  /** O que falta para a montagem valer (vazio = pode adicionar). */
  builderErrors(): string[] {
    const item = this.builderItem();
    if (!item) return [];
    const errors: string[] = [];
    for (const group of item.optionGroups ?? []) {
      const count = this.selectedCount(group);
      const min = this.groupMin(group);
      if (count < min) {
        errors.push(
          min === 1
            ? `Escolha 1 opção em “${group.name}”.`
            : `Escolha pelo menos ${min} opções em “${group.name}” (faltam ${min - count}).`,
        );
      }
    }
    return errors;
  }

  /** Opções marcadas na montagem, na ordem dos grupos do item. */
  builderChosenOptions(): CartLineOption[] {
    const item = this.builderItem();
    if (!item) return [];
    const chosen: CartLineOption[] = [];
    for (const group of item.optionGroups ?? []) {
      const ids = this.builderSelection().get(group.id) ?? new Set<string>();
      for (const option of group.options) {
        if (ids.has(option.id)) {
          chosen.push({
            optionId: option.id,
            groupName: group.name,
            optionName: option.name,
            priceDelta: option.priceDelta,
          });
        }
      }
    }
    return chosen;
  }

  /** Unitário da montagem: preço do item + adicionais marcados. */
  builderUnitPrice(): number {
    const item = this.builderItem();
    if (!item) return 0;
    const deltas = this.builderChosenOptions().reduce(
      (sum, option) => sum + option.priceDelta,
      0,
    );
    return Math.round((item.price + deltas) * 100) / 100;
  }

  setBuilderQuantity(quantity: number): void {
    this.builderQuantity.set(Math.max(1, Math.min(MAX_QUANTITY, Math.floor(quantity) || 1)));
  }

  /** Adiciona a montagem como linha própria do carrinho. */
  confirmBuilder(): void {
    const item = this.builderItem();
    if (!item || this.builderErrors().length > 0) return;
    this.placedOrder.set(null);
    this.mergeLine({
      itemId: item.id,
      name: item.name,
      price: this.builderUnitPrice(),
      quantity: this.builderQuantity(),
      note: this.builderNote().trim(),
      options: this.builderChosenOptions(),
    });
    this.persistCart();
    this.closeBuilder();
    this.toast.success(`“${item.name}” entrou no seu pedido.`);
  }

  optionDeltaLabel(option: MenuItemOption): string {
    return option.priceDelta > 0 ? `+ ${formatBrl(option.priceDelta)}` : 'sem custo extra';
  }

  money(value: number): string {
    return formatBrl(value);
  }

  // ----- validação de presença -----

  validationLabel(): string {
    const validation = this.validation();
    if (!validation) return '';
    const until = validUntilLabel(validation.validUntilUtc);
    return validation.tableName
      ? `${validation.tableName} vinculada · ${until}`
      : `Presença validada · ${until}`;
  }

  validateCode(): void {
    const code = this.codeInput().trim();
    if (!code || this.validating()) return;
    this.runValidation({ code });
  }

  /** Trocar de código/mesa: limpa a validação atual e pede outra. */
  resetValidation(): void {
    this.validation.set(null);
    this.validationError.set(null);
    this.codeInput.set('');
  }

  private runValidation(proof: { code?: string; tableToken?: string }): void {
    this.validating.set(true);
    this.validationError.set(null);
    this.menuOrders.validate(this.lotId(), proof).subscribe({
      next: (validation) => {
        this.validating.set(false);
        this.validation.set(validation);
        this.codeInput.set('');
        this.toast.success(
          validation.tableName
            ? `${validation.tableName} vinculada. Pode pedir!`
            : 'Presença validada. Pode pedir!',
        );
      },
      error: (err: unknown) => {
        this.validating.set(false);
        this.validationError.set(
          apiErrorMessage(
            err,
            proof.tableToken
              ? 'Não consegui validar o QR desta mesa. Confira com a equipe do local.'
              : 'Código não aceito. Confira o código no local e tente de novo.',
          ),
        );
      },
    });
  }

  // ----- enviar pedido -----

  submitOrder(): void {
    if (this.submitting() || this.cart().length === 0) return;
    this.submitting.set(true);
    this.submitError.set(null);
    const note = this.orderNote().trim();
    const paymentChoice: MenuOrderPaymentChoice =
      this.pixMode() === 'off' ? 'payAtPlace' : this.paymentChoice();
    this.menuOrders
      .createOrder(this.lotId(), {
        items: this.cart().map((line) => ({
          menuItemId: line.itemId,
          quantity: line.quantity,
          ...(line.note.trim() ? { note: line.note.trim() } : {}),
          optionIds: line.options.map((option) => option.optionId),
        })),
        ...(note ? { note } : {}),
        paymentChoice,
      })
      .subscribe({
        next: (order) => {
          this.submitting.set(false);
          this.placedOrder.set(order);
          this.cart.set([]);
          this.orderNote.set('');
          this.cartOpen.set(false);
          this.persistCart();
          this.toast.success(
            isPixOrder(order)
              ? 'Pedido enviado! Pague pelo Pix aqui embaixo e toque em “Já paguei”.'
              : 'Pedido enviado! Acompanhe em Meus pedidos.',
          );
        },
        error: (err: unknown) => {
          this.submitting.set(false);
          const message = apiErrorMessage(
            err,
            'Não foi possível enviar o pedido agora. Tente de novo.',
          );
          this.submitError.set(message);
          this.toast.error(message);
        },
      });
  }

  dismissPlacedOrder(): void {
    this.placedOrder.set(null);
  }

  /** Pedido recém-enviado é Pix e ainda espera pagamento/confirmação? */
  placedIsPix(): boolean {
    const order = this.placedOrder();
    return !!order && isPixOrder(order);
  }

  /** "Já paguei" do pedido recém-enviado (o local confirma). */
  claimPlacedPaid(): void {
    const order = this.placedOrder();
    if (!order || this.claimingPlaced()) return;
    this.claimingPlaced.set(true);
    this.menuOrders.claimPaidMine(order.id).subscribe({
      next: (updated) => {
        this.claimingPlaced.set(false);
        this.placedOrder.set({ ...order, ...updated });
        this.toast.success('Aviso enviado! Agora é aguardar o local confirmar o recebimento.');
      },
      error: (err: unknown) => {
        this.claimingPlaced.set(false);
        this.toast.error(
          apiErrorMessage(err, 'Não foi possível avisar o pagamento agora. Tente de novo.'),
        );
      },
    });
  }

  // ----- carga -----

  private loadOrdering(): void {
    this.menuOrders.getOrderingInfo(this.lotId()).subscribe({
      next: (info) => {
        this.ordering.set(info);
        // Só Pix = já nasce Pix; opcional começa fechando no local
        // (o cliente troca no carrinho se quiser pagar agora).
        this.paymentChoice.set(info.pixMode === 'required' ? 'pix' : 'payAtPlace');
        // Chegou pelo QR da mesa e já está logado: vincula sozinho.
        const token = this.mesaToken();
        if (info.enabled && token && this.isLoggedIn() && !this.validation()) {
          this.runValidation({ tableToken: token });
        }
      },
      error: () => {
        // API antiga/sem comanda: o cardápio segue como sempre foi.
        this.ordering.set(null);
      },
    });
  }

  private cartStorageKey(): string {
    return `mare.cart.${this.lotId()}`;
  }

  private restoreCart(): void {
    try {
      const raw = localStorage.getItem(this.cartStorageKey());
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<CartLine>[];
      if (!Array.isArray(parsed)) return;
      this.cart.set(
        parsed
          .filter(
            (line) =>
              line &&
              typeof line.itemId === 'string' &&
              typeof line.name === 'string' &&
              typeof line.price === 'number' &&
              line.price > 0 &&
              typeof line.quantity === 'number' &&
              line.quantity > 0,
          )
          .map((line) => ({
            lineId: typeof line.lineId === 'string' && line.lineId ? line.lineId : newLineId(),
            itemId: line.itemId as string,
            name: line.name as string,
            price: line.price as number,
            quantity: Math.min(MAX_QUANTITY, Math.floor(line.quantity as number)),
            note: typeof line.note === 'string' ? line.note : '',
            options: Array.isArray(line.options)
              ? line.options.filter(
                  (option) =>
                    option &&
                    typeof option.optionId === 'string' &&
                    typeof option.optionName === 'string',
                )
              : [],
          })),
      );
    } catch {
      // Carrinho guardado ilegível: começa vazio, sem quebrar a página.
    }
  }

  private persistCart(): void {
    try {
      if (this.cart().length === 0) {
        localStorage.removeItem(this.cartStorageKey());
      } else {
        localStorage.setItem(this.cartStorageKey(), JSON.stringify(this.cart()));
      }
    } catch {
      // Sem localStorage: o carrinho vale só nesta sessão.
    }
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

/** Identidade da linha: mesmo item + mesmos adicionais + mesma obs. junta. */
function cartLineKey(line: Omit<CartLine, 'lineId'>): string {
  const options = line.options
    .map((option) => option.optionId)
    .sort()
    .join(',');
  return `${line.itemId}|${options}|${line.note.trim()}`;
}

function newLineId(): string {
  return `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}
