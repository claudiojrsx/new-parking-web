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
import { AccountSyncService } from '../../core/account-sync.service';
import { apiErrorMessage } from '../../core/api-error';
import { CouponsService } from '../../core/coupons.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import {
  CouponCampaignResponse,
  ParkingLotResponse,
  UpsertCouponCampaignRequest,
  ValidateCouponResponse,
} from '../../shared/models';
import {
  campaignStatusClass,
  campaignStatusLabel,
  couponDateTimeLabel,
  normalizeCouponCode,
} from '../../shared/coupons';
import { PlanLock } from '../../shared/plan-lock';
import { PlaceTypeBadge, placeTypeMeta } from '../../shared/place-type';
import { pointsLabel } from '../../shared/points';

type EditorState = 'loading' | 'ready' | 'not-found' | 'error';

/** BarcodeDetector nativo (Chrome/Android): tipagem mínima local. */
interface DetectedBarcode {
  rawValue?: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

/**
 * Editor de cupons do dono (/meus-locais/:id/cupons), para qualquer
 * tipo de local: campanhas com contadores (pegos/usados/restantes),
 * criar/editar (título, regras, início opcional, fim, limite opcional
 * e custo em pontos opcional — preenchido vira recompensa de
 * fidelidade, que só quem tem conta e saldo troca),
 * pausar/ativar em um toque e excluir com confirmação.
 *
 * No topo fica a validação do balcão: digitar o código (ou ler o QR
 * com a câmera quando o navegador tem BarcodeDetector nativo — sem
 * lib pesada; sem suporte, só digitar) e o resultado sai grande e
 * colorido por status. Validar com sucesso atualiza os contadores.
 */
@Component({
  selector: 'app-coupon-editor',
  imports: [FormsModule, RouterLink, PlaceTypeBadge, PlanLock],
  templateUrl: './coupon-editor.html',
  styleUrl: './coupon-editor.css',
})
export class CouponEditor implements OnInit, OnDestroy {
  private readonly accountSync = inject(AccountSyncService);
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly couponsService = inject(CouponsService);
  private readonly route = inject(ActivatedRoute);

  private readonly formEl = viewChild<ElementRef<HTMLElement>>('couponForm');
  private readonly videoEl = viewChild<ElementRef<HTMLVideoElement>>('scanVideo');
  private feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private scanStream: MediaStream | null = null;
  private scanTimer: ReturnType<typeof setTimeout> | null = null;

  readonly state = signal<EditorState>('loading');
  readonly lot = signal<ParkingLotResponse | null>(null);
  readonly campaigns = signal<CouponCampaignResponse[]>([]);
  readonly error = signal<string | null>(null);
  readonly feedback = signal<string | null>(null);
  /** Chaves de operações em andamento (campaign:{id}). */
  readonly busy = signal<ReadonlySet<string>>(new Set());

  readonly typeLabel = computed(() => placeTypeMeta(this.lot()?.type).label);
  /**
   * Cadeados de plano (planFeatures do /me): cupons são do Plus para
   * cima; recompensa com custo em pontos é do Pro para cima. Travado
   * não cria/edita/ativa campanha nova, mas a lista existente continua
   * visível e validar no balcão, pausar e excluir seguem liberados
   * (cupom já criado vale até expirar). Se o servidor recusar mesmo
   * assim (403), a mensagem pt-BR dele aparece no erro da tela.
   */
  readonly couponsLocked = computed(() => this.accountSync.isPlanLocked('coupons'));
  readonly pointsLocked = computed(() => this.accountSync.isPlanLocked('points'));
  /** Ativas primeiro, depois agendadas/pausadas, expiradas/esgotadas por último. */
  readonly sortedCampaigns = computed<CouponCampaignResponse[]>(() => {
    const order = { active: 0, scheduled: 1, paused: 2, exhausted: 3, expired: 4 };
    return [...this.campaigns()].sort(
      (a, b) =>
        order[a.status] - order[b.status] ||
        new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime(),
    );
  });
  readonly activeCount = computed(
    () => this.campaigns().filter((campaign) => campaign.status === 'active').length,
  );
  readonly totalClaimed = computed(() =>
    this.campaigns().reduce((sum, campaign) => sum + campaign.claimedCount, 0),
  );
  readonly totalRedeemed = computed(() =>
    this.campaigns().reduce((sum, campaign) => sum + campaign.redeemedCount, 0),
  );

  readonly confirmDeleteId = signal<string | null>(null);

