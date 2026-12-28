import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { FavoriteResponse } from '../shared/models';
import { AccountService } from './account.service';
import { AuthService } from './auth.service';

/** Um favorito: id do local e quando entrou (ms desde epoch). */
export interface FavoriteEntry {
  id: string;
  addedAt: number;
}

const STORAGE_KEY = 'parking.favorites.v1';
/** Última lista da conta vista neste aparelho (corações certos ao reabrir). */
const ACCOUNT_CACHE_KEY = 'parking.favorites.account.v1';
/** Ids do aparelho já juntados a esta conta (merge não repete nem ressuscita). */
const MERGED_KEY = 'parking.favorites.merged.v1';
/** Escritas na conta que falharam por rede, esperando retry. */
const PENDING_KEY = 'parking.favorites.pending.v1';
/** Teto generoso: favoritos são ids, não pesam — o limite é só sanidade. */
const MAX_FAVORITES = 200;

interface PendingOp {
  id: string;
  action: 'add' | 'remove';
}

/**
 * Favoritos — conta OPCIONAL, duas fontes:
 *
 * - Deslogado: lista do aparelho (localStorage), como sempre foi.
 * - Logado: o servidor é a fonte (GET/PUT/DELETE /me/favorites).
 *   Ao entrar, os favoritos do aparelho que esta conta ainda não viu
 *   são juntados (POST /me/favorites/merge) — só os novos: o retrato
 *   do que já foi juntado (MERGED_KEY) evita que remover um favorito
 *   na conta e relogar o ressuscite pelo aparelho.
 * - Favoritar/desfavoritar logado também reflete na lista do aparelho:
 *   deslogar mostra os favoritos deste aparelho (a conta fica intacta
 *   no servidor) e, se a rede falhar, o favorito não se perde — fica
 *   no aparelho + na fila de pendências, com aviso e retry.
 * - Falha de rede ao carregar a conta: mostra o último retrato da
 *   conta neste aparelho (ou a lista do aparelho) e avisa.
 *
 * Reativo (signals): cards, detalhe, busca, header e /favoritos leem o
 * mesmo estado; outra aba sincroniza pelo evento `storage`.
 */
