import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type Hls from 'hls.js';
import type { ErrorData } from 'hls.js';
import { CameraKind } from './models';
import { SNAPSHOT_REFRESH_MS, snapshotUrl } from './cameras';

type PlayerStatus = 'idle' | 'loading' | 'playing' | 'error';

/**
 * Player de uma câmera ao vivo (detalhe público e prévia do editor).
 *
 * - HLS: nativo onde o navegador suporta (Safari/iOS); nos demais o
 *   hls.js é carregado SOB DEMANDA (dynamic import — chunk separado,
 *   fora do bundle inicial e da busca; só baixa quem abre um detalhe
 *   com câmera ou testa no editor).
 * - Snapshot: imagem atualizada a cada ~10 s com cache-busting.
 * - Autoplay mudo só quando o player está visível na tela
 *   (IntersectionObserver); fora da tela ou com a aba oculta, pausa
 *   (e o snapshot para de atualizar) para não gastar dados à toa.
 * - Economia de dados (navigator.connection.saveData): não dá
 *   autoplay — mostra o botão de play e só carrega no toque.
 * - Erro vira "Câmera indisponível no momento" com tentar de novo,
 *   sem quebrar o resto da página.
 */
@Component({
  selector: 'app-camera-player',
  template: `
    <div class="player" [attr.aria-label]="'Câmera ' + name()">
      @if (kind() === 'hls') {
        <video
          #videoEl
          class="player-media"
          muted
          playsinline
          preload="none"
          [controls]="started()"
          [attr.aria-label]="'Vídeo ao vivo da câmera ' + name()"
          (playing)="onPlaying()"
          (play)="onPlay()"
          (pause)="onPause()"
          (error)="onVideoError()"></video>
      } @else if (snapshotSrc(); as src) {
        <img
          class="player-media"
          [src]="src"
          [alt]="'Imagem ao vivo da câmera ' + name()"
          (load)="onSnapshotLoad()"
          (error)="onSnapshotError()" />
      }

      @if (status() === 'idle') {
        <button type="button" class="player-overlay player-play" (click)="playFromUser()">
          <span class="play-circle" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
          </span>
          <span>{{ saveData() && respectSaveData() ? 'Economia de dados ativa — toque para assistir' : 'Toque para assistir ao vivo' }}</span>
        </button>
      } @else if (status() === 'loading') {
        <div class="player-overlay" role="status">
          <span class="spinner player-spinner" aria-hidden="true"></span>
          <span>Conectando à câmera…</span>
        </div>
      } @else if (status() === 'error') {
        <div class="player-overlay" role="alert">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m2 2 20 20" /><path d="M10.7 6H14a2 2 0 0 1 2 2v2.3l4-2.3v8l-4-2.3V16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3.4" /><path d="M4 8.6V8a2 2 0 0 1 2-2h1.5" />
          </svg>
          <span>Câmera indisponível no momento</span>
          <button type="button" class="btn btn-secondary" (click)="retry()">Tentar de novo</button>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .player {
      position: relative;
      aspect-ratio: 16 / 9;
      border-radius: var(--radius);
      overflow: hidden;
      background: var(--primary-dark);
      border: 1px solid var(--border-strong);
    }

    .player-media {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: var(--primary-dark);
    }

    .player-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.7rem;
      padding: 1rem;
      text-align: center;
      color: #fff;
      font-weight: 600;
      background: rgb(19 40 58 / 0.55);
    }

    .player-play {
      border: 0;
      font: inherit;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }

    .player-play:hover .play-circle {
      background: var(--primary);
      transform: scale(1.05);
    }

    .play-circle {
      display: grid;
      place-items: center;
      width: 62px;
      height: 62px;
      padding-left: 4px;
      border-radius: 50%;
      background: rgb(36 80 107 / 0.9);
      border: 2px solid rgb(198 165 107 / 0.75);
      color: #fff;
      transition:
        background-color 0.18s ease,
        transform 0.18s ease;
    }

    .player-spinner {
      width: 26px;
      height: 26px;
      color: var(--accent);
    }

    @media (prefers-reduced-motion: reduce) {
      .play-circle {
        transition: none;
      }
      .player-play:hover .play-circle {
        transform: none;
      }
    }
  `,
})
export class CameraPlayer implements AfterViewInit, OnDestroy {
  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;
  private readonly videoEl = viewChild<ElementRef<HTMLVideoElement>>('videoEl');