  // Formulário (criar/editar campanha)
  readonly formOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly formTitle = signal('');
  readonly formDescription = signal('');
  /** datetime-local; vazio = começa já. */
  readonly formStartsAt = signal('');
  /** datetime-local; obrigatório. */
  readonly formEndsAt = signal('');
  /** Texto do campo limite; vazio = sem limite. */
  readonly formUsageLimit = signal('');
  /** Texto do custo em pontos; vazio = cupom normal (sem fidelidade). */
  readonly formPointsCost = signal('');
  readonly formIsActive = signal(true);
  readonly formError = signal<string | null>(null);
  readonly formSaving = signal(false);

  // Validação no balcão
  readonly validateCode = signal('');
  readonly validating = signal(false);
  readonly validateResult = signal<ValidateCouponResponse | null>(null);
  readonly validateError = signal<string | null>(null);
  /** Código que gerou o resultado exibido (para mostrar junto). */
  readonly validatedCode = signal('');

  // Leitura de QR pela câmera (BarcodeDetector nativo, se houver)
  readonly scanSupported =
    typeof window !== 'undefined' &&
    'BarcodeDetector' in window &&
    !!navigator.mediaDevices?.getUserMedia;
  readonly scanning = signal(false);
  readonly scanError = signal<string | null>(null);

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
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.stopScan();
  }

  retry(): void {
    this.load();
  }

  isBusy(key: string): boolean {
    return this.busy().has(key);
  }

  statusLabel(campaign: CouponCampaignResponse): string {
    return campaignStatusLabel(campaign.status);
  }

  statusClass(campaign: CouponCampaignResponse): string {
    return campaignStatusClass(campaign.status);
  }

  dateTimeLabel(iso: string | null): string {
    return couponDateTimeLabel(iso);
  }

  /** Selo da lista: "Recompensa · 30 pontos" (só campanha de fidelidade). */
  rewardLabel(campaign: CouponCampaignResponse): string | null {
    return campaign.pointsCost && campaign.pointsCost > 0
      ? `Recompensa · ${pointsLabel(campaign.pointsCost)}`
      : null;
  }

  /** Percentual pego do limite (barra de progresso); null sem limite. */
  claimedPercent(campaign: CouponCampaignResponse): number | null {
    if (!campaign.usageLimit || campaign.usageLimit <= 0) return null;
    return Math.min(100, Math.round((campaign.claimedCount / campaign.usageLimit) * 100));
  }

