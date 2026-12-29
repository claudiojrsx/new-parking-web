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
import { CamerasService } from '../../core/cameras.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import {
  CameraKind,
  ParkingLotCameraResponse,
  ParkingLotResponse,
  UpsertCameraRequest,
} from '../../shared/models';
import {
  LiveBadge,
  MAX_CAMERAS_PER_LOT,
  cameraKindLabel,
  detectCameraKind,
  streamUrlError,
} from '../../shared/cameras';
import { CameraPlayer } from '../../shared/camera-player';
import { PlanLock } from '../../shared/plan-lock';
import { PlaceTypeBadge, placeTypeMeta } from '../../shared/place-type';

type EditorState = 'loading' | 'ready' | 'not-found' | 'error';
type FormKind = 'auto' | CameraKind;

/** Aceite obrigatório para exibir a câmera publicamente. */
export const CAMERA_CONSENT_TEXT =
  'Confirmo que tenho direito de exibir estas imagens e que avisei no local que há transmissão ao vivo.';

/**
 * Editor de câmeras do dono (/meus-locais/:id/cameras), para qualquer
 * tipo de local: até 4 câmeras (contador no topo), adicionar/editar/
 * remover (com confirmação), reordenar com setas e ligar/desligar a
 * exibição pública em um toque na lista.
 *
 * Tornar pública exige o aceite (checkbox com o texto de
 * CAMERA_CONSENT_TEXT): no formulário ele aparece ao marcar "Pública"
 * e sem marcar não salva como pública; no toque rápido da lista, se a
 * câmera nunca teve aceite, abre a confirmação com o mesmo checkbox.
 * A API valida de novo e o erro dela é exibido sem perder o digitado.
 *
 * O formulário tem prévia/teste com o mesmo player do detalhe público
 * e o aviso de segurança: só URL HTTPS de streaming (HLS/snapshot),
 * nunca a câmera/RTSP direto.
 */
@Component({
  selector: 'app-camera-editor',
  imports: [FormsModule, RouterLink, PlaceTypeBadge, LiveBadge, CameraPlayer, PlanLock],
  templateUrl: './camera-editor.html',
  styleUrl: './camera-editor.css',
})
export class CameraEditor implements OnInit, OnDestroy {
  private readonly accountSync = inject(AccountSyncService);
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly camerasService = inject(CamerasService);
  private readonly route = inject(ActivatedRoute);

  private readonly formEl = viewChild<ElementRef<HTMLElement>>('cameraForm');
  private feedbackTimer: ReturnType<typeof setTimeout> | null = null;

  readonly consentText = CAMERA_CONSENT_TEXT;
  readonly maxCameras = MAX_CAMERAS_PER_LOT;

  readonly state = signal<EditorState>('loading');
  readonly lot = signal<ParkingLotResponse | null>(null);
  readonly cameras = signal<ParkingLotCameraResponse[]>([]);
  readonly error = signal<string | null>(null);
  readonly feedback = signal<string | null>(null);
  /** Chaves de operações em andamento (camera:{id}, order...). */
  readonly busy = signal<ReadonlySet<string>>(new Set());

  readonly typeLabel = computed(() => placeTypeMeta(this.lot()?.type).label);
  readonly sortedCameras = computed<ParkingLotCameraResponse[]>(() =>
    [...this.cameras()].sort((a, b) => a.sortOrder - b.sortOrder),
  );
  readonly publicCount = computed(
    () => this.cameras().filter((camera) => camera.isPublic).length,
  );
  readonly atCap = computed(() => this.cameras().length >= MAX_CAMERAS_PER_LOT);
  /**
   * Cadeado de plano: câmeras são do Pro para cima. Travado não
   * adiciona/edita nem torna pública, mas as câmeras existentes
   * continuam visíveis aqui e ocultar/remover/reordenar seguem
   * liberados. 403 do servidor mostra a mensagem pt-BR dele.
   */
  readonly camerasLocked = computed(() => this.accountSync.isPlanLocked('cameras'));

  // Confirmações inline da lista
  readonly confirmDeleteId = signal<string | null>(null);
  /** Câmera aguardando o aceite para virar pública pelo toque rápido. */
  readonly consentPromptId = signal<string | null>(null);
  readonly consentPromptChecked = signal(false);
  readonly consentPromptError = signal<string | null>(null);

  // Formulário (adicionar/editar)
  readonly formOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly formName = signal('');
  readonly formUrl = signal('');
  readonly formKind = signal<FormKind>('auto');
  readonly formPublic = signal(false);
  readonly formConsent = signal(false);
  readonly formError = signal<string | null>(null);
  readonly formSaving = signal(false);
  /** Prévia/teste montada a partir do formulário (null = fechada). */
  readonly preview = signal<{ name: string; streamUrl: string; kind: CameraKind } | null>(null);
  readonly previewAssumedKind = signal(false);

