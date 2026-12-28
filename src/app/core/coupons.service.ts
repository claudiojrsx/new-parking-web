import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, firstValueFrom, from, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  ClaimedCouponResponse,
  CouponCampaignResponse,
  CouponStatusResponse,
  MyCouponStatus,
  PublicCouponResponse,
  UpsertCouponCampaignRequest,
  ValidateCouponResponse,
} from '../shared/models';
import { normalizeCouponCode } from '../shared/coupons';
import { AccountService } from './account.service';
import { AuthService } from './auth.service';

/**
 * Um cupom guardado neste aparelho: o código + o retrato (snapshot) do
 * que a API devolveu ao pegar/atualizar. A página Meus cupons mostra o
 * retrato na hora e confere o status de verdade no servidor.
 */
export interface MyCouponEntry {
  code: string;
  campaignId: string;
  parkingLotId: string;
  placeName: string;
  title: string;
  description: string | null;
  endsAt: string;
  status: MyCouponStatus;
  claimedAt: string;
  redeemedAt: string | null;
  /** Quando entrou na lista deste aparelho (ordenação/idade). */
  savedAt: number;
  /**
   * De onde veio na lista efetiva (só calculado, não é contrato):
   * 'account' = guardado na conta, 'device' = só neste aparelho ainda
   * não migrado, 'both' = nos dois. Deslogado, tudo é 'device'.
   */
  source?: 'device' | 'account' | 'both';
}

/**
 * Mesmo token de aparelho das avaliações (parking.reviewerToken): é o
 * mesmo aparelho para a API, então pegar cupom e avaliar compartilham
 * a identidade anônima. O servidor guarda só o hash — nunca o token.
 */
const DEVICE_TOKEN_KEY = 'parking.reviewerToken';
const MY_COUPONS_KEY = 'parking.myCoupons.v1';
/** Última lista da conta vista neste aparelho (badge certo ao reabrir). */
const ACCOUNT_COUPONS_KEY = 'parking.myCoupons.account.v1';
/** Teto generoso de sanidade, como nos favoritos. */
const MAX_MY_COUPONS = 200;

/**
 * Cupons da Maré.
 *
 * Dono (autenticado, o interceptor anexa o token):
 * GET/POST /parking-lots/{id}/coupons, PUT/DELETE .../{campaignId},
 * PATCH .../{campaignId}/active e POST .../coupons/validate.
 *
 * Público (sem login; logado, o interceptor anexa o JWT só no claim):
 * GET /public/parking-lots/{id}/coupons,
 * POST .../coupons/{campaignId}/claim (header X-Device-Token) e
 * POST /public/coupons/status para atualizar os códigos guardados.
 *
 * Meus cupons — conta OPCIONAL:
 * - Deslogado: códigos + snapshot no localStorage do aparelho.
 * - Logado: a lista efetiva é a da conta (GET /me/coupons, qualquer
 *   aparelho) fundida com os do aparelho ainda não migrados, sem
 *   duplicar código. Pegar logado manda o JWT (interceptor) e o cupom
 *   nasce na conta; ao entrar, POST /me/coupons/merge liga os pegos
 *   anônimo neste aparelho. Deslogar volta a mostrar os do aparelho.
 *
 * Reativo por signals como os favoritos: header, detalhe e página leem
 * o mesmo estado, e outra aba sincroniza pelo evento `storage`.
 */
