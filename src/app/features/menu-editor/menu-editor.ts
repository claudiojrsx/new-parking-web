import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error';
import { MenuService } from '../../core/menu.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import { ToastService } from '../../core/toast.service';
import {
  MenuCategoryResponse,
  MenuItemOption,
  MenuItemOptionGroup,
  MenuItemResponse,
  MenuResponse,
  ParkingLotResponse,
} from '../../shared/models';
import {
  MenuItemThumb,
  formatMenuPrice,
  formatMenuPriceInput,
  parseMenuPriceInput,
} from '../../shared/menu';
import { formatBrl } from '../../shared/menu-orders';
import { PlaceTypeBadge, menuPhrases, placeTypeMeta } from '../../shared/place-type';
import { serviceDurationLabel } from '../../shared/studio-booking';

type EditorState = 'loading' | 'ready' | 'parking' | 'not-found' | 'error';

const PHOTO_ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Editor de cardápio do dono (/meus-locais/:id/cardapio; "Serviços"
 * no estúdio de beleza, "Produtos" na perfumaria), para todo tipo menos estacionamento: categorias (adicionar, renomear inline, remover com
 * confirmação, reordenar com setas) e itens (formulário com preço
 * pt-BR, foto com preview/trocar/remover, destaque, disponível e
 * categoria destino; remover com confirmação; reordenar com setas;
 * toggle esgotado/destaque em um toque na lista). No estúdio de
 * beleza cada serviço tem também a duração em minutos (5–480,
 * padrão 30), que é o tempo que ele ocupa na agenda.
 *
 * Pacote Goomer: cada item de comida pode ter estoque (vazio =
 * ilimitado; zerou, aparece esgotado para o visitante) e grupos de
 * adicionais. Na perfumaria o estoque é o campo em destaque do
 * produto (quantidade; vazio = sem controle, 0 = esgotado) e não há
 * adicionais nem comanda — o catálogo é vitrine, sem venda online.
 * adicionais/opções (nome, obrigatório, mínimo/máximo de escolhas e
 * opções com preço adicional), gerenciados dentro do formulário do
 * item já salvo — item novo salva primeiro, depois monta os grupos.
 * Depois de cada mexida em grupo/opção o cardápio é relido inteiro,
 * então a tela sempre mostra o que o servidor guardou.
 *
 * Erro da API nunca perde o que foi digitado: o formulário fica aberto
 * com os valores. Se o item salva mas a foto falha, o formulário passa
 * a editar o item já criado (sem duplicar) e mantém o arquivo pendente.
 */
@Component({
  selector: 'app-menu-editor',
  imports: [FormsModule, RouterLink, MenuItemThumb, PlaceTypeBadge],
  templateUrl: './menu-editor.html',
  styleUrl: './menu-editor.css',
})
export class MenuEditor implements OnInit, OnDestroy {
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly toast = inject(ToastService);
  private readonly menuService = inject(MenuService);
  private readonly route = inject(ActivatedRoute);

  private readonly formEl = viewChild<ElementRef<HTMLElement>>('itemForm');

  readonly state = signal<EditorState>('loading');
  readonly lot = signal<ParkingLotResponse | null>(null);
  readonly menu = signal<MenuResponse | null>(null);
  readonly error = signal<string | null>(null);
  /** Chaves de operações em andamento (cat:{id}, item:{id}, order...). */
  readonly busy = signal<ReadonlySet<string>>(new Set());