  // ----- carregamento -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.getById(this.lotId).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        this.couponsService.listCampaigns(this.lotId).subscribe({
          next: (campaigns) => {
            this.campaigns.set(campaigns);
            this.state.set('ready');
          },
          error: (err: unknown) => {
            this.state.set('error');
            this.error.set(apiErrorMessage(err, 'Não foi possível carregar os cupons agora.'));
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

  /** Recarrega só as campanhas (contadores) sem piscar a tela. */
  private refreshCampaigns(): void {
    this.couponsService.listCampaigns(this.lotId).subscribe({
      next: (campaigns) => this.campaigns.set(campaigns),
      error: () => undefined,
    });
  }

  // ----- formulário -----

  openNew(): void {
    if (this.couponsLocked()) return;
    this.editingId.set(null);
    this.formTitle.set('');
    this.formDescription.set('');
    this.formStartsAt.set('');
    // Sugestão: vale por 30 dias, até o fim do dia. Dá para ajustar.
    const end = new Date();
    end.setDate(end.getDate() + 30);
    end.setHours(23, 59, 0, 0);
    this.formEndsAt.set(toDateTimeLocal(end));
    this.formUsageLimit.set('');
    this.formPointsCost.set('');
    this.formIsActive.set(true);
    this.formError.set(null);
    this.confirmDeleteId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  openEdit(campaign: CouponCampaignResponse): void {
    if (this.couponsLocked()) return;
    this.editingId.set(campaign.id);
    this.formTitle.set(campaign.title);
    this.formDescription.set(campaign.description ?? '');
    this.formStartsAt.set(
      campaign.startsAt ? toDateTimeLocal(new Date(campaign.startsAt)) : '',
    );
    this.formEndsAt.set(toDateTimeLocal(new Date(campaign.endsAt)));
    this.formUsageLimit.set(
      campaign.usageLimit !== null ? String(campaign.usageLimit) : '',
    );
    this.formPointsCost.set(
      campaign.pointsCost !== null && campaign.pointsCost !== undefined
        ? String(campaign.pointsCost)
        : '',
    );
    this.formIsActive.set(campaign.isActive);
    this.formError.set(null);
    this.confirmDeleteId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.editingId.set(null);
    this.formError.set(null);
  }

  save(): void {
    if (this.formSaving()) return;
    const title = this.formTitle().trim();
    if (!title) {
      this.formError.set('Dê um título ao cupom (ex.: 20% na primeira hora, Chopp em dobro).');
      return;
    }
    const endsAt = fromDateTimeLocal(this.formEndsAt());
    if (!endsAt) {
      this.formError.set('Informe até quando o cupom vale.');
      return;
    }
    const startsAt = this.formStartsAt() ? fromDateTimeLocal(this.formStartsAt()) : null;
    if (this.formStartsAt() && !startsAt) {
      this.formError.set('A data de início não é válida.');
      return;
    }
    if (startsAt && startsAt.getTime() >= endsAt.getTime()) {
      this.formError.set('O início precisa ser antes do fim da validade.');
      return;
    }
    if (!this.editingId() && endsAt.getTime() <= Date.now()) {
      this.formError.set('A validade já passou — escolha uma data futura.');
      return;
    }
    let usageLimit: number | null = null;
    const limitText = String(this.formUsageLimit() ?? '').trim();
    if (limitText) {
      const parsed = Number(limitText);
      if (!Number.isInteger(parsed) || parsed < 1) {
        this.formError.set('O limite precisa ser um número inteiro a partir de 1 — ou deixe vazio para sem limite.');
        return;
      }
      usageLimit = parsed;
    }
    let pointsCost: number | null = null;
    const pointsText = String(this.formPointsCost() ?? '').trim();
    if (pointsText) {
      const parsed = Number(pointsText);
      if (!Number.isInteger(parsed) || parsed < 10 || parsed > 10000) {
        this.formError.set(
          'O custo em pontos precisa ser um número inteiro entre 10 e 10.000 — ou deixe vazio para cupom normal.',
        );
        return;
      }
      pointsCost = parsed;
    }

    const request: UpsertCouponCampaignRequest = {
      title,
      description: this.formDescription().trim() || null,
      startsAt: startsAt ? startsAt.toISOString() : null,
      endsAt: endsAt.toISOString(),
      usageLimit,
      pointsCost,
      isActive: this.formIsActive(),
    };
    const editingId = this.editingId();

    this.formSaving.set(true);
    this.formError.set(null);
    this.error.set(null);
    const call = editingId
      ? this.couponsService.updateCampaign(this.lotId, editingId, request)
      : this.couponsService.createCampaign(this.lotId, request);
    call.subscribe({
      next: (saved) => {
        this.upsertCampaign(saved);
        this.formSaving.set(false);
        this.closeForm();
        this.showFeedback(
          saved.status === 'active'
            ? `“${saved.title}” está valendo na página do local.`
            : editingId
              ? `“${saved.title}” atualizada (${campaignStatusLabel(saved.status).toLowerCase()}).`
              : `“${saved.title}” criada (${campaignStatusLabel(saved.status).toLowerCase()}).`,
        );
      },
      error: (err: unknown) => {
        this.formSaving.set(false);
        // O formulário fica aberto com tudo o que foi digitado.
        this.formError.set(
          apiErrorMessage(err, 'Não foi possível salvar o cupom. Confira e tente de novo.'),
        );
      },
    });
  }

  // ----- lista: pausar/ativar e excluir -----

  /** Um toque pausa ou reativa a campanha. */
  toggleActive(campaign: CouponCampaignResponse): void {
    const key = `campaign:${campaign.id}`;
    if (this.isBusy(key)) return;
    const nextActive = !campaign.isActive;
    this.setBusy(key, true);
    this.error.set(null);
    this.couponsService.setCampaignActive(this.lotId, campaign.id, nextActive).subscribe({
      next: (updated) => {
        this.upsertCampaign(updated);
        this.setBusy(key, false);
        this.showFeedback(
          nextActive
            ? `“${campaign.title}” ativada.`
            : `“${campaign.title}” pausada — ninguém pega cupom novo por enquanto.`,
        );
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(
          apiErrorMessage(err, 'Não foi possível mudar o estado da campanha.'),
        );
      },
    });
  }

  askDelete(id: string): void {
    this.confirmDeleteId.set(id);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  deleteCampaign(campaign: CouponCampaignResponse): void {
    const key = `campaign:${campaign.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.error.set(null);
    this.couponsService.deleteCampaign(this.lotId, campaign.id).subscribe({
      next: () => {
        this.campaigns.update((campaigns) =>
          campaigns.filter((current) => current.id !== campaign.id),
        );
        if (this.editingId() === campaign.id) this.closeForm();
        this.confirmDeleteId.set(null);
        this.setBusy(key, false);
        this.showFeedback(`“${campaign.title}” excluída.`);
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível excluir a campanha.'));
      },
    });
  }

  // ----- validar cupom no balcão -----

  onValidateCodeInput(value: string): void {
    this.validateCode.set(value);
    // Digitou outro código: o resultado anterior não vale mais.
    this.validateResult.set(null);
    this.validateError.set(null);
  }

  validate(): void {
    const code = normalizeCouponCode(this.validateCode());
    if (!code || this.validating()) return;
    this.validating.set(true);
    this.validateResult.set(null);
    this.validateError.set(null);
    this.couponsService.validate(this.lotId, code).subscribe({
      next: (result) => {
        this.validating.set(false);
        this.validateResult.set(result);
        this.validatedCode.set(code);
        // Código queimado: limpa o campo para o próximo cliente e
        // atualiza os contadores das campanhas.
        if (result.status === 'redeemed') {
          this.validateCode.set('');
          this.refreshCampaigns();
        }
      },
      error: (err: unknown) => {
        this.validating.set(false);
        this.validateError.set(
          apiErrorMessage(err, 'Não foi possível validar agora. Confira a conexão e tente de novo.'),
        );
      },
    });
  }

  /** Título grande do resultado, por status. */
  validateHeadline(result: ValidateCouponResponse): string {
    switch (result.status) {
      case 'redeemed':
        return 'Cupom válido — benefício liberado';
      case 'alreadyUsed':
        return 'Este cupom já foi usado';
      case 'expired':
        return 'Cupom expirado';
      case 'exhausted':
        return 'Campanha esgotada';
      case 'notFound':
        return 'Código não encontrado';
      case 'wrongPlace':
        return 'Cupom de outro local';
      case 'notStarted':
        return 'Campanha ainda não começou';
      case 'paused':
        return 'Campanha pausada';
    }
  }

  /** Cor do painel de resultado: verde, âmbar ou vermelho. */
  validateClass(result: ValidateCouponResponse): string {
    switch (result.status) {
      case 'redeemed':
        return 'is-valid';
      case 'alreadyUsed':
      case 'exhausted':
      case 'notStarted':
      case 'paused':
        return 'is-warning';
      default:
        return 'is-invalid';
    }
  }

  // ----- leitura de QR com a câmera (BarcodeDetector nativo) -----

  async startScan(): Promise<void> {
    if (!this.scanSupported || this.scanning()) return;
    this.scanError.set(null);
    this.validateResult.set(null);
    this.validateError.set(null);
    try {
      this.scanStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
    } catch {
      this.scanError.set(
        'Não consegui abrir a câmera (permissão negada?). Digite o código do cupom.',
      );
      return;
    }
    this.scanning.set(true);
    // O <video> entra no DOM com o signal; espera um tick para ligar.
    setTimeout(() => void this.runScanLoop(), 60);
  }

  stopScan(): void {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanTimer = null;
    this.scanStream?.getTracks().forEach((track) => track.stop());
    this.scanStream = null;
    this.scanning.set(false);
  }

  private async runScanLoop(): Promise<void> {
    const video = this.videoEl()?.nativeElement;
    const stream = this.scanStream;
    if (!video || !stream) {
      this.stopScan();
      return;
    }
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      // Alguns navegadores exigem gesto; o botão já foi o gesto.
    }
    const Detector = (
      window as unknown as { BarcodeDetector: BarcodeDetectorCtor }
    ).BarcodeDetector;
    let detector: BarcodeDetectorLike;
    try {
      detector = new Detector({ formats: ['qr_code'] });
    } catch {
      detector = new Detector();
    }

    const tick = async (): Promise<void> => {
      if (!this.scanning() || !this.scanStream) return;
      try {
        const codes = await detector.detect(video);
        const raw = codes.find((code) => code.rawValue)?.rawValue;
        if (raw) {
          const code = normalizeCouponCode(raw);
          this.stopScan();
          this.validateCode.set(code);
          this.validate();
          return;
        }
      } catch {
        // Frame ilegível: tenta o próximo.
      }
      this.scanTimer = setTimeout(() => void tick(), 220);
    };
    void tick();
  }

  // ----- estado local -----

  private upsertCampaign(campaign: CouponCampaignResponse): void {
    this.campaigns.update((campaigns) => {
      const without = campaigns.filter((current) => current.id !== campaign.id);
      return [...without, campaign];
    });
  }

  private setBusy(key: string, busy: boolean): void {
    this.busy.update((keys) => {
      const next = new Set(keys);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  private showFeedback(message: string): void {
    this.feedback.set(message);
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => this.feedback.set(null), 4200);
  }

  private scrollToForm(): void {
    setTimeout(() => {
      try {
        this.formEl()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
        // Rolagem é conforto, não requisito.
      }
    }, 30);
  }
}

/** Date -> "yyyy-MM-ddTHH:mm" local, formato do input datetime-local. */
function toDateTimeLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** Valor do datetime-local (hora local do aparelho) -> Date; null se inválido. */
function fromDateTimeLocal(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