@Injectable({ providedIn: 'root' })
export class CouponsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountService);
  private readonly ownerBaseUrl = `${environment.apiUrl}/parking-lots`;
  private readonly publicBaseUrl = `${environment.apiUrl}/public/parking-lots`;

  /** Cupons deste aparelho, na ordem em que foram pegos (antigo primeiro). */
  private readonly deviceCoupons = signal<MyCouponEntry[]>(this.readFromStorage());
  /** Cupons da conta; null = ainda não carregados nesta sessão. */
  private readonly accountCoupons = signal<MyCouponEntry[] | null>(null);

  /**
   * Lista efetiva: logado, conta ∪ aparelho sem duplicar código (o
   * retrato da conta manda no status; 'source' diz de onde veio).
   */
  readonly myCoupons = computed<MyCouponEntry[]>(() => {
    const device = this.deviceCoupons();
    if (!this.auth.isAuthenticated()) {
      return device.map((coupon) => ({ ...coupon, source: 'device' as const }));
    }
    const account = this.accountCoupons();
    if (account === null) {
      return device.map((coupon) => ({ ...coupon, source: 'device' as const }));
    }
    const deviceByCode = new Map(device.map((coupon) => [coupon.code, coupon]));
    const merged: MyCouponEntry[] = account.map((coupon) => ({
      ...coupon,
      savedAt: deviceByCode.get(coupon.code)?.savedAt ?? coupon.savedAt,
      source: (deviceByCode.has(coupon.code) ? 'both' : 'account') as 'both' | 'account',
    }));
    const accountCodes = new Set(account.map((coupon) => coupon.code));
    for (const coupon of device) {
      if (!accountCodes.has(coupon.code)) merged.push({ ...coupon, source: 'device' });
    }
    return merged;
  });

  readonly count = computed(() => this.myCoupons().length);
  /**
   * Cupons ainda usáveis (pegos, não usados e dentro da validade
   * conhecida) — é a contagem do badge no header.
   */
  readonly usableCount = computed(() => {
    const now = Date.now();
    return this.myCoupons().filter(
      (coupon) =>
        coupon.status === 'claimed' && new Date(coupon.endsAt).getTime() >= now,
    ).length;
  });

  constructor() {
    // Outra aba pegou/removeu cupom: sincroniza sem recarregar.
    window.addEventListener('storage', (event) => {
      if (event.key === MY_COUPONS_KEY) this.deviceCoupons.set(this.readFromStorage());
      else if (event.key === ACCOUNT_COUPONS_KEY && this.auth.isAuthenticated()) {
        const cached = this.readAccountCache();
        if (cached) this.accountCoupons.set(cached);
      }
    });
  }

  /** Token aleatório deste aparelho (o mesmo das avaliações). */
  deviceToken(): string {
    try {
      const existing = localStorage.getItem(DEVICE_TOKEN_KEY);
      if (existing && existing.length >= 16) return existing;
      const token = this.randomToken();
      localStorage.setItem(DEVICE_TOKEN_KEY, token);
      return token;
    } catch {
      // localStorage indisponível (modo privado antigo): token de sessão.
      return this.randomToken();
    }
  }

  // ----- dono -----

  /** Campanhas do local (todas, com contadores e estado calculado). */
  listCampaigns(parkingLotId: string): Observable<CouponCampaignResponse[]> {
    return this.http.get<CouponCampaignResponse[]>(
      `${this.ownerBaseUrl}/${parkingLotId}/coupons`,
    );
  }

  createCampaign(
    parkingLotId: string,
    request: UpsertCouponCampaignRequest,
  ): Observable<CouponCampaignResponse> {
    return this.http.post<CouponCampaignResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/coupons`,
      request,
    );
  }

  updateCampaign(
    parkingLotId: string,
    campaignId: string,
    request: UpsertCouponCampaignRequest,
  ): Observable<CouponCampaignResponse> {
    return this.http.put<CouponCampaignResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/coupons/${campaignId}`,
      request,
    );
  }

  deleteCampaign(parkingLotId: string, campaignId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.ownerBaseUrl}/${parkingLotId}/coupons/${campaignId}`,
    );
  }

  /** Pausar/ativar em um toque; devolve a campanha atualizada. */
  setCampaignActive(
    parkingLotId: string,
    campaignId: string,
    isActive: boolean,
  ): Observable<CouponCampaignResponse> {
    return this.http.patch<CouponCampaignResponse>(
      `${this.ownerBaseUrl}/${parkingLotId}/coupons/${campaignId}/active`,
      { isActive },
    );
  }

  /**
   * Valida (e queima) um código apresentado no local. O resultado vem
   * sempre em 200 com status próprio — válido, já usado, expirado,
   * esgotado, não encontrado, de outro local, ainda não começou ou
   * pausado. Se o código for deste aparelho e der certo, o retrato
   * local já vira "usado".
   */
  validate(parkingLotId: string, code: string): Observable<ValidateCouponResponse> {
    const normalized = normalizeCouponCode(code);
    return this.http
      .post<ValidateCouponResponse>(
        `${this.ownerBaseUrl}/${parkingLotId}/coupons/validate`,
        { code: normalized },
      )
      .pipe(
        tap((result) => {
          if (result.status === 'redeemed' || result.status === 'alreadyUsed') {
            this.patchLocal(normalized, {
              status: 'redeemed',
              redeemedAt: result.redeemedAt ?? new Date().toISOString(),
            });
          }
        }),
      );
  }

  // ----- público -----

  /** Campanhas visíveis na página pública do local. */
  listPublic(parkingLotId: string): Observable<PublicCouponResponse[]> {
    return this.http.get<PublicCouponResponse[]>(
      `${this.publicBaseUrl}/${parkingLotId}/coupons`,
    );
  }

  /**
   * Pega o cupom para este aparelho e já salva em Meus cupons.
   * Pegar de novo devolve o mesmo código (alreadyClaimed).
   */
  claim(parkingLotId: string, campaignId: string): Observable<ClaimedCouponResponse> {
    return this.http
      .post<ClaimedCouponResponse>(
        `${this.publicBaseUrl}/${parkingLotId}/coupons/${campaignId}/claim`,
        {},
        { headers: new HttpHeaders({ 'X-Device-Token': this.deviceToken() }) },
      )
      .pipe(tap((claimed) => this.saveClaimed(claimed)));
  }

  /**
   * Confere o status no servidor e atualiza os retratos: logado, a
   * lista da conta (GET /me/coupons) + o status dos códigos só do
   * aparelho; deslogado, o status dos códigos do aparelho. Código que
   * o servidor não devolver mantém o retrato conhecido. Se uma fonte
   * falhar, aplica a outra e lança para a página avisar.
   */
  refreshStatus(): Observable<MyCouponEntry[]> {
    return from(this.refreshAll());
  }

  private async refreshAll(): Promise<MyCouponEntry[]> {
    let failed = false;
    if (this.auth.isAuthenticated()) {
      try {
        await this.loadAccountCoupons();
      } catch {
        failed = true;
      }
    }
    const accountCodes = new Set((this.accountCoupons() ?? []).map((c) => c.code));
    const deviceOnly = this.deviceCoupons().filter(
      (coupon) => !this.auth.isAuthenticated() || !accountCodes.has(coupon.code),
    );
    if (deviceOnly.length > 0) {
      try {
        const statuses = await firstValueFrom(
          this.http.post<CouponStatusResponse[]>(`${environment.apiUrl}/public/coupons/status`, {
            codes: deviceOnly.map((coupon) => coupon.code),
          }),
        );
        const byCode = new Map(statuses.map((status) => [status.code, status]));
        this.setDevice(
          this.deviceCoupons().map((coupon) => {
            const fresh = byCode.get(coupon.code);
            return fresh ? { ...coupon, ...this.snapshotOf(fresh) } : coupon;
          }),
        );
      } catch {
        failed = true;
      }
    }
    if (failed) throw new Error('coupons-refresh-failed');
    return this.myCoupons();
  }

  /**
   * Carrega os cupons da conta. Com mergeDevice (login/cadastro, ou
   * retry de migração), liga antes os pegos anônimo neste aparelho.
   * Lança em falha para quem orquestra avisar sem travar o login.
   */
  async syncAccount(mergeDevice: boolean): Promise<void> {
    if (!this.auth.isAuthenticated()) return;
    if (this.accountCoupons() === null) {
      const cached = this.readAccountCache();
      if (cached) this.accountCoupons.set(cached);
    }
    if (mergeDevice) {
      await firstValueFrom(this.account.mergeCoupons(this.deviceToken()));
    }
    await this.loadAccountCoupons();
  }

  private async loadAccountCoupons(): Promise<void> {
    const list = await firstValueFrom(this.account.listMyCoupons());
    this.setAccount(
      list.map((status) => ({
        ...this.snapshotOf(status),
        savedAt: Date.parse(status.claimedAt) || Date.now(),
      })),
    );
  }

  /** Deslogou: a conta some da tela; os do aparelho voltam a mandar. */
  clearAccount(): void {
    this.accountCoupons.set(null);
  }

  // ----- lista local (Meus cupons) -----

  /** Cupom deste aparelho para uma campanha, se já pegou. */
  findByCampaign(campaignId: string): MyCouponEntry | undefined {
    return this.myCoupons().find((coupon) => coupon.campaignId === campaignId);
  }

  /** Tira o cupom só da lista deste aparelho (não cancela no servidor). */
  removeLocal(code: string): void {
    this.setDevice(this.deviceCoupons().filter((coupon) => coupon.code !== code));
  }

  private saveClaimed(claimed: ClaimedCouponResponse): void {
    const existing = this.deviceCoupons().find((coupon) => coupon.code === claimed.code);
    const entry: MyCouponEntry = {
      ...this.snapshotOf(claimed),
      code: claimed.code,
      savedAt: existing?.savedAt ?? Date.now(),
    };
    const without = this.deviceCoupons().filter((coupon) => coupon.code !== claimed.code);
    this.setDevice([...without, entry].slice(-MAX_MY_COUPONS));
    // Logado, o claim foi com JWT: já entra também na lista da conta.
    if (this.auth.isAuthenticated()) {
      const account = this.accountCoupons() ?? [];
      this.setAccount([
        ...account.filter((coupon) => coupon.code !== claimed.code),
        entry,
      ]);
    }
  }

  private snapshotOf(source: ClaimedCouponResponse | CouponStatusResponse) {
    return {
      code: source.code,
      campaignId: source.campaignId,
      parkingLotId: source.parkingLotId,
      placeName: source.placeName,
      title: source.title,
      description: source.description ?? null,
      endsAt: source.endsAt,
      status: source.status,
      claimedAt: source.claimedAt,
      redeemedAt: source.redeemedAt ?? null,
    };
  }

  private patchLocal(code: string, patch: Partial<MyCouponEntry>): void {
    if (this.deviceCoupons().some((coupon) => coupon.code === code)) {
      this.setDevice(
        this.deviceCoupons().map((coupon) =>
          coupon.code === code ? { ...coupon, ...patch } : coupon,
        ),
      );
    }
    if (this.accountCoupons()?.some((coupon) => coupon.code === code)) {
      this.setAccount(
        this.accountCoupons()!.map((coupon) =>
          coupon.code === code ? { ...coupon, ...patch } : coupon,
        ),
      );
    }
  }

  private setDevice(coupons: MyCouponEntry[]): void {
    this.deviceCoupons.set(coupons);
    try {
      localStorage.setItem(MY_COUPONS_KEY, JSON.stringify(coupons));
    } catch {
      // localStorage indisponível: vale só nesta sessão.
    }
  }

  private readFromStorage(): MyCouponEntry[] {
    try {
      const raw = localStorage.getItem(MY_COUPONS_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parseCouponEntries(parsed);
    } catch {
      return [];
    }
  }

  private setAccount(coupons: MyCouponEntry[]): void {
    const seen = new Set<string>();
    const deduped = coupons
      .filter((coupon) => {
        if (seen.has(coupon.code)) return false;
        seen.add(coupon.code);
        return true;
      })
      .slice(-MAX_MY_COUPONS);
    this.accountCoupons.set(deduped);
    const userId = this.auth.user()?.id;
    try {
      if (userId) {
        localStorage.setItem(
          ACCOUNT_COUPONS_KEY,
          JSON.stringify({ userId, entries: deduped }),
        );
      }
    } catch {
      // Sem localStorage: retrato só em memória.
    }
  }

  private readAccountCache(): MyCouponEntry[] | null {
    const userId = this.auth.user()?.id;
    if (!userId) return null;
    try {
      const parsed = JSON.parse(localStorage.getItem(ACCOUNT_COUPONS_KEY) ?? 'null') as {
        userId?: string;
        entries?: unknown;
      } | null;
      if (!parsed || parsed.userId !== userId || !Array.isArray(parsed.entries)) return null;
      return parseCouponEntries(parsed.entries);
    } catch {
      return null;
    }
  }

  private randomToken(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
}

/** Valida/deduplica retratos de cupom vindos do localStorage. */
function parseCouponEntries(parsed: unknown[]): MyCouponEntry[] {
  const seen = new Set<string>();
  const entries: MyCouponEntry[] = [];
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue;
    const entry = item as Partial<MyCouponEntry>;
    if (
      typeof entry.code !== 'string' ||
      !entry.code ||
      seen.has(entry.code) ||
      typeof entry.campaignId !== 'string' ||
      typeof entry.parkingLotId !== 'string' ||
      typeof entry.title !== 'string' ||
      typeof entry.endsAt !== 'string'
    ) {
      continue;
    }
    seen.add(entry.code);
    entries.push({
      code: entry.code,
      campaignId: entry.campaignId,
      parkingLotId: entry.parkingLotId,
      placeName: typeof entry.placeName === 'string' ? entry.placeName : '',
      title: entry.title,
      description: typeof entry.description === 'string' ? entry.description : null,
      endsAt: entry.endsAt,
      status:
        entry.status === 'redeemed' || entry.status === 'expired'
          ? entry.status
          : 'claimed',
      claimedAt: typeof entry.claimedAt === 'string' ? entry.claimedAt : '',
      redeemedAt: typeof entry.redeemedAt === 'string' ? entry.redeemedAt : null,
      savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : 0,
    });
  }
  return entries.slice(-MAX_MY_COUPONS);
}
