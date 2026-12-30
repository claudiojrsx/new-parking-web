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
import { PlaceTypeBadge, menuPhrases, placeTypeMeta } from '../../shared/place-type';
import { serviceDurationLabel } from '../../shared/studio-booking';

type EditorState = 'loading' | 'ready' | 'parking' | 'not-found' | 'error';

const PHOTO_ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Editor de cardápio do dono (/meus-locais/:id/cardapio; "Serviços"
 * no estúdio de beleza), para todo tipo menos estacionamento: categorias (adicionar, renomear inline, remover com
 * confirmação, reordenar com setas) e itens (formulário com preço
 * pt-BR, foto com preview/trocar/remover, destaque, disponível e
 * categoria destino; remover com confirmação; reordenar com setas;
 * toggle esgotado/destaque em um toque na lista). No estúdio de
 * beleza cada serviço tem também a duração em minutos (5–480,
 * padrão 30), que é o tempo que ele ocupa na agenda.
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
  /** Rótulos da tela: Cardápio × Serviços (estúdio), com artigo certo. */
  readonly phrases = computed(() => menuPhrases(this.lot()?.type));
  /** Título do estado vazio, com concordância ("Seus serviços..."). */
  readonly emptyTitle = computed(() =>
    this.lot()?.type === 'beautyStudio'
      ? 'Seus serviços ainda estão vazios'
      : 'Seu cardápio ainda está vazio',
  );
  /** Exemplos do formulário conforme o tipo de local. */
  readonly itemNamePlaceholder = computed(() => {
    switch (this.lot()?.type) {
      case 'pizzeria':
        return 'Ex.: Pizza de calabresa (grande)';
      case 'cafe':
        return 'Ex.: Cappuccino com canela';
      case 'iceCreamShop':
        return 'Ex.: Casquinha de pistache';
      case 'beautyStudio':
        return 'Ex.: Corte feminino';
      default:
        return 'Ex.: Porção de fritas com queijo';
    }
  });
  readonly itemDescriptionPlaceholder = computed(() =>
    this.lot()?.type === 'beautyStudio'
      ? 'Ex.: Inclui lavagem e escova, cerca de 1h'
      : 'Ex.: Serve 2 pessoas, acompanha molho da casa',
  );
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
      (sum, category) => sum + category.items.filter((item) => !item.isAvailable).length,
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
      case 'beautyStudio':
        return ['Cabelo', 'Unhas', 'Sobrancelha e cílios', 'Depilação', 'Estética'];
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
    this.clearPendingPhoto();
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

    const payload = {
      name,
      description: this.formDescription().trim() || null,
      price,
      ...(durationMinutes !== undefined ? { durationMinutes } : {}),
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
      this.closeForm();
      this.toast.success(
        editingId ? `“${saved.name}” atualizado.` : `“${saved.name}” entrou ${this.phrases().inThe}.`,
      );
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

  // ----- estado local -----

  /** Insere/atualiza o item na categoria dele (move se trocou de categoria). */
  private upsertItem(item: MenuItemResponse): void {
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