  readonly typeLabel = computed(() => placeTypeMeta(this.lot()?.type).label);
  /** Estúdio de beleza: serviços têm duração (agenda); outros tipos, não. */
  readonly isStudio = computed(() => this.lot()?.type === 'beautyStudio');
  /** Perfumaria: catálogo de produtos com quantidade em destaque, sem adicionais. */
  readonly isPerfumery = computed(() => this.lot()?.type === 'perfumery');
  /** Rótulos da tela: Cardápio × Serviços × Produtos, com artigo certo. */
  readonly phrases = computed(() => menuPhrases(this.lot()?.type));
  /** Título do estado vazio, com concordância ("Seus serviços..."). */
  readonly emptyTitle = computed(() => {
    switch (this.lot()?.type) {
      case 'beautyStudio':
        return 'Seus serviços ainda estão vazios';
      case 'perfumery':
        return 'Seus produtos ainda estão vazios';
      default:
        return 'Seu cardápio ainda está vazio';
    }
  });
  /** Exemplos do formulário conforme o tipo de local. */
  readonly itemNamePlaceholder = computed(() => {
    switch (this.lot()?.type) {
      case 'pizzeria':
        return 'Ex.: Pizza de calabresa (grande)';
      case 'cafe':
        return 'Ex.: Cappuccino com canela';
      case 'iceCreamShop':
        return 'Ex.: Casquinha de pistache';
      case 'bakery':
        return 'Ex.: Pão de fermentação natural';
      case 'steakhouse':
        return 'Ex.: Rodízio completo (por pessoa)';
      case 'beautyStudio':
        return 'Ex.: Corte feminino';
      case 'perfumery':
        return 'Ex.: Perfume importado 100 ml';
      default:
        return 'Ex.: Porção de fritas com queijo';
    }
  });
  readonly itemDescriptionPlaceholder = computed(() => {
    switch (this.lot()?.type) {
      case 'beautyStudio':
        return 'Ex.: Inclui lavagem e escova, cerca de 1h';
      case 'perfumery':
        return 'Ex.: Fragrância amadeirada, frasco de 100 ml';
      default:
        return 'Ex.: Serve 2 pessoas, acompanha molho da casa';
    }
  });
  readonly categories = computed<MenuCategoryResponse[]>(() =>
    [...(this.menu()?.categories ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((category) => ({
        ...category,
        items: [...category.items].sort((a, b) => a.sortOrder - b.sortOrder),
      })),
  );
  readonly totalItems = computed(() =>
    this.categories().reduce((sum, category) => sum + category.items.length, 0),
  );
  readonly featuredCount = computed(() =>
    this.categories().reduce(
      (sum, category) => sum + category.items.filter((item) => item.isFeatured).length,
      0,
    ),
  );
  readonly soldOutCount = computed(() =>
    this.categories().reduce(
      (sum, category) => sum + category.items.filter((item) => this.isSoldOut(item)).length,
      0,
    ),
  );

  // Nova categoria
  readonly newCategoryName = signal('');
  readonly newCategoryError = signal<string | null>(null);
  /** Ideias de categoria conforme o tipo de local. */
  readonly categorySuggestions = computed<string[]>(() => {
    switch (this.lot()?.type) {
      case 'pizzeria':
        return ['Pizzas salgadas', 'Pizzas doces', 'Bordas e adicionais', 'Bebidas', 'Sobremesas'];
      case 'cafe':
        return ['Cafés', 'Bebidas geladas', 'Salgados', 'Doces', 'Combos'];
      case 'iceCreamShop':
        return ['Sabores', 'Casquinhas e potes', 'Açaí', 'Milk-shakes', 'Adicionais'];
      case 'bakery':
        return ['Pães', 'Café da manhã', 'Salgados', 'Doces e bolos', 'Encomendas'];
      case 'steakhouse':
        return ['Rodízio', 'Cortes e grelhados', 'Buffet e acompanhamentos', 'Bebidas', 'Sobremesas'];
      case 'beautyStudio':
        return ['Cabelo', 'Unhas', 'Sobrancelha e cílios', 'Depilação', 'Estética'];
      case 'perfumery':
        return ['Perfumes', 'Skincare', 'Maquiagem', 'Cabelo', 'Kits para presente'];
      default:
        return ['Entradas', 'Pratos principais', 'Porções', 'Bebidas', 'Sobremesas'];
    }
  });

  // Renomear categoria inline
  readonly editingCategoryId = signal<string | null>(null);
  readonly editingCategoryName = signal('');
  readonly editingCategoryError = signal<string | null>(null);

  // Confirmações de remoção
  readonly confirmDeleteCategoryId = signal<string | null>(null);
  readonly confirmDeleteItemId = signal<string | null>(null);

  // Formulário de item (adicionar/editar)
  readonly formOpen = signal(false);
  readonly editingItemId = signal<string | null>(null);
  readonly formCategoryId = signal('');
  readonly formName = signal('');
  readonly formDescription = signal('');
  readonly formPrice = signal('');
  /** Duração do serviço (só estúdio): input numérico entrega number/null. */
  readonly formDuration = signal<number | string | null>(30);
  /** Estoque do item (comida e perfumaria): vazio = sem controle. number/null do input. */
  readonly formStock = signal<number | string | null>(null);
  readonly formAvailable = signal(true);
  readonly formFeatured = signal(false);
  readonly formError = signal<string | null>(null);
  readonly formSaving = signal(false);
  /** Foto atual do item em edição (null = sem foto). */
  readonly formPhotoUrl = signal<string | null>(null);
  /** Arquivo novo escolhido, ainda não enviado. */
  readonly formPhotoFile = signal<File | null>(null);
  readonly formPhotoPreview = signal<string | null>(null);
  /** Remover a foto atual ao salvar. */
  readonly formPhotoRemoved = signal(false);

  // Grupos de adicionais/opções do item em edição
  /** Item salvo aberto no formulário (null = item novo, sem grupos ainda). */
  readonly editingItem = computed<MenuItemResponse | null>(() => {
    const id = this.editingItemId();
    if (!id) return null;
    for (const category of this.categories()) {
      const found = category.items.find((item) => item.id === id);
      if (found) return found;
    }
    return null;
  });
  readonly editingGroups = computed<MenuItemOptionGroup[]>(
    () => this.editingItem()?.optionGroups ?? [],
  );
  /** Formulário de grupo aberto: groupId null = grupo novo. */
  readonly groupFormOpen = signal(false);
  readonly groupFormId = signal<string | null>(null);
  readonly groupFormName = signal('');
  readonly groupFormRequired = signal(false);
  readonly groupFormMin = signal<number | string | null>(0);
  readonly groupFormMax = signal<number | string | null>(1);
  readonly groupFormError = signal<string | null>(null);
  readonly confirmDeleteGroupId = signal<string | null>(null);
  /** Formulário de opção aberto: optionId null = opção nova no grupo. */
  readonly optionFormGroupId = signal<string | null>(null);
  readonly optionFormId = signal<string | null>(null);
  readonly optionFormName = signal('');
  readonly optionFormPrice = signal('');
  readonly optionFormError = signal<string | null>(null);
  readonly confirmDeleteOptionKey = signal<string | null>(null);

  /** Preço digitado já formatado ("R$ 12,90" / "Consultar"); null = inválido. */
  readonly formPricePreview = computed(() => {
    const parsed = parseMenuPriceInput(this.formPrice());
    return parsed === null ? null : formatMenuPrice(parsed);
  });

  private lotId = '';

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.state.set('not-found');
      return;
    }
    this.lotId = id;
    this.load();
  }

