import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { AccountInviteService } from '../../core/account-invite.service';
import { AuthService } from '../../core/auth.service';
import { CouponsService, MyCouponEntry } from '../../core/coupons.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import { PointsService } from '../../core/points.service';
import { PublicCouponResponse } from '../../shared/models';
import {
  CouponQr,
  campaignStatusLabel,
  couponDateLabel,
  myCouponStatusLabel,
} from '../../shared/coupons';
import { STAR_ICON_PATH, pointsLabel } from '../../shared/points';

type CouponSectionState = 'hidden' | 'loading' | 'ready' | 'error';

/**
 * Seção "Cupons" do detalhe público: campanhas do local com validade,
 * restantes e botão Pegar cupom. Pegar salva no aparelho (Meus cupons)
 * e mostra o código grande + QR para apresentar no local; quem já
 * pegou vê o próprio código/status direto no card.
 *
 * Pegar logado liga o cupom à conta (JWT no claim); pegar anônimo
 * mostra um convite discreto para criar conta e não perder — sem
 * bloquear nada. Campanha com pointsCost > 0 é recompensa de
 * fidelidade: selo "X pontos", anônimo vê "Entre para trocar"
 * (login com retorno para cá), logado sem saldo vê quantos faltam e
 * com saldo troca pelo mesmo claim (o servidor debita os pontos).
 * Sem campanha, a seção some (não polui o detalhe).
 * O dono logado no
 * próprio local não pega cupom: vê o aviso e o atalho para o editor
 * (inclusive sem campanha, para criar a primeira). A posse é conferida
 * pela lista de locais dele, como nas métricas.
 */
@Component({
  selector: 'app-coupon-section',
  imports: [RouterLink, CouponQr],
  templateUrl: './coupon-section.html',
  styleUrl: './coupon-section.css',
})
export class CouponSection implements OnInit {
  private readonly couponsService = inject(CouponsService);
  private readonly points = inject(PointsService);
  private readonly auth = inject(AuthService);
  private readonly invite = inject(AccountInviteService);
  private readonly router = inject(Router);
  readonly isAuthenticated = this.auth.isAuthenticated;
  /** Saldo de pontos conhecido; null = ainda não carregou/falhou. */
  readonly pointsBalance = this.points.balance;
  protected readonly starPath = STAR_ICON_PATH;
  /** Volta para este local depois de criar a conta pelo convite. */
  readonly returnUrl = this.router.url.split('?')[0];
  private readonly parkingLots = inject(ParkingLotsService);

  readonly lotId = input.required<string>();
  /** Do DTO do detalhe; true = promete cupom (erro vira aviso com retry). */
  readonly hasCoupon = input<boolean | undefined>(undefined);

  readonly state = signal<CouponSectionState>('hidden');
  readonly campaigns = signal<PublicCouponResponse[]>([]);
  readonly isOwner = signal(false);
  /** Campanhas com claim em andamento. */
  readonly claimingIds = signal<ReadonlySet<string>>(new Set());
  /** Erro do último claim, por campanha. */
  readonly claimErrors = signal<ReadonlyMap<string, string>>(new Map());
  /** Campanhas pegadas agora nesta visita (mostra o "salvo" no card). */
  readonly justClaimedIds = signal<ReadonlySet<string>>(new Set());
  readonly copiedCode = signal<string | null>(null);
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  /** Meus cupons deste local, por campanha (reativo ao serviço). */
  readonly mineByCampaign = computed(() => {
    const map = new Map<string, MyCouponEntry>();
    for (const coupon of this.couponsService.myCoupons()) {
      if (coupon.parkingLotId === this.lotId()) map.set(coupon.campaignId, coupon);
    }
    return map;
  });

  ngOnInit(): void {
    this.checkOwnership();
    // Saldo para o estado das recompensas (teto no serviço).
    if (this.isAuthenticated()) this.points.refreshBalance();
    this.load();
  }

  retry(): void {
    this.load();
  }

  mine(campaign: PublicCouponResponse): MyCouponEntry | undefined {
    return this.mineByCampaign().get(campaign.id);
  }

  isClaiming(campaignId: string): boolean {
    return this.claimingIds().has(campaignId);
  }

  claimError(campaignId: string): string | undefined {
    return this.claimErrors().get(campaignId);
  }

  justClaimed(campaignId: string): boolean {
    return this.justClaimedIds().has(campaignId);
  }

  statusLabel(campaign: PublicCouponResponse): string {
    return campaignStatusLabel(campaign.status);
  }