  readonly name = input.required<string>();
  readonly streamUrl = input.required<string>();
  readonly kind = input.required<CameraKind>();
  /** Autoplay (mudo) quando visível; desligado, espera o toque no play. */
  readonly autoplay = input(true);
  /**
   * Respeitar a economia de dados do aparelho (sem autoplay).
   * A prévia do editor desliga: o dono tocou em "Testar" de propósito.
   */
  readonly respectSaveData = input(true);

  readonly status = signal<PlayerStatus>('idle');
  readonly started = signal(false);
  readonly snapshotSrc = signal<string | null>(null);
  readonly saveData = signal(false);

  private hls: Hls | null = null;
  private nativeHls = false;
  private observer: IntersectionObserver | null = null;
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;
  private visible = false;
  private userPaused = false;
  private programmaticPause = false;
  private networkRetries = 0;
  private mediaRecoveries = 0;
  /** Invalida import/setup assíncrono quando a câmera troca ou o player some. */
  private generation = 0;

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.pausePlayback();
    else if (this.visible) this.resumePlayback();
  };

  constructor() {
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    this.saveData.set(connection?.saveData === true);

    // Trocou de câmera (seletor do detalhe / nova prévia): desmonta a
    // anterior e recomeça limpo, sem vazar stream nem timer.
    effect(() => {
      this.streamUrl();
      this.kind();
      untracked(() => this.resetPlayer());
    });
  }

  private resetPlayer(): void {
    this.teardown();
    this.started.set(false);
    this.userPaused = false;
    this.status.set('idle');
    this.snapshotSrc.set(null);
    this.maybeStart();
  }

  ngAfterViewInit(): void {
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    if (typeof IntersectionObserver === 'undefined') {
      this.visible = true;
      this.maybeStart();
      return;
    }
    this.observer = new IntersectionObserver(
      (entries) => {
        const isVisible = entries.some((entry) => entry.isIntersecting);
        if (isVisible === this.visible) return;
        this.visible = isVisible;
        if (isVisible) this.maybeStart();
        else this.pausePlayback();
      },
      { threshold: 0.25 },
    );
    this.observer.observe(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.teardown();
  }

  /** Toque no botão de play (também é o caminho com economia de dados). */
  playFromUser(): void {
    this.userPaused = false;
    if (this.started()) this.resumePlayback();
    else this.start();
  }

  retry(): void {
    this.teardown();
    this.started.set(false);
    this.userPaused = false;
    this.snapshotSrc.set(null);
    this.start();
  }

  // ----- eventos do <video>/<img> -----

  protected onPlaying(): void {
    this.status.set('playing');
  }

  protected onPlay(): void {
    this.userPaused = false;
  }

  protected onPause(): void {
    if (this.programmaticPause) {
      this.programmaticPause = false;
      return;
    }
    // Pausou nos controles nativos: não retomar sozinho ao rolar.
    if (this.started() && this.visible) this.userPaused = true;
  }

  protected onVideoError(): void {
    // Com hls.js quem reporta é o evento ERROR dele; o <video> só
    // manda no caminho nativo (Safari).
    if (this.nativeHls && this.started()) this.status.set('error');
  }

  protected onSnapshotLoad(): void {
    if (this.started()) this.status.set('playing');
  }

  protected onSnapshotError(): void {
    if (!this.started()) return;
    this.status.set('error');
    // O timer continua tentando enquanto estiver visível: se a câmera
    // voltar, a imagem reaparece sozinha (o botão força na hora).
  }

  // ----- ciclo de vida da reprodução -----

  private maybeStart(): void {
    if (!this.visible || document.hidden) return;
    if (this.started()) {
      this.resumePlayback();
      return;
    }
    if (!this.autoplay()) return;
    if (this.respectSaveData() && this.saveData()) return;
    this.start();
  }

  private start(): void {
    // Limpa uma tentativa anterior (ex.: autoplay recusado deixou o
    // hls.js montado) antes de montar de novo no mesmo <video>.
    this.teardown();
    this.started.set(true);
    this.status.set('loading');
    this.networkRetries = 0;
    this.mediaRecoveries = 0;
    if (this.kind() === 'snapshot') {
      this.refreshSnapshot();
      this.startSnapshotTimer();
    } else {
      void this.setupHls();
    }
  }

  private pausePlayback(): void {
    this.stopSnapshotTimer();
    const video = this.videoEl()?.nativeElement;
    if (video && !video.paused) {
      this.programmaticPause = true;
      video.pause();
    }
  }

  private resumePlayback(): void {
    if (!this.started() || this.userPaused || document.hidden) return;
    if (this.kind() === 'snapshot') {
      this.refreshSnapshot();
      this.startSnapshotTimer();
      return;
    }
    const video = this.videoEl()?.nativeElement;
    if (video?.paused) void video.play().catch(() => undefined);
  }

  private refreshSnapshot(): void {
    this.snapshotSrc.set(snapshotUrl(this.streamUrl(), Date.now()));
  }

  private startSnapshotTimer(): void {
    this.stopSnapshotTimer();
    this.snapshotTimer = setInterval(() => {
      if (this.visible && !document.hidden) this.refreshSnapshot();
    }, SNAPSHOT_REFRESH_MS);
  }

  private stopSnapshotTimer(): void {
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);
    this.snapshotTimer = null;
  }

  private async setupHls(): Promise<void> {
    const generation = ++this.generation;
    const url = this.streamUrl();
    // O <video> entra no DOM com o kind; espera um tick se preciso.
    await Promise.resolve();
    const video = this.videoEl()?.nativeElement;
    if (!video || generation !== this.generation) return;

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      this.nativeHls = true;
      video.src = url;
      this.playVideo(video);
      return;
    }
    this.nativeHls = false;

    let HlsClass: typeof Hls;
    try {
      // Sob demanda de propósito: o hls.js vira um chunk separado e
      // só baixa em detalhe/editor com câmera HLS (nunca na busca).
      HlsClass = (await import('hls.js')).default;
    } catch {
      if (generation === this.generation) this.status.set('error');
      return;
    }
    if (generation !== this.generation) return;
    if (!HlsClass.isSupported()) {
      this.status.set('error');
      return;
    }

    const hls = new HlsClass({ capLevelToPlayerSize: true, maxBufferLength: 12 });
    this.hls = hls;
    hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
      if (generation === this.generation) this.playVideo(video);
    });
    hls.on(HlsClass.Events.ERROR, (_event: unknown, data: ErrorData) => {
      if (generation !== this.generation || !data.fatal) return;
      if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR && this.networkRetries < 2) {
        this.networkRetries++;
        hls.startLoad();
      } else if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && this.mediaRecoveries < 1) {
        this.mediaRecoveries++;
        hls.recoverMediaError();
      } else {
        this.status.set('error');
      }
    });
    hls.loadSource(url);
    hls.attachMedia(video);
  }

  private playVideo(video: HTMLVideoElement): void {
    video.muted = true;
    void video.play().catch((error: unknown) => {
      // Autoplay recusado pelo navegador: volta para o botão de play
      // (o toque do visitante libera), sem tratar como câmera fora do ar.
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        this.started.set(false);
        this.status.set('idle');
      }
    });
  }

  private teardown(): void {
    this.generation++;
    this.stopSnapshotTimer();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    const video = this.videoEl()?.nativeElement;
    if (video) {
      this.programmaticPause = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    this.nativeHls = false;
  }
}