  /** Tipo detectado pela URL digitada; null = não deu para saber. */
  readonly detectedKind = computed(() => detectCameraKind(this.formUrl()));
  /** Tipo que vai para a API/prévia; null = omitir e deixar a API detectar. */
  readonly resolvedKind = computed<CameraKind | null>(() => {
    const kind = this.formKind();
    return kind === 'auto' ? this.detectedKind() : kind;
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
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
  }

  retry(): void {
    this.load();
  }

  kindLabel(kind: CameraKind): string {
    return cameraKindLabel(kind);
  }

  isBusy(key: string): boolean {
    return this.busy().has(key);
  }

  consentDateLabel(isoDate: string): string {
    return new Date(isoDate).toLocaleDateString('pt-BR');
  }

  // ----- carregamento -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.getById(this.lotId).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        this.camerasService.list(this.lotId).subscribe({
          next: (cameras) => {
            this.cameras.set(cameras);
            this.state.set('ready');
          },
          error: (err: unknown) => {
            this.state.set('error');
            this.error.set(apiErrorMessage(err, 'Não foi possível carregar as câmeras agora.'));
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

  // ----- formulário -----

  openNew(): void {
    if (this.camerasLocked() || this.atCap()) return;
    this.editingId.set(null);
    this.formName.set('');
    this.formUrl.set('');
    this.formKind.set('auto');
    // Nasce privada: publicar é um passo consciente, com o aceite.
    this.formPublic.set(false);
    this.formConsent.set(false);
    this.formError.set(null);
    this.preview.set(null);
    this.confirmDeleteId.set(null);
    this.consentPromptId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  openEdit(camera: ParkingLotCameraResponse): void {
    if (this.camerasLocked()) return;
    this.editingId.set(camera.id);
    this.formName.set(camera.name);
    this.formUrl.set(camera.streamUrl);
    // Se a URL já diz o tipo, "Automático" representa a câmera fielmente.
    this.formKind.set(detectCameraKind(camera.streamUrl) === camera.kind ? 'auto' : camera.kind);
    this.formPublic.set(camera.isPublic);
    this.formConsent.set(camera.isPublic && camera.consentAcceptedAt !== null);
    this.formError.set(null);
    this.preview.set(null);
    this.confirmDeleteId.set(null);
    this.consentPromptId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.editingId.set(null);
    this.formError.set(null);
    this.preview.set(null);
  }

  onUrlChange(value: string): void {
    this.formUrl.set(value);
    // A prévia era da URL anterior: fecha para não testar a errada.
    this.preview.set(null);
  }

  setFormPublic(isPublic: boolean): void {
    this.formPublic.set(isPublic);
    if (isPublic) this.formError.set(null);
  }

  /** Monta a prévia com o que está no formulário, antes de salvar. */
  testPreview(): void {
    const urlError = streamUrlError(this.formUrl());
    if (urlError) {
      this.formError.set(urlError);
      return;
    }
    this.formError.set(null);
    const kind = this.resolvedKind();
    this.previewAssumedKind.set(kind === null);
    this.preview.set({
      name: this.formName().trim() || 'Prévia da câmera',
      streamUrl: this.formUrl().trim(),
      kind: kind ?? 'hls',
    });
  }

  closePreview(): void {
    this.preview.set(null);
  }

  save(): void {
    if (this.formSaving()) return;
    const name = this.formName().trim();
    if (!name) {
      this.formError.set('Dê um nome à câmera (ex.: Entrada, Salão, Vista da praia).');
      return;
    }
    const urlError = streamUrlError(this.formUrl());
    if (urlError) {
      this.formError.set(urlError);
      return;
    }
    if (this.formPublic() && !this.formConsent()) {
      this.formError.set(
        'Para exibir publicamente, marque o aceite abaixo — ou salve como privada por enquanto.',
      );
      return;
    }
    if (!this.editingId() && this.atCap()) {
      this.formError.set(`Limite de ${MAX_CAMERAS_PER_LOT} câmeras por local atingido.`);
      return;
    }

    const kind = this.resolvedKind();
    const request: UpsertCameraRequest = {
      name,
      streamUrl: this.formUrl().trim(),
      // Automático sem detecção local: omite e a API detecta pela URL.
      ...(kind ? { kind } : {}),
      isPublic: this.formPublic(),
      consentAccepted: this.formPublic() && this.formConsent(),
    };
    const editingId = this.editingId();

    this.formSaving.set(true);
    this.formError.set(null);
    this.error.set(null);
    const call = editingId
      ? this.camerasService.update(this.lotId, editingId, request)
      : this.camerasService.create(this.lotId, request);
    call.subscribe({
      next: (saved) => {
        this.upsertCamera(saved);
        this.formSaving.set(false);
        this.closeForm();
        this.showFeedback(
          saved.isPublic
            ? `“${saved.name}” está ao vivo na página do local.`
            : editingId
              ? `“${saved.name}” atualizada (privada, só você vê).`
              : `“${saved.name}” adicionada como privada. Publique quando quiser.`,
        );
      },
      error: (err: unknown) => {
        this.formSaving.set(false);
        // O formulário fica aberto com tudo o que foi digitado.
        this.formError.set(
          apiErrorMessage(err, 'Não foi possível salvar a câmera. Confira e tente de novo.'),
        );
      },
    });
  }

  // ----- lista: publicar/ocultar, ordem, remoção -----

  /**
   * Um toque liga/desliga a exibição pública. Ligar sem aceite prévio
   * abre a confirmação com o checkbox (nunca publica sem aceite).
   */
  togglePublic(camera: ParkingLotCameraResponse): void {
    if (this.isBusy(`camera:${camera.id}`)) return;
    if (!camera.isPublic && camera.consentAcceptedAt === null) {
      this.consentPromptId.set(camera.id);
      this.consentPromptChecked.set(false);
      this.consentPromptError.set(null);
      this.confirmDeleteId.set(null);
      return;
    }
    this.applyPublic(camera, !camera.isPublic);
  }

  cancelConsentPrompt(): void {
    this.consentPromptId.set(null);
    this.consentPromptError.set(null);
  }

  confirmConsentPrompt(camera: ParkingLotCameraResponse): void {
    if (!this.consentPromptChecked()) {
      this.consentPromptError.set('Marque o aceite para publicar esta câmera.');
      return;
    }
    this.consentPromptId.set(null);
    this.consentPromptError.set(null);
    this.applyPublic(camera, true);
  }

  private applyPublic(camera: ParkingLotCameraResponse, isPublic: boolean): void {
    const key = `camera:${camera.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.error.set(null);
    this.patchCamera(camera.id, { isPublic });
    this.camerasService
      .update(this.lotId, camera.id, {
        name: camera.name,
        streamUrl: camera.streamUrl,
        kind: camera.kind,
        isPublic,
        consentAccepted: isPublic,
      })
      .subscribe({
        next: (updated) => {
          this.upsertCamera(updated);
          this.setBusy(key, false);
          this.showFeedback(
            isPublic
              ? `“${camera.name}” está ao vivo na página do local.`
              : `“${camera.name}” saiu da página pública.`,
          );
        },
        error: (err: unknown) => {
          this.patchCamera(camera.id, { isPublic: camera.isPublic });
          this.setBusy(key, false);
          this.error.set(apiErrorMessage(err, 'Não foi possível mudar a exibição da câmera.'));
        },
      });
  }

  move(index: number, direction: -1 | 1): void {
    const cameras = this.sortedCameras();
    const target = index + direction;
    if (target < 0 || target >= cameras.length || this.isBusy('order')) return;
    const reordered = [...cameras];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const previous = this.cameras();
    this.cameras.set(reordered);
    this.setBusy('order', true);
    this.error.set(null);
    this.camerasService
      .reorder(this.lotId, reordered.map((camera) => camera.id))
      .subscribe({
        next: (updated) => {
          this.cameras.set(updated);
          this.setBusy('order', false);
        },
        error: (err: unknown) => {
          this.cameras.set(previous);
          this.setBusy('order', false);
          this.error.set(apiErrorMessage(err, 'Não foi possível reordenar as câmeras.'));
        },
      });
  }

  askDelete(id: string): void {
    this.confirmDeleteId.set(id);
    this.consentPromptId.set(null);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  deleteCamera(camera: ParkingLotCameraResponse): void {
    const key = `camera:${camera.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.error.set(null);
    this.camerasService.delete(this.lotId, camera.id).subscribe({
      next: () => {
        this.cameras.update((cameras) => cameras.filter((current) => current.id !== camera.id));
        if (this.editingId() === camera.id) this.closeForm();
        this.confirmDeleteId.set(null);
        this.setBusy(key, false);
        this.showFeedback(`“${camera.name}” removida.`);
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível remover a câmera.'));
      },
    });
  }

  // ----- estado local -----

  private upsertCamera(camera: ParkingLotCameraResponse): void {
    this.cameras.update((cameras) => {
      const without = cameras.filter((current) => current.id !== camera.id);
      return [...without, camera].sort((a, b) => a.sortOrder - b.sortOrder);
    });
  }

  private patchCamera(cameraId: string, patch: Partial<ParkingLotCameraResponse>): void {
    this.cameras.update((cameras) =>
      cameras.map((camera) => (camera.id === cameraId ? { ...camera, ...patch } : camera)),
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