@Injectable({ providedIn: 'root' })
export class FavoritesService {
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountService);

  /** Favoritos deste aparelho (fonte quando deslogado). */
  readonly deviceFavorites = signal<FavoriteEntry[]>(this.readEntries(STORAGE_KEY));
  /** Favoritos da conta; null = ainda não carregados nesta sessão. */
  private readonly accountFavorites = signal<FavoriteEntry[] | null>(null);

  /** Aviso discreto de sincronização (rede), com retry na interface. */
  readonly syncError = signal<string | null>(null);
  readonly syncing = signal(false);

  /**
   * Lista efetiva que a interface mostra: logado, a da conta mais os
   * do aparelho ainda a caminho do merge; deslogado (ou conta ainda
   * sem retrato), a do aparelho.
   */
  readonly favorites = computed<FavoriteEntry[]>(() => {
    if (!this.auth.isAuthenticated()) return this.deviceFavorites();
    const account = this.accountFavorites();
    if (account === null) return this.deviceFavorites();
    const merged = new Set(this.readMergedIds());
    const accountIds = new Set(account.map((entry) => entry.id));
    const onTheWay = this.deviceFavorites().filter(
      (entry) => !merged.has(entry.id) && !accountIds.has(entry.id),
    );
    return [...account, ...onTheWay];
  });

  readonly count = computed(() => this.favorites().length);
  readonly ids = computed(() => this.favorites().map((favorite) => favorite.id));
  private readonly idSet = computed(() => new Set(this.ids()));

  constructor() {
    // Outra aba favoritou/desfavoritou (aparelho ou conta): sincroniza.
    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_KEY) {
        this.deviceFavorites.set(this.readEntries(STORAGE_KEY));
      } else if (event.key === ACCOUNT_CACHE_KEY && this.auth.isAuthenticated()) {
        const cached = this.readAccountCache();
        if (cached) this.accountFavorites.set(cached);
      }
    });
  }

  isFavorite(parkingLotId: string): boolean {
    return this.idSet().has(parkingLotId);
  }

  /** Alterna o favorito. Retorna true se agora está favoritado. */
  toggle(parkingLotId: string): boolean {
    const nowFavorite = !this.isFavorite(parkingLotId);
    // A lista do aparelho acompanha a ação feita aqui (ver cabeçalho).
    this.setDevice(
      nowFavorite
        ? [
            ...this.deviceFavorites().filter((e) => e.id !== parkingLotId),
            { id: parkingLotId, addedAt: Date.now() },
          ].slice(-MAX_FAVORITES)
        : this.deviceFavorites().filter((e) => e.id !== parkingLotId),
    );
    if (!nowFavorite) this.forgetMergedId(parkingLotId);

    if (this.auth.isAuthenticated()) {
      // Otimista na conta; a escrita vai atrás e, se a rede falhar,
      // entra na fila de pendências sem perder o favorito local.
      const account = this.accountFavorites() ?? [];
      this.setAccount(
        nowFavorite
          ? [
              ...account.filter((e) => e.id !== parkingLotId),
              { id: parkingLotId, addedAt: Date.now() },
            ]
          : account.filter((e) => e.id !== parkingLotId),
      );
      void this.writeToAccount(parkingLotId, nowFavorite ? 'add' : 'remove');
    }
    return nowFavorite;
  }

  /**
   * Limpeza silenciosa dos favoritos mortos: mantém só os ids que a API
   * ainda devolve como ativos (desativado/excluído some das listas).
   */
  prune(activeIds: ReadonlySet<string>): void {
    const dead = this.favorites().filter((e) => !activeIds.has(e.id));
    if (dead.length === 0) return;
    this.setDevice(this.deviceFavorites().filter((e) => activeIds.has(e.id)));
    for (const entry of dead) this.forgetMergedId(entry.id);
    if (this.auth.isAuthenticated() && this.accountFavorites() !== null) {
      this.setAccount(this.accountFavorites()!.filter((e) => activeIds.has(e.id)));
      for (const entry of dead) void this.writeToAccount(entry.id, 'remove');
    }
  }

  /**
   * Carrega os favoritos da conta. Com mergeDevice (login/cadastro, ou
   * retry de migração), junta antes os ids novos do aparelho e depois
   * aplica as pendências — o servidor fecha como fonte. Lança em falha
   * para quem orquestra avisar; o estado visível nunca fica vazio à toa.
   */
  async syncAccount(mergeDevice: boolean): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!this.auth.isAuthenticated() || !userId) return;
    if (this.accountFavorites() === null) {
      const cached = this.readAccountCache();
      if (cached) this.accountFavorites.set(cached);
    }
    this.syncing.set(true);
    let failed = false;
    try {
      if (mergeDevice) {
        const merged = new Set(this.readMergedIds());
        const newIds = this.deviceFavorites()
          .map((e) => e.id)
          .filter((id) => !merged.has(id));
        if (newIds.length > 0) {
          try {
            const final = await firstValueFrom(this.account.mergeFavorites(newIds));
            this.setAccount(final.map(toEntry));
            this.writeMergedIds(this.deviceFavorites().map((e) => e.id));
          } catch {
            failed = true; // segue: tenta pendências + leitura da conta
          }
        } else {
          this.writeMergedIds(this.deviceFavorites().map((e) => e.id));
        }
      }
      const pendingFlushed = await this.flushPending();
      if (!pendingFlushed) {
        failed = true;
      } else {
        const list = await firstValueFrom(this.account.listFavorites());
        // Não sobrescreve um toggle otimista feito durante a leitura:
        // pendência nova = estado local está à frente do servidor.
        if (this.readPending().length === 0) this.setAccount(list.map(toEntry));
      }
    } catch {
      failed = true;
    } finally {
      this.syncing.set(false);
    }
    if (failed) {
      this.syncError.set(
        'Não consegui sincronizar seus favoritos com a conta agora. Eles continuam guardados neste aparelho.',
      );
      throw new Error('favorites-sync-failed');
    }
    this.syncError.set(null);
  }

  dismissSyncError(): void {
    this.syncError.set(null);
  }

  /** Retry do aviso: pendências + leitura da conta (sem novo merge). */
  async retrySync(): Promise<void> {
    await this.syncAccount(true);
  }

  /** Deslogou: a conta some da tela; a lista do aparelho volta a mandar. */
  clearAccount(): void {
    this.accountFavorites.set(null);
    this.syncError.set(null);
  }

  // ----- escrita na conta + pendências -----

  private async writeToAccount(id: string, action: 'add' | 'remove'): Promise<void> {
    try {
      await firstValueFrom(
        action === 'add' ? this.account.addFavorite(id) : this.account.removeFavorite(id),
      );
      this.dropPending(id);
      if (this.readPending().length === 0) this.syncError.set(null);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 404) {
        // Local sumiu (add) ou já não era favorito (remove): resolvido.
        this.dropPending(id);
        if (action === 'add') {
          this.setDevice(this.deviceFavorites().filter((e) => e.id !== id));
          if (this.accountFavorites()) {
            this.setAccount(this.accountFavorites()!.filter((e) => e.id !== id));
          }
        }
        return;
      }
      this.enqueuePending(id, action);
      this.syncError.set(
        'Sem conexão para salvar o favorito na conta — ele ficou guardado neste aparelho.',
      );
    }
  }

  /** Aplica a fila em ordem; false se algo continua pendente. */
  private async flushPending(): Promise<boolean> {
    for (const op of this.readPending()) {
      try {
        await firstValueFrom(
          op.action === 'add'
            ? this.account.addFavorite(op.id)
            : this.account.removeFavorite(op.id),
        );
        this.dropPending(op.id);
      } catch (error) {
        if (error instanceof HttpErrorResponse && error.status === 404) {
          this.dropPending(op.id);
          continue;
        }
        return false;
      }
    }
    return this.readPending().length === 0;
  }

  private enqueuePending(id: string, action: 'add' | 'remove'): void {
    const ops = [...this.readPending().filter((op) => op.id !== id), { id, action }];
    this.writePending(ops);
  }

  private dropPending(id: string): void {
    const ops = this.readPending();
    if (ops.some((op) => op.id === id)) {
      this.writePending(ops.filter((op) => op.id !== id));
    }
  }

  private readPending(): PendingOp[] {
    const userId = this.auth.user()?.id;
    if (!userId) return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as {
        userId?: string;
        ops?: PendingOp[];
      } | null;
      if (!parsed || parsed.userId !== userId || !Array.isArray(parsed.ops)) return [];
      return parsed.ops.filter(
        (op) => typeof op?.id === 'string' && (op.action === 'add' || op.action === 'remove'),
      );
    } catch {
      return [];
    }
  }

  private writePending(ops: PendingOp[]): void {
    const userId = this.auth.user()?.id;
    try {
      if (!userId || ops.length === 0) localStorage.removeItem(PENDING_KEY);
      else localStorage.setItem(PENDING_KEY, JSON.stringify({ userId, ops }));
    } catch {
      // Sem localStorage: a pendência vive só no aviso desta sessão.
    }
  }

  // ----- retratos locais -----

  private setDevice(entries: FavoriteEntry[]): void {
    this.deviceFavorites.set(entries);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // localStorage indisponível (modo privado etc.): vale só nesta sessão.
    }
  }

  private setAccount(entries: FavoriteEntry[]): void {
    const deduped = dedupe(entries).slice(-MAX_FAVORITES);
    this.accountFavorites.set(deduped);
    const userId = this.auth.user()?.id;
    try {
      if (userId) {
        localStorage.setItem(ACCOUNT_CACHE_KEY, JSON.stringify({ userId, entries: deduped }));
      }
    } catch {
      // Sem localStorage: retrato só em memória.
    }
  }

  private readAccountCache(): FavoriteEntry[] | null {
    const userId = this.auth.user()?.id;
    if (!userId) return null;
    try {
      const parsed = JSON.parse(localStorage.getItem(ACCOUNT_CACHE_KEY) ?? 'null') as {
        userId?: string;
        entries?: unknown;
      } | null;
      if (!parsed || parsed.userId !== userId) return null;
      return parseEntries(parsed.entries);
    } catch {
      return null;
    }
  }

  private readMergedIds(): string[] {
    const userId = this.auth.user()?.id;
    if (!userId) return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(MERGED_KEY) ?? 'null') as {
        userId?: string;
        ids?: unknown;
      } | null;
      if (!parsed || parsed.userId !== userId || !Array.isArray(parsed.ids)) return [];
      return parsed.ids.filter((id): id is string => typeof id === 'string');
    } catch {
      return [];
    }
  }

  private writeMergedIds(ids: string[]): void {
    const userId = this.auth.user()?.id;
    if (!userId) return;
    try {
      localStorage.setItem(MERGED_KEY, JSON.stringify({ userId, ids }));
    } catch {
      // Sem localStorage: o próximo login repete o merge (idempotente).
    }
  }

  /** Saiu dos favoritos: se voltar anônimo depois, merece merge de novo. */
  private forgetMergedId(id: string): void {
    const ids = this.readMergedIds();
    if (ids.includes(id)) this.writeMergedIds(ids.filter((merged) => merged !== id));
  }

  private readEntries(key: string): FavoriteEntry[] {
    try {
      const raw = localStorage.getItem(key);
      return raw ? parseEntries(JSON.parse(raw) as unknown) : [];
    } catch {
      return [];
    }
  }
}

function toEntry(favorite: FavoriteResponse): FavoriteEntry {
  const created = new Date(favorite.createdAt).getTime();
  return {
    id: favorite.parkingLotId,
    addedAt: Number.isFinite(created) ? created : Date.now(),
  };
}

function dedupe(entries: FavoriteEntry[]): FavoriteEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

function parseEntries(parsed: unknown): FavoriteEntry[] {
  if (!Array.isArray(parsed)) return [];
  const entries: FavoriteEntry[] = [];
  for (const item of parsed) {
    if (
      item !== null &&
      typeof item === 'object' &&
      typeof (item as FavoriteEntry).id === 'string' &&
      typeof (item as FavoriteEntry).addedAt === 'number'
    ) {
      entries.push({ id: (item as FavoriteEntry).id, addedAt: (item as FavoriteEntry).addedAt });
    }
  }
  return dedupe(entries).slice(-MAX_FAVORITES);
}
