import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CreateMenuItemRequest,
  MenuCategoryResponse,
  MenuItemOption,
  MenuItemOptionGroup,
  MenuItemResponse,
  MenuResponse,
  UpdateMenuItemRequest,
  UpsertMenuOptionGroupRequest,
  UpsertMenuOptionRequest,
} from '../shared/models';

/**
 * Cardápio/serviços dos tipos que não são estacionamento.
 *
 * Dono (autenticado, o interceptor anexa o token):
 * /parking-lots/{id}/menu/... — categorias, itens, ordem, toggles e foto.
 * Grupos de adicionais/opções de um item (pacote Goomer, rotas
 * aninhadas no item, no mesmo padrão do resto do editor):
 * - POST   /parking-lots/{id}/menu/items/{itemId}/option-groups
 *          { name, required, minSelections, maxSelections }
 * - PUT|DELETE .../option-groups/{groupId}
 * - POST   .../option-groups/{groupId}/options { name, priceDelta }
 * - PUT|DELETE .../option-groups/{groupId}/options/{optionId}
 * O item (público e do dono) traz optionGroups, stockQuantity
 * (null = ilimitado) e isSoldOut. Depois de mexer em grupo/opção o
 * editor relê o cardápio inteiro, então o formato exato da resposta
 * dessas rotas não trava a tela.
 * Público (sem login, sem token):
 * GET /public/parking-lots/{id}/menu — 404 se o local está inativo ou
 * não tem cardápio acessível.
 *
 * Todas as chamadas saem da apiUrl do environment (vazia em dev, com
 * proxy local; domínio do Render em produção), como o resto do front.
 */
@Injectable({ providedIn: 'root' })
export class MenuService {
  private readonly http = inject(HttpClient);
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;

  // ----- dono -----

  /** Cardápio inteiro do local (categorias e itens ordenados). */
  getMenu(parkingLotId: string): Observable<MenuResponse> {
    return this.http.get<MenuResponse>(`${this.ownerBaseUrl}/${parkingLotId}/menu`);
  }

  createCategory(parkingLotId: string, name: string): Observable<MenuCategoryResponse> {
    return this.http.post<MenuCategoryResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/categories`,
      { name },
    );
  }

  renameCategory(
    parkingLotId: string,
    categoryId: string,
    name: string,
  ): Observable<MenuCategoryResponse> {
    return this.http.put<MenuCategoryResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/categories/${categoryId}`,
      { name },
    );
  }

  deleteCategory(parkingLotId: string, categoryId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/categories/${categoryId}`,
    );
  }

  /** Reordena as categorias; devolve o cardápio inteiro já ordenado. */
  reorderCategories(parkingLotId: string, categoryIds: string[]): Observable<MenuResponse> {
    return this.http.put<MenuResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/categories/order`,
      { categoryIds },
    );
  }

  createItem(
    parkingLotId: string,
    categoryId: string,
    request: CreateMenuItemRequest,
  ): Observable<MenuItemResponse> {
    return this.http.post<MenuItemResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/categories/${categoryId}/items`,
      request,
    );
  }

  /** Edita o item; request.categoryId pode mover o item de categoria. */
  updateItem(
    parkingLotId: string,
    itemId: string,
    request: UpdateMenuItemRequest,
  ): Observable<MenuItemResponse> {
    return this.http.put<MenuItemResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}`,
      request,
    );
  }

  deleteItem(parkingLotId: string, itemId: string): Observable<void> {
    return this.http.delete<void>(`${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}`);
  }

  /** Reordena os itens de uma categoria; devolve o cardápio inteiro. */
  reorderItems(
    parkingLotId: string,
    categoryId: string,
    itemIds: string[],
  ): Observable<MenuResponse> {
    return this.http.put<MenuResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/categories/${categoryId}/items/order`,
      { itemIds },
    );
  }

  /** Toggle rápido esgotado/disponível (um toque na lista do editor). */
  setItemAvailability(
    parkingLotId: string,
    itemId: string,
    isAvailable: boolean,
  ): Observable<MenuItemResponse> {
    return this.http.patch<MenuItemResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/availability`,
      { isAvailable },
    );
  }

  /** Toggle rápido destaque da casa (um toque na lista do editor). */
  setItemFeatured(
    parkingLotId: string,
    itemId: string,
    isFeatured: boolean,
  ): Observable<MenuItemResponse> {
    return this.http.patch<MenuItemResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/featured`,
      { isFeatured },
    );
  }

  /** Foto do item (multipart, campo `file`); devolve o item atualizado. */
  uploadItemPhoto(
    parkingLotId: string,
    itemId: string,
    file: File,
  ): Observable<MenuItemResponse> {
    const formData = new FormData();
    formData.append('file', file);
    // Sem header Content-Type: o navegador define o multipart com boundary.
    return this.http.post<MenuItemResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/photo`,
      formData,
    );
  }

  removeItemPhoto(parkingLotId: string, itemId: string): Observable<MenuItemResponse> {
    return this.http.delete<MenuItemResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/photo`,
    );
  }

  // ----- dono: grupos de adicionais/opções do item -----

  createOptionGroup(
    parkingLotId: string,
    itemId: string,
    request: UpsertMenuOptionGroupRequest,
  ): Observable<MenuItemOptionGroup> {
    return this.http.post<MenuItemOptionGroup>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/option-groups`,
      request,
    );
  }

  updateOptionGroup(
    parkingLotId: string,
    itemId: string,
    groupId: string,
    request: UpsertMenuOptionGroupRequest,
  ): Observable<MenuItemOptionGroup> {
    return this.http.put<MenuItemOptionGroup>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/option-groups/${groupId}`,
      request,
    );
  }

  deleteOptionGroup(
    parkingLotId: string,
    itemId: string,
    groupId: string,
  ): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/option-groups/${groupId}`,
    );
  }

  createOption(
    parkingLotId: string,
    itemId: string,
    groupId: string,
    request: UpsertMenuOptionRequest,
  ): Observable<MenuItemOption> {
    return this.http.post<MenuItemOption>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/option-groups/${groupId}/options`,
      request,
    );
  }

  updateOption(
    parkingLotId: string,
    itemId: string,
    groupId: string,
    optionId: string,
    request: UpsertMenuOptionRequest,
  ): Observable<MenuItemOption> {
    return this.http.put<MenuItemOption>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/option-groups/${groupId}/options/${optionId}`,
      request,
    );
  }

  deleteOption(
    parkingLotId: string,
    itemId: string,
    groupId: string,
    optionId: string,
  ): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${parkingLotId}/menu/items/${itemId}/option-groups/${groupId}/options/${optionId}`,
    );
  }

  // ----- público -----

  /** Cardápio público do detalhe; 404 = sem cardápio acessível. */
  getPublicMenu(parkingLotId: string): Observable<MenuResponse> {
    return this.http.get<MenuResponse>(`${this.publicBaseUrl}/${parkingLotId}/menu`);
  }
}
