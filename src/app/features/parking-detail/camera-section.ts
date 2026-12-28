import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { MetricsService } from '../../core/metrics.service';
import { PublicCameraResponse } from '../../shared/models';
import { LiveBadge } from '../../shared/cameras';
import { CameraPlayer } from '../../shared/camera-player';

/**
 * Seção "Ao vivo" do detalhe público: aparece só quando o local tem
 * câmera pública (cameras[] do detalhe, qualquer tipo de local).
 * Com mais de uma, chips seletores trocam a câmera do player.
 *
 * O player (shared/camera-player) cuida de HLS nativo/hls.js sob
 * demanda, snapshot com atualização periódica, autoplay mudo só
 * visível, pausa fora da tela e economia de dados. Quando a seção
 * entra na tela, registra o evento cameraView uma vez (deduplicado
 * por sessão no MetricsService; dono logado não conta nos próprios
 * locais), como o menuView do cardápio.
 */
@Component({
  selector: 'app-camera-section',
  imports: [LiveBadge, CameraPlayer],
  templateUrl: './camera-section.html',
  styleUrl: './camera-section.css',
})
export class CameraSection implements OnDestroy {
  private readonly metrics = inject(MetricsService);

  readonly lotId = input.required<string>();
  /** Câmeras públicas do detalhe, já ordenadas pela API. */
  readonly cameras = input.required<PublicCameraResponse[]>();

  private readonly sectionEl = viewChild<ElementRef<HTMLElement>>('cameraSection');
  private observer: IntersectionObserver | null = null;
  private cameraViewRecorded = false;

  readonly selectedId = signal<string | null>(null);

  readonly sortedCameras = computed<PublicCameraResponse[]>(() =>
    [...this.cameras()].sort((a, b) => a.sortOrder - b.sortOrder),
  );

  readonly selected = computed<PublicCameraResponse | null>(() => {
    const cameras = this.sortedCameras();
    return cameras.find((camera) => camera.id === this.selectedId()) ?? cameras[0] ?? null;
  });

  constructor() {
    // cameraView: observa a seção quando ela renderiza e registra uma
    // única vez ao entrar na tela. À prova de falha: qualquer problema
    // aqui é engolido, métrica nunca quebra a página.
    effect(() => {
      const element = this.sectionEl()?.nativeElement;
      if (!element || this.cameraViewRecorded || this.observer) return;
      try {
        if (typeof IntersectionObserver === 'undefined') {
          this.recordCameraView();
          return;
        }
        this.observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) this.recordCameraView();
          },
          { threshold: 0.08, rootMargin: '0px 0px -8% 0px' },
        );
        this.observer.observe(element);
      } catch {
        this.observer = null;
      }
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  select(camera: PublicCameraResponse): void {
    this.selectedId.set(camera.id);
  }

  private recordCameraView(): void {
    if (this.cameraViewRecorded) return;
    this.cameraViewRecorded = true;
    this.observer?.disconnect();
    this.observer = null;
    try {
      this.metrics.recordCameraView(this.lotId());
    } catch {
      // Métrica nunca quebra a experiência.
    }
  }
}
