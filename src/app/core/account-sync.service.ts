import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MeResponse, OwnerAccessStatus, OwnerRequestResponse } from '../shared/models';
import { canCreatePlacesOf, ownerAccessStatusOf } from '../shared/owner-access';
import {
  PlanFeatureKey,
  PlanFeatures,
  PlanId,
  isPlanId,
  resolvePlanFeatures,
} from '../shared/plans.config';
import { AccountService } from './account.service';
import { AuthService } from './auth.service';
import { CouponsService } from './coupons.service';
import { FavoritesService } from './favorites.service';
import { ReviewsService } from './reviews.service';

type SyncPart = 'favorites' | 'coupons' | 'reviews';

const PENDING_KEY = 'parking.accountSync.pending.v1';

/**
 * Orquestra a conta do visitante depois que a sessão existe:
 *
 * - Perfil (GET /me): nome/e-mail/placesCount e o acesso de dono
 *   (ownerAccessStatus/canCreatePlaces) para header, /conta e
 *   Meus locais. Visitante não passa por aprovação; dono só cadastra
 *   locais depois de aprovado.
 * - Migração pós-login/cadastro: favoritos do aparelho (merge),
 *   cupons e avaliações do aparelho (merge por token). Falha parcial
 *   NÃO trava o login: aviso discreto com retry, e o que faltou fica
 *   marcado para tentar de novo no próximo login (ou na próxima
 *   abertura já logado).
 * - Abertura já logado (sessão guardada): carrega perfil/favoritos/
 *   cupons da conta e só repete merge do que ficou pendente.
 * - Deslogar: limpa o retrato da conta da tela (favoritos/cupons
 *   voltam a ser os do aparelho; nada é apagado no servidor).
 *
 * Instanciado pelo App (raiz) para o efeito de sessão valer sempre.
 */