  ngOnDestroy(): void {
    this.revokePhotoPreview();
  }

  retry(): void {
    this.load();
  }

  priceLabel(item: MenuItemResponse): string {
    return formatMenuPrice(item.price);
  }

  /** "45 min" do serviço (estúdio); API antiga sem o campo = padrão 30. */
  durationLabel(item: MenuItemResponse): string {
    return serviceDurationLabel(item.durationMinutes);
  }

  isBusy(key: string): boolean {
    return this.busy().has(key);
  }

  /** Esgotado para o visitante: isSoldOut, estoque zerado ou indisponível. */
  isSoldOut(item: MenuItemResponse): boolean {
    return item.isSoldOut === true || item.stockQuantity === 0 || !item.isAvailable;
  }

  /** "Estoque: 5" / "Sem estoque"; null = sem controle (não mostra nada). */
  stockLabel(item: MenuItemResponse): string | null {
    if (item.stockQuantity === null || item.stockQuantity === undefined) return null;
    if (item.stockQuantity <= 0) return 'Sem estoque';
    return this.isPerfumery()
      ? `Quantidade: ${item.stockQuantity}`
      : `Estoque: ${item.stockQuantity}`;
  }

  /** "2 grupos de adicionais"; null = item simples. */
  groupsLabel(item: MenuItemResponse): string | null {
    const count = item.optionGroups?.length ?? 0;
    if (count === 0) return null;
    return count === 1 ? '1 grupo de adicionais' : `${count} grupos de adicionais`;
  }

  /** "+ R$ 5,00" da opção; 0 = "sem custo extra". */
  optionPriceLabel(option: MenuItemOption): string {
    return option.priceDelta > 0 ? `+ ${formatBrl(option.priceDelta)}` : 'sem custo extra';
  }