  myStatusLabel(entry: MyCouponEntry): string {
    return myCouponStatusLabel(entry.status);
  }

  validityLabel(campaign: PublicCouponResponse): string {
    return couponDateLabel(campaign.endsAt);
  }

  /** Campanha-recompensa de fidelidade (pointsCost > 0). */
  isReward(campaign: PublicCouponResponse): boolean {
    return (campaign.pointsCost ?? 0) > 0;
  }

  /** "30 pontos" do selo/botão da recompensa. */
  rewardCostLabel(campaign: PublicCouponResponse): string {
    return pointsLabel(campaign.pointsCost ?? 0);
  }

  /**
   * Quantos pontos faltam para trocar; null = saldo ainda desconhecido
   * (o botão de trocar fica e o servidor decide, com mensagem exata).
   */
  rewardMissing(campaign: PublicCouponResponse): number | null {
    const balance = this.pointsBalance();
    if (balance === null) return null;
    return Math.max(0, (campaign.pointsCost ?? 0) - balance);
  }

  rewardMissingLabel(campaign: PublicCouponResponse): string {
    return pointsLabel(this.rewardMissing(campaign) ?? 0);
  }

  pointsBalanceLabel(): string {
    return pointsLabel(this.pointsBalance() ?? 0);
  }

  claim(campaign: PublicCouponResponse): void {
    if (this.isOwner() || this.isClaiming(campaign.id)) return;
    this.setClaiming(campaign.id, true);
    this.setClaimError(campaign.id, null);
    this.couponsService.claim(this.lotId(), campaign.id).subscribe({
      next: () => {
        this.setClaiming(campaign.id, false);
        this.justClaimedIds.update((ids) => new Set(ids).add(campaign.id));
        // Momento de valor: convite suave (deslogado; o serviço filtra).
        this.invite.maybe('coupon');
        // Troca debitou pontos: saldo do menu/detalhe acompanha.
        if (this.isReward(campaign)) this.points.refreshBalance(true);
        // Restantes mudaram: recarrega a lista pública em silêncio.
        this.load(true);
      },
      error: (err: unknown) => {
        this.setClaiming(campaign.id, false);
        this.setClaimError(
          campaign.id,
          apiErrorMessage(
            err,
            this.isReward(campaign)
              ? 'Não foi possível trocar agora. Tente de novo.'
              : 'Não foi possível pegar o cupom agora. Tente de novo.',
          ),
        );
        // Saldo pode ter mudado em outro aparelho: confere de novo.
        if (this.isReward(campaign) && this.isAuthenticated()) {
          this.points.refreshBalance(true);
        }
        // Pode ter esgotado/pausado no meio: mostra o estado atual.
        this.load(true);
      },
    });
  }

  async copyCode(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      window.prompt('Copie o código do cupom:', code);
      return;
    }
    this.copiedCode.set(code);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copiedCode.set(null), 2500);
  }

  private load(silent = false): void {
    if (!silent && this.hasCoupon()) this.state.set('loading');
    this.couponsService.listPublic(this.lotId()).subscribe({
      next: (campaigns) => {
        this.campaigns.set(campaigns);
        this.state.set(campaigns.length > 0 || this.isOwner() ? 'ready' : 'hidden');
      },
      error: () => {
        // Sem promessa de cupom no DTO, erro some em silêncio; com
        // promessa (hasCoupon) ou sendo o dono, aviso discreto + retry.
        if (this.hasCoupon() || this.isOwner()) {
          if (!silent) this.state.set('error');
        } else {
          this.state.set('hidden');
        }
      },
    });
  }

  private checkOwnership(): void {
    if (!this.auth.isAuthenticated()) return;
    this.parkingLots.listMine().subscribe({
      next: (lots) => {
        if (lots.some((lot) => lot.id === this.lotId())) {
          this.isOwner.set(true);
          // Dono vê a seção mesmo sem campanha (atalho para criar).
          if (this.state() === 'hidden') this.state.set('ready');
        }
      },
      error: () => undefined,
    });
  }

  private setClaiming(campaignId: string, claiming: boolean): void {
    this.claimingIds.update((ids) => {
      const next = new Set(ids);
      if (claiming) next.add(campaignId);
      else next.delete(campaignId);
      return next;
    });
  }

  private setClaimError(campaignId: string, message: string | null): void {
    this.claimErrors.update((errors) => {
      const next = new Map(errors);
      if (message) next.set(campaignId, message);
      else next.delete(campaignId);
      return next;
    });
  }
}