@Injectable({ providedIn: 'root' })
export class AccountSyncService {
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountService);
  private readonly favorites = inject(FavoritesService);
  private readonly coupons = inject(CouponsService);
  private readonly reviews = inject(ReviewsService);

  readonly profile = signal<MeResponse | null>(null);
  /** Aviso discreto de migração incompleta (null = tudo sincronizado). */
  readonly notice = signal<string | null>(null);
  readonly syncing = signal(false);

  /** Locais da conta; null = ainda não sabemos (header não esconde dono). */
  readonly placesCount = computed<number | null>(
    () => this.profile()?.placesCount ?? this.auth.user()?.placesCount ?? null,
  );
  readonly hasPlaces = computed(() => (this.placesCount() ?? 0) > 0);
  /** Admin da Maré: perfil fresco do /me manda; antes dele, o retrato salvo. */
  readonly isAdmin = computed(
    () => this.profile()?.isAdmin ?? this.auth.user()?.isAdmin ?? false,
  );
  /** Acesso de dono (none/pending/approved/rejected), perfil fresco primeiro. */
  readonly ownerAccessStatus = computed<OwnerAccessStatus>(() =>
    ownerAccessStatusOf(this.profile() ?? this.auth.user()),
  );
  /** Solicitação de dono enviada (dados + motivo de recusa), se houver. */
  readonly ownerRequest = computed<OwnerRequestResponse | null>(
    () => this.profile()?.ownerRequest ?? this.auth.user()?.ownerRequest ?? null,
  );
  /**
   * Pode cadastrar locais (dono aprovado/admin). null = ainda não
   * sabemos (perfil não carregou e retrato antigo sem o campo).
   */
  readonly canCreatePlaces = computed<boolean | null>(() =>
    canCreatePlacesOf(
      this.profile()
        ? { ...this.profile(), placesCount: this.placesCount() }
        : this.auth.user(),
    ),
  );
  /**
   * Link Meus locais: quem pode criar ou já tem locais. Pending/
   * rejected/none sem locais não vê (o status mora em /conta).
   * Enquanto não sabemos nada (retrato antigo), não esconde dono.
   */
  readonly showMyPlacesLink = computed(
    () =>
      this.auth.isAuthenticated() &&
      (this.canCreatePlaces() === true ||
        this.hasPlaces() ||
        (this.canCreatePlaces() === null && this.placesCount() === null)),
  );
  /**
   * Plano da conta (essential/plus/pro/multi): perfil fresco do /me
   * manda; antes dele, o retrato salvo do login. null = API antiga/
   * ainda não sabemos — nesse caso nenhuma tela mostra cadeado.
   */
  readonly plan = computed<PlanId | null>(() => {
    const plan = this.profile()?.plan ?? this.auth.user()?.plan;
    return isPlanId(plan) ? plan : null;
  });
  /** Validade do plano pago; null = sem validade (Essencial). */
  readonly planExpiresAtUtc = computed<string | null>(
    () => this.profile()?.planExpiresAtUtc ?? this.auth.user()?.planExpiresAtUtc ?? null,
  );
  /**
   * Recursos liberados pelo plano atual (planFeatures do /me; sem ele,
   * derivado do plan). null = não sabemos: telas do dono não travam
   * nada e o backend continua sendo a trava de verdade (403 pt-BR).
   */
  readonly planFeatures = computed<PlanFeatures | null>(() =>
    resolvePlanFeatures(
      this.profile()?.plan ?? this.auth.user()?.plan,
      this.profile()?.planFeatures ?? this.auth.user()?.planFeatures,
    ),
  );
  /** Métricas/Avaliações dos locais: só quem já tem local (ou não sabemos). */
  readonly showOwnerToolsLinks = computed(
    () =>
      this.auth.isAuthenticated() &&
      (this.hasPlaces() || this.placesCount() === null),
  );
  /** Compat: links do dono no header (Meus locais + ferramentas). */
  readonly showOwnerLinks = computed(
    () => this.showMyPlacesLink() || this.showOwnerToolsLinks(),
  );

  private lastUserId: string | null | undefined = undefined;
  private syncGeneration = 0;

  constructor() {
    effect(() => {
      const userId = this.auth.isAuthenticated() ? (this.auth.user()?.id ?? null) : null;
      if (userId === this.lastUserId) return;
      const firstRun = this.lastUserId === undefined;
      this.lastUserId = userId;
      untracked(() => {
        if (userId === null) {
          this.syncGeneration++;
          this.profile.set(null);
          this.notice.set(null);
          this.favorites.clearAccount();
          this.coupons.clearAccount();
          return;
        }
        // Login/cadastro nesta sessão = migração completa. Abertura já
        // logado = carregar a conta + repetir só o que ficou pendente.
        void this.syncAll(firstRun ? this.pendingParts(userId) : 'all');
      });
    });
  }

  /** Retry do aviso (e da página da conta): tenta a migração inteira. */
  async retry(): Promise<void> {
    if (!this.auth.isAuthenticated()) return;
    await this.syncAll('all');
  }

  dismissNotice(): void {
    this.notice.set(null);
  }

  /**
   * O recurso está travado pelo plano? Só true quando SABEMOS que o
   * plano não libera; desconhecido (perfil não carregou/API antiga)
   * não trava — quem barra de verdade é o backend, com 403 pt-BR.
   */
  isPlanLocked(feature: PlanFeatureKey): boolean {
    return this.planFeatures()?.[feature] === false;
  }

  /**
   * Para onde ir depois de entrar/criar conta: returnUrl interno se
   * houver; senão quem pode criar locais (dono aprovado/admin) ou já
   * tem locais vai para Meus locais, e visitante/pending/rejected
   * para a Conta (onde o status da solicitação fica visível). A
   * conferência do perfil tem teto de espera — rede lenta/falha não
   * segura a pessoa na tela de login.
   */
  async destinationAfterAuth(returnUrl: string | null): Promise<string> {
    const safe = safeReturnUrl(returnUrl);
    if (safe) return safe;
    const profile = await Promise.race([
      this.loadProfile().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    const canCreate = profile
      ? canCreatePlacesOf(profile)
      : this.canCreatePlaces();
    const places = profile?.placesCount ?? this.placesCount();
    return canCreate === true || (places !== null && places > 0)
      ? '/meus-locais'
      : '/conta';
  }

  /** Recarrega o perfil (ex.: depois de editar o nome ou criar local). */
  async loadProfile(): Promise<MeResponse> {
    const profile = await firstValueFrom(this.account.getMe());
    this.applyProfile(profile);
    return profile;
  }

  /**
   * Aplica um perfil fresco (GET /me, PATCH /me ou POST
   * /me/owner-request) na tela e no retrato salvo, sem mexer no token.
   */
  applyProfile(profile: MeResponse): void {
    this.profile.set(profile);
    this.auth.updateUser({
      name: profile.name,
      email: profile.email,
      placesCount: profile.placesCount,
      isAdmin: profile.isAdmin ?? false,
      ownerAccessStatus: profile.ownerAccessStatus,
      canCreatePlaces: profile.canCreatePlaces,
      ownerRequest: profile.ownerRequest ?? null,
      // Plano: só sobrescreve o retrato se a API mandou (API antiga
      // sem o campo não apaga o plano conhecido desta sessão).
      ...(profile.plan !== undefined ? { plan: profile.plan } : {}),
      ...(profile.planExpiresAtUtc !== undefined
        ? { planExpiresAtUtc: profile.planExpiresAtUtc }
        : {}),
      ...(profile.planFeatures !== undefined
        ? { planFeatures: profile.planFeatures }
        : {}),
      // Foto de perfil: idem — API antiga sem avatarUrl não apaga a
      // foto conhecida; null explícito (removida) limpa de verdade.
      ...(profile.avatarUrl !== undefined ? { avatarUrl: profile.avatarUrl } : {}),
    });
  }

  /**
   * Aplica a foto de perfil nova/removida na hora, sem F5: perfil da
   * /conta e retrato do usuário logado (avatar do topo/menus) mudam
   * juntos. Usado quando POST/DELETE /me/avatar responde só
   * `{ avatarUrl }` (ou nada, na remoção).
   */
  applyAvatarUrl(avatarUrl: string | null): void {
    this.profile.update((profile) => (profile ? { ...profile, avatarUrl } : profile));
    this.auth.updateUser({ avatarUrl });
  }

  private async syncAll(merge: 'all' | SyncPart[]): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!userId) return;
    const generation = ++this.syncGeneration;
    const shouldMerge = (part: SyncPart) => merge === 'all' || merge.includes(part);
    this.syncing.set(true);

    const results = await Promise.allSettled([
      this.loadProfile(),
      this.favorites.syncAccount(shouldMerge('favorites')),
      this.coupons.syncAccount(shouldMerge('coupons')),
      shouldMerge('reviews')
        ? firstValueFrom(this.account.mergeReviews(this.reviews.reviewerToken()))
        : Promise.resolve(),
    ]);

    if (generation !== this.syncGeneration) return; // deslogou/trocou no meio
    this.syncing.set(false);

    const parts: SyncPart[] = ['favorites', 'coupons', 'reviews'];
    const failed = parts.filter((_, index) => results[index + 1].status === 'rejected');
    if (failed.length > 0) {
      this.writePending(userId, failed);
      this.notice.set(
        'Você entrou, mas não consegui sincronizar tudo com a sua conta agora ' +
          `(${failed.map(partLabel).join(', ')}). Nada se perdeu neste aparelho — ` +
          'tento de novo no próximo login, ou toque em Tentar de novo.',
      );
    } else {
      this.writePending(userId, []);
      this.notice.set(null);
    }
  }

  private pendingParts(userId: string): SyncPart[] {
    try {
      const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as {
        userId?: string;
        parts?: unknown;
      } | null;
      if (!parsed || parsed.userId !== userId || !Array.isArray(parsed.parts)) return [];
      return parsed.parts.filter(
        (part): part is SyncPart =>
          part === 'favorites' || part === 'coupons' || part === 'reviews',
      );
    } catch {
      return [];
    }
  }

  private writePending(userId: string, parts: SyncPart[]): void {
    try {
      if (parts.length === 0) localStorage.removeItem(PENDING_KEY);
      else localStorage.setItem(PENDING_KEY, JSON.stringify({ userId, parts }));
    } catch {
      // Sem localStorage: o retry fica para o aviso desta sessão.
    }
  }
}

function partLabel(part: SyncPart): string {
  return part === 'favorites' ? 'favoritos' : part === 'coupons' ? 'cupons' : 'avaliações';
}

/** returnUrl só interno (nunca para fora do app). */
export function safeReturnUrl(returnUrl: string | null | undefined): string | null {
  if (!returnUrl) return null;
  if (!returnUrl.startsWith('/') || returnUrl.startsWith('//')) return null;
  if (returnUrl.startsWith('/login') || returnUrl.startsWith('/register')) return null;
  return returnUrl;
}