  /** "Obrigatório · escolha de 1 a 2" / "Opcional · até 3". */
  groupRuleLabel(group: MenuItemOptionGroup): string {
    const min = group.required ? Math.max(1, group.minSelections) : group.minSelections;
    const max = group.maxSelections;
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

  // ----- carregamento -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.getById(this.lotId).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        if (lot.type === 'parking') {
          this.state.set('parking');
          return;
        }
        this.menuService.getMenu(this.lotId).subscribe({
          next: (menu) => {
            this.menu.set(menu);
            this.state.set('ready');
          },
          error: (err: unknown) => {
            this.state.set('error');
            this.error.set(apiErrorMessage(err, `Não foi possível carregar ${this.phrases().the} agora.`));
          },
        });
      },
      error: (err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.state.set('not-found');
          return;
        }
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar o local agora.'));
      },
    });
  }

  // ----- categorias -----

  useSuggestion(name: string): void {
    this.newCategoryName.set(name);
    this.newCategoryError.set(null);
  }

  addCategory(): void {
    const name = this.newCategoryName().trim();
    if (!name) {
      this.newCategoryError.set('Dê um nome à categoria (ex.: Bebidas).');
      return;
    }
    if (this.isBusy('new-category')) return;
    this.setBusy('new-category', true);
    this.newCategoryError.set(null);
    this.menuService.createCategory(this.lotId, name).subscribe({
      next: (category) => {
        this.menu.update((menu) =>
          menu ? { ...menu, categories: [...menu.categories, { ...category, items: category.items ?? [] }] } : menu,
        );
        this.newCategoryName.set('');
        this.setBusy('new-category', false);
        this.toast.success(`Categoria “${category.name}” criada. Agora adicione os itens.`);
      },
      error: (err: unknown) => {
        this.setBusy('new-category', false);
        // O nome digitado fica no campo para corrigir e tentar de novo.
        this.newCategoryError.set(apiErrorMessage(err, 'Não foi possível criar a categoria.'));
      },
    });
  }

  startRenameCategory(category: MenuCategoryResponse): void {
    this.editingCategoryId.set(category.id);
    this.editingCategoryName.set(category.name);
    this.editingCategoryError.set(null);
    this.confirmDeleteCategoryId.set(null);
  }

  cancelRenameCategory(): void {
    this.editingCategoryId.set(null);
    this.editingCategoryError.set(null);
  }

  saveRenameCategory(category: MenuCategoryResponse): void {
    const name = this.editingCategoryName().trim();
    if (!name) {
      this.editingCategoryError.set('O nome da categoria não pode ficar vazio.');
      return;
    }
    if (name === category.name) {
      this.cancelRenameCategory();
      return;
    }
    const key = `cat:${category.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.editingCategoryError.set(null);
    this.menuService.renameCategory(this.lotId, category.id, name).subscribe({
      next: (updated) => {
        this.patchCategory(category.id, (current) => ({ ...current, name: updated.name }));
        this.setBusy(key, false);
        this.cancelRenameCategory();
        this.toast.success(`Categoria renomeada para “${updated.name}”.`);
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.editingCategoryError.set(apiErrorMessage(err, 'Não foi possível renomear a categoria.'));
      },
    });
  }

  askDeleteCategory(id: string): void {
    this.confirmDeleteCategoryId.set(id);
    this.cancelRenameCategory();
  }

  cancelDeleteCategory(): void {
    this.confirmDeleteCategoryId.set(null);
  }

  deleteCategory(category: MenuCategoryResponse): void {
    const key = `cat:${category.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.error.set(null);
    this.menuService.deleteCategory(this.lotId, category.id).subscribe({
      next: () => {
        this.menu.update((menu) =>
          menu ? { ...menu, categories: menu.categories.filter((c) => c.id !== category.id) } : menu,
        );
        if (this.formCategoryId() === category.id) this.formCategoryId.set('');
        this.confirmDeleteCategoryId.set(null);
        this.setBusy(key, false);
        this.toast.success(`Categoria “${category.name}” removida.`);
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível remover a categoria.'));
      },
    });
  }

  moveCategory(index: number, direction: -1 | 1): void {
    const categories = this.categories();
    const target = index + direction;
    if (target < 0 || target >= categories.length || this.isBusy('order')) return;
    const reordered = [...categories];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const previous = this.menu();
    this.menu.update((menu) => (menu ? { ...menu, categories: reordered } : menu));
    this.setBusy('order', true);
    this.error.set(null);
    this.menuService
      .reorderCategories(this.lotId, reordered.map((category) => category.id))
      .subscribe({
        next: (menu) => {
          this.menu.set(menu);
          this.setBusy('order', false);
        },
        error: (err: unknown) => {
          this.menu.set(previous);
          this.setBusy('order', false);
          this.error.set(apiErrorMessage(err, 'Não foi possível reordenar as categorias.'));
        },
      });
  }

  // ----- itens: formulário -----

  openNewItem(categoryId?: string): void {
    this.editingItemId.set(null);
    this.formCategoryId.set(categoryId ?? this.categories()[0]?.id ?? '');
    this.formName.set('');
    this.formDescription.set('');
    this.formPrice.set('');
    this.formDuration.set(30);
    this.formStock.set(null);
    this.resetGroupForms();
    this.formAvailable.set(true);
    this.formFeatured.set(false);
    this.formPhotoUrl.set(null);
    this.clearPendingPhoto();
    this.formPhotoRemoved.set(false);
    this.formError.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  openEditItem(item: MenuItemResponse): void {
    this.editingItemId.set(item.id);
    this.formCategoryId.set(item.categoryId);
    this.formName.set(item.name);
    this.formDescription.set(item.description ?? '');
    this.formPrice.set(formatMenuPriceInput(item.price));
    this.formDuration.set(item.durationMinutes ?? 30);
    this.formStock.set(item.stockQuantity ?? null);
    this.resetGroupForms();
    this.formAvailable.set(item.isAvailable);
    this.formFeatured.set(item.isFeatured);
    this.formPhotoUrl.set(item.photoUrl);
    this.clearPendingPhoto();
    this.formPhotoRemoved.set(false);
    this.formError.set(null);
    this.confirmDeleteItemId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.editingItemId.set(null);
    this.formError.set(null);
    this.resetGroupForms();
    this.clearPendingPhoto();
  }

  private resetGroupForms(): void {
    this.groupFormOpen.set(false);
    this.groupFormId.set(null);
    this.groupFormError.set(null);
    this.confirmDeleteGroupId.set(null);
    this.optionFormGroupId.set(null);
    this.optionFormId.set(null);
    this.optionFormError.set(null);
    this.confirmDeleteOptionKey.set(null);
  }

  onPhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = ''; // permite escolher o mesmo arquivo de novo
    if (!file) return;
    if (!PHOTO_ACCEPTED_TYPES.includes(file.type)) {
      this.formError.set('Foto em formato não aceito: use JPEG, PNG ou WebP.');
      return;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      this.formError.set('A foto passa de 5 MB. Escolha uma menor.');
      return;
    }
    this.clearPendingPhoto();
    this.formPhotoFile.set(file);
    this.formPhotoPreview.set(URL.createObjectURL(file));
    this.formPhotoRemoved.set(false);
    this.formError.set(null);
  }

  removeFormPhoto(): void {
    if (this.formPhotoFile()) {
      this.clearPendingPhoto();
      return;
    }
    this.formPhotoRemoved.set(true);
  }

  undoRemoveFormPhoto(): void {
    this.formPhotoRemoved.set(false);
  }

  async saveItem(): Promise<void> {
    if (this.formSaving()) return;
    const name = this.formName().trim();
    const categoryId = this.formCategoryId();
    const price = parseMenuPriceInput(this.formPrice());
    if (!name) {
      this.formError.set('Dê um nome ao item (ex.: Porção de fritas).');
      return;
    }
    if (!categoryId) {
      this.formError.set('Escolha a categoria do item.');
      return;
    }
    if (price === null) {
      this.formError.set('Preço inválido. Use o formato 12,90 — ou deixe vazio para “Consultar”.');
      return;
    }
    // Duração só no estúdio. O input numérico entrega number/null:
    // converter com String(... ?? '') antes de qualquer .trim().
    let durationMinutes: number | undefined;
    if (this.isStudio()) {
      const durationText = String(this.formDuration() ?? '').trim();
      const duration = Number(durationText);
      if (!durationText || !Number.isInteger(duration) || duration < 5 || duration > 480) {
        this.formError.set('Informe a duração do serviço em minutos (de 5 a 480).');
        return;
      }
      durationMinutes = duration;
    }

    // Estoque na comida e na perfumaria. Input numérico entrega
    // number/null: vazio = sem controle (null), senão inteiro >= 0.
    let stockQuantity: number | null | undefined;
    if (!this.isStudio()) {
      const stockText = String(this.formStock() ?? '').trim();
      if (stockText === '') {
        stockQuantity = null;
      } else {
        const stock = Number(stockText);
        if (!Number.isInteger(stock) || stock < 0) {
          this.formError.set('Estoque inválido: informe um número inteiro a partir de 0 — ou deixe vazio para ilimitado.');
          return;
        }
        stockQuantity = stock;
      }
    }

    const payload = {
      name,
      description: this.formDescription().trim() || null,
      price,
      ...(durationMinutes !== undefined ? { durationMinutes } : {}),
      ...(stockQuantity !== undefined ? { stockQuantity } : {}),
      isAvailable: this.formAvailable(),
      isFeatured: this.formFeatured(),
    };
    const editingId = this.editingItemId();

    let itemSaved = false;
    this.formSaving.set(true);
    this.formError.set(null);
    this.error.set(null);
    try {
      let saved = editingId
        ? await firstValueFrom(
            this.menuService.updateItem(this.lotId, editingId, { ...payload, categoryId }),
          )
        : await firstValueFrom(this.menuService.createItem(this.lotId, categoryId, payload));
      this.upsertItem(saved);
      itemSaved = true;
      // A partir daqui o item existe: se a foto falhar, o formulário
      // vira edição dele e o arquivo pendente continua para tentar de novo.
      this.editingItemId.set(saved.id);

      const pendingFile = this.formPhotoFile();
      if (pendingFile) {
        saved = await firstValueFrom(
          this.menuService.uploadItemPhoto(this.lotId, saved.id, pendingFile),
        );
        this.upsertItem(saved);
        this.clearPendingPhoto();
        this.formPhotoUrl.set(saved.photoUrl);
      } else if (this.formPhotoRemoved() && this.formPhotoUrl()) {
        saved = await firstValueFrom(this.menuService.removeItemPhoto(this.lotId, saved.id));
        this.upsertItem(saved);
        this.formPhotoUrl.set(saved.photoUrl);
        this.formPhotoRemoved.set(false);
      }

      this.formSaving.set(false);
      if (!editingId && !this.isStudio() && !this.isPerfumery()) {
        // Item novo de comida: fica aberto já salvo para montar os
        // grupos de adicionais sem precisar procurar o item na lista.
        this.openEditItem(saved);
        this.toast.success(
          `“${saved.name}” entrou ${this.phrases().inThe}. Se quiser, monte os adicionais aqui embaixo.`,
        );
      } else {
        this.closeForm();
        this.toast.success(
          editingId ? `“${saved.name}” atualizado.` : `“${saved.name}” entrou ${this.phrases().inThe}.`,
        );
      }
    } catch (err: unknown) {
      this.formSaving.set(false);
      this.formError.set(
        itemSaved
          ? `O item foi salvo, mas a foto não subiu: ${apiErrorMessage(err, 'tente de novo.')}`
          : apiErrorMessage(err, 'Não foi possível salvar o item. Confira e tente de novo.'),
      );
    }
  }

  // ----- itens: lista (toggles, ordem, remoção) -----

  toggleAvailability(item: MenuItemResponse): void {
    const key = `item:${item.id}`;
    if (this.isBusy(key)) return;
    const next = !item.isAvailable;
    this.setBusy(key, true);
    this.error.set(null);
    this.patchItem(item.id, { isAvailable: next });
    this.menuService.setItemAvailability(this.lotId, item.id, next).subscribe({
      next: (updated) => {
        this.upsertItem(updated);
        this.setBusy(key, false);
        this.toast.success(
          next ? `“${item.name}” disponível de novo.` : `“${item.name}” marcado como esgotado.`,
        );
      },
      error: (err: unknown) => {
        this.patchItem(item.id, { isAvailable: item.isAvailable });
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível atualizar a disponibilidade.'));
      },
    });
  }

  toggleFeatured(item: MenuItemResponse): void {
    const key = `item:${item.id}`;
    if (this.isBusy(key)) return;
    const next = !item.isFeatured;
    this.setBusy(key, true);
    this.error.set(null);
    this.patchItem(item.id, { isFeatured: next });
    this.menuService.setItemFeatured(this.lotId, item.id, next).subscribe({
      next: (updated) => {
        this.upsertItem(updated);
        this.setBusy(key, false);
        this.toast.success(
          next ? `“${item.name}” virou destaque da casa.` : `“${item.name}” saiu dos destaques.`,
        );
      },
      error: (err: unknown) => {
        this.patchItem(item.id, { isFeatured: item.isFeatured });
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível atualizar o destaque.'));
      },
    });
  }

  moveItem(category: MenuCategoryResponse, index: number, direction: -1 | 1): void {
    const target = index + direction;
    if (target < 0 || target >= category.items.length || this.isBusy('order')) return;
    const reordered = [...category.items];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const previous = this.menu();
    this.patchCategory(category.id, (current) => ({ ...current, items: reordered }));
    this.setBusy('order', true);
    this.error.set(null);
    this.menuService
      .reorderItems(this.lotId, category.id, reordered.map((item) => item.id))
      .subscribe({
        next: (menu) => {
          this.menu.set(menu);
          this.setBusy('order', false);
        },
        error: (err: unknown) => {
          this.menu.set(previous);
          this.setBusy('order', false);
          this.error.set(apiErrorMessage(err, 'Não foi possível reordenar os itens.'));
        },
      });
  }

  askDeleteItem(id: string): void {
    this.confirmDeleteItemId.set(id);
  }

  cancelDeleteItem(): void {
    this.confirmDeleteItemId.set(null);
  }

  deleteItem(item: MenuItemResponse): void {
    const key = `item:${item.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.error.set(null);
    this.menuService.deleteItem(this.lotId, item.id).subscribe({
      next: () => {
        this.menu.update((menu) =>
          menu
            ? {
                ...menu,
                categories: menu.categories.map((category) => ({
                  ...category,
                  items: category.items.filter((current) => current.id !== item.id),
                })),
              }
            : menu,
        );
        if (this.editingItemId() === item.id) this.closeForm();
        this.confirmDeleteItemId.set(null);
        this.setBusy(key, false);
        this.toast.success(`“${item.name}” removido ${this.phrases().ofThe}.`);
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível remover o item.'));
      },
    });
  }

  // ----- grupos de adicionais/opções do item em edição -----

  openNewGroup(): void {
    this.groupFormId.set(null);
    this.groupFormName.set('');
    this.groupFormRequired.set(false);
    this.groupFormMin.set(0);
    this.groupFormMax.set(1);
    this.groupFormError.set(null);
    this.groupFormOpen.set(true);
    this.optionFormGroupId.set(null);
    this.confirmDeleteGroupId.set(null);
  }

  openEditGroup(group: MenuItemOptionGroup): void {
    this.groupFormId.set(group.id);
    this.groupFormName.set(group.name);
    this.groupFormRequired.set(group.required);
    this.groupFormMin.set(group.minSelections);
    this.groupFormMax.set(group.maxSelections);
    this.groupFormError.set(null);
    this.groupFormOpen.set(true);
    this.optionFormGroupId.set(null);
    this.confirmDeleteGroupId.set(null);
  }

  closeGroupForm(): void {
    this.groupFormOpen.set(false);
    this.groupFormId.set(null);
    this.groupFormError.set(null);
  }

  saveGroup(): void {
    const item = this.editingItem();
    if (!item || this.isBusy('group-form')) return;
    const name = this.groupFormName().trim();
    // Inputs numéricos entregam number/null: converter antes de validar.
    const min = Number(String(this.groupFormMin() ?? '').trim());
    const max = Number(String(this.groupFormMax() ?? '').trim());
    const required = this.groupFormRequired();
    if (!name) {
      this.groupFormError.set('Dê um nome ao grupo (ex.: Tamanho, Adicionais, Ponto da carne).');
      return;
    }
    if (!Number.isInteger(min) || min < 0 || !Number.isInteger(max) || max < 1) {
      this.groupFormError.set('Mínimo e máximo precisam ser números inteiros (máximo pelo menos 1).');
      return;
    }
    if (max < min) {
      this.groupFormError.set('O máximo de escolhas não pode ser menor que o mínimo.');
      return;
    }
    if (required && min < 1) {
      this.groupFormError.set('Grupo obrigatório pede mínimo de pelo menos 1 escolha.');
      return;
    }
    const request = { name, required, minSelections: min, maxSelections: max };
    const groupId = this.groupFormId();
    this.setBusy('group-form', true);
    this.groupFormError.set(null);
    const call = groupId
      ? this.menuService.updateOptionGroup(this.lotId, item.id, groupId, request)
      : this.menuService.createOptionGroup(this.lotId, item.id, request);
    call.subscribe({
      next: () => {
        this.setBusy('group-form', false);
        this.closeGroupForm();
        this.toast.success(
          groupId ? `Grupo “${name}” atualizado.` : `Grupo “${name}” criado. Agora adicione as opções dele.`,
        );
        this.reloadMenuKeepingForm();
      },
      error: (err: unknown) => {
        this.setBusy('group-form', false);
        this.groupFormError.set(apiErrorMessage(err, 'Não foi possível salvar o grupo.'));
      },
    });
  }

  askDeleteGroup(id: string): void {
    this.confirmDeleteGroupId.set(id);
    this.closeGroupForm();
  }

  deleteGroup(group: MenuItemOptionGroup): void {
    const item = this.editingItem();
    const key = `group:${group.id}`;
    if (!item || this.isBusy(key)) return;
    this.setBusy(key, true);
    this.menuService.deleteOptionGroup(this.lotId, item.id, group.id).subscribe({
      next: () => {
        this.setBusy(key, false);
        this.confirmDeleteGroupId.set(null);
        this.toast.success(`Grupo “${group.name}” removido.`);
        this.reloadMenuKeepingForm();
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível remover o grupo.'));
      },
    });
  }

  openNewOption(group: MenuItemOptionGroup): void {
    this.optionFormGroupId.set(group.id);
    this.optionFormId.set(null);
    this.optionFormName.set('');
    this.optionFormPrice.set('');
    this.optionFormError.set(null);
    this.confirmDeleteOptionKey.set(null);
    this.closeGroupForm();
  }

  openEditOption(group: MenuItemOptionGroup, option: MenuItemOption): void {
    this.optionFormGroupId.set(group.id);
    this.optionFormId.set(option.id);
    this.optionFormName.set(option.name);
    this.optionFormPrice.set(formatMenuPriceInput(option.priceDelta));
    this.optionFormError.set(null);
    this.confirmDeleteOptionKey.set(null);
    this.closeGroupForm();
  }

  closeOptionForm(): void {
    this.optionFormGroupId.set(null);
    this.optionFormId.set(null);
    this.optionFormError.set(null);
  }

  saveOption(group: MenuItemOptionGroup): void {
    const item = this.editingItem();
    if (!item || this.isBusy('option-form')) return;
    const name = this.optionFormName().trim();
    const priceDelta = parseMenuPriceInput(this.optionFormPrice());
    if (!name) {
      this.optionFormError.set('Dê um nome à opção (ex.: Bacon, Queijo extra, Grande).');
      return;
    }
    if (priceDelta === null) {
      this.optionFormError.set('Preço adicional inválido. Use o formato 5,00 — ou deixe vazio para sem custo extra.');
      return;
    }
    const request = { name, priceDelta };
    const optionId = this.optionFormId();
    this.setBusy('option-form', true);
    this.optionFormError.set(null);
    const call = optionId
      ? this.menuService.updateOption(this.lotId, item.id, group.id, optionId, request)
      : this.menuService.createOption(this.lotId, item.id, group.id, request);
    call.subscribe({
      next: () => {
        this.setBusy('option-form', false);
        this.closeOptionForm();
        this.toast.success(
          optionId ? `Opção “${name}” atualizada.` : `Opção “${name}” entrou no grupo “${group.name}”.`,
        );
        this.reloadMenuKeepingForm();
      },
      error: (err: unknown) => {
        this.setBusy('option-form', false);
        this.optionFormError.set(apiErrorMessage(err, 'Não foi possível salvar a opção.'));
      },
    });
  }

  optionKey(groupId: string, optionId: string): string {
    return `${groupId}:${optionId}`;
  }

  deleteOption(group: MenuItemOptionGroup, option: MenuItemOption): void {
    const item = this.editingItem();
    const key = `option:${option.id}`;
    if (!item || this.isBusy(key)) return;
    this.setBusy(key, true);
    this.menuService.deleteOption(this.lotId, item.id, group.id, option.id).subscribe({
      next: () => {
        this.setBusy(key, false);
        this.confirmDeleteOptionKey.set(null);
        this.toast.success(`Opção “${option.name}” removida.`);
        this.reloadMenuKeepingForm();
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível remover a opção.'));
      },
    });
  }

  /** Relê o cardápio sem fechar o formulário do item (grupos/opções). */
  private reloadMenuKeepingForm(): void {
    this.menuService.getMenu(this.lotId).subscribe({
      next: (menu) => this.menu.set(menu),
      error: () => {
        this.toast.error('Salvou, mas não consegui reler o cardápio. Recarregue a página para conferir.');
      },
    });
  }

  // ----- estado local -----

  /** Insere/atualiza o item na categoria dele (move se trocou de categoria). */
  private upsertItem(incoming: MenuItemResponse): void {
    // Resposta sem optionGroups/stockQuantity/isSoldOut (API antiga ou
    // toggle rápido): preserva o que a tela já tinha do item.
    let item = incoming;
    for (const category of this.menu()?.categories ?? []) {
      const existing = category.items.find((current) => current.id === incoming.id);
      if (existing) {
        item = {
          ...incoming,
          optionGroups: incoming.optionGroups ?? existing.optionGroups,
          stockQuantity:
            incoming.stockQuantity === undefined
              ? existing.stockQuantity
              : incoming.stockQuantity,
          isSoldOut: incoming.isSoldOut ?? existing.isSoldOut,
        };
        break;
      }
    }
    this.menu.update((menu) => {
      if (!menu) return menu;
      return {
        ...menu,
        categories: menu.categories.map((category) => {
          const without = category.items.filter((current) => current.id !== item.id);
          if (category.id !== item.categoryId) return { ...category, items: without };
          return {
            ...category,
            items: [...without, item].sort((a, b) => a.sortOrder - b.sortOrder),
          };
        }),
      };
    });
  }

  private patchItem(itemId: string, patch: Partial<MenuItemResponse>): void {
    this.menu.update((menu) =>
      menu
        ? {
            ...menu,
            categories: menu.categories.map((category) => ({
              ...category,
              items: category.items.map((item) =>
                item.id === itemId ? { ...item, ...patch } : item,
              ),
            })),
          }
        : menu,
    );
  }

  private patchCategory(
    categoryId: string,
    patch: (category: MenuCategoryResponse) => MenuCategoryResponse,
  ): void {
    this.menu.update((menu) =>
      menu
        ? {
            ...menu,
            categories: menu.categories.map((category) =>
              category.id === categoryId ? patch(category) : category,
            ),
          }
        : menu,
    );
  }

  private setBusy(key: string, busy: boolean): void {
    this.busy.update((keys) => {
      const next = new Set(keys);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  private scrollToForm(): void {
    // Espera o formulário entrar no DOM antes de rolar até ele.
    setTimeout(() => {
      try {
        this.formEl()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
        // Rolagem é conforto, não requisito.
      }
    }, 30);
  }

  private clearPendingPhoto(): void {
    this.revokePhotoPreview();
    this.formPhotoFile.set(null);
    this.formPhotoPreview.set(null);
  }

  private revokePhotoPreview(): void {
    const preview = this.formPhotoPreview();
    if (preview) URL.revokeObjectURL(preview);
  }
}
