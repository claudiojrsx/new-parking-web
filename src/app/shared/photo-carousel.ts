import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ParkingLotPhotoResponse } from './models';
import { ParkingPhoto, resolvePhotoUrl } from './parking-photo';

/**
 * Carrossel da galeria no detalhe público: swipe no mobile (scroll-snap),
 * setas e indicadores no desktop, contador 1/5, setas do teclado com a
 * região focada e lightbox em tela cheia ao tocar na foto (Esc/setas
 * navegam, foco vai para o fechar). Sem fotos, cai no placeholder de
 * sempre; com uma foto só, sem controles.
 */
@Component({
  selector: 'app-photo-carousel',
  imports: [ParkingPhoto],
  template: `
    @if (slides().length === 0) {
      <app-parking-photo class="carousel-placeholder" [photoUrl]="null" [name]="name()" />
    } @else {
      <div
        class="carousel"
        role="region"
        aria-roledescription="carrossel"
        [attr.aria-label]="'Fotos de ' + name()"
        tabindex="0"
        (keydown)="onCarouselKeydown($event)"
      >
        <div #track class="carousel-track" (scroll)="onTrackScroll()">
          @for (slide of slides(); track slide; let i = $index) {
            <button
              type="button"
              class="carousel-slide"
              [attr.aria-label]="'Ampliar foto ' + (i + 1) + ' de ' + slides().length + ' de ' + name()"
              [attr.aria-hidden]="i === index() ? null : 'true'"
              [attr.tabindex]="i === index() ? 0 : -1"
              (click)="openLightbox(i)"
            >
              <img
                [src]="slide"
                [alt]="'Foto ' + (i + 1) + ' de ' + name()"
                [attr.loading]="i === 0 ? 'eager' : 'lazy'"
                draggable="false"
                (error)="onSlideError(slide)"
              />
            </button>
          }
        </div>

        @if (slides().length > 1) {
          <button
            type="button"
            class="carousel-arrow carousel-prev"
            aria-label="Foto anterior"
            [disabled]="index() === 0"
            (click)="goTo(index() - 1)"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
          </button>
          <button
            type="button"
            class="carousel-arrow carousel-next"
            aria-label="Próxima foto"
            [disabled]="index() === slides().length - 1"
            (click)="goTo(index() + 1)"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
          </button>
          <span class="carousel-counter" aria-hidden="true">{{ index() + 1 }}/{{ slides().length }}</span>
          <div class="carousel-dots">
            @for (slide of slides(); track slide; let i = $index) {
              <button
                type="button"
                class="carousel-dot"
                [class.is-active]="i === index()"
                [attr.aria-label]="'Ir para a foto ' + (i + 1)"
                [attr.aria-current]="i === index() ? 'true' : null"
                (click)="goTo(i)"
              ></button>
            }
          </div>
          <span class="visually-hidden" role="status">
            Foto {{ index() + 1 }} de {{ slides().length }}
          </span>
        }
      </div>
    }

    @if (lightboxIndex() !== null) {
      <div
        #lightbox
        class="lightbox"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="'Foto ampliada de ' + name()"
        (click)="onLightboxBackdrop($event)"
        (touchstart)="onLightboxTouchStart($event)"
        (touchend)="onLightboxTouchEnd($event)"
      >
        <img
          class="lightbox-img"
          [src]="slides()[lightboxIndex()!]"
          [alt]="'Foto ' + (lightboxIndex()! + 1) + ' de ' + slides().length + ' de ' + name()"
          draggable="false"
        />
        <button
          #lightboxClose
          type="button"
          class="lightbox-btn lightbox-close"
          aria-label="Fechar foto ampliada"
          (click)="closeLightbox()"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
        </button>
        @if (slides().length > 1) {
          <button
            type="button"
            class="lightbox-btn lightbox-prev"
            aria-label="Foto anterior"
            [disabled]="lightboxIndex() === 0"
            (click)="lightboxGoTo(lightboxIndex()! - 1)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
          </button>
          <button
            type="button"
            class="lightbox-btn lightbox-next"
            aria-label="Próxima foto"
            [disabled]="lightboxIndex() === slides().length - 1"
            (click)="lightboxGoTo(lightboxIndex()! + 1)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
          </button>
          <span class="lightbox-counter">{{ lightboxIndex()! + 1 }}/{{ slides().length }}</span>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      overflow: hidden;
      background: var(--surface-2);
    }

    .carousel-placeholder {
      width: 100%;
      height: 100%;
    }

    .carousel {
      position: relative;
      width: 100%;
      height: 100%;
      outline-offset: -2px;
    }

    .carousel-track {
      display: flex;
      width: 100%;
      height: 100%;
      overflow-x: auto;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }

    .carousel-track::-webkit-scrollbar {
      display: none;
    }

    .carousel-slide {
      flex: 0 0 100%;
      height: 100%;
      padding: 0;
      border: 0;
      background: var(--surface-2);
      scroll-snap-align: start;
      cursor: zoom-in;
    }

    .carousel-slide img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
      user-select: none;
    }

    .carousel-arrow {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      width: 38px;
      height: 38px;
      display: grid;
      place-items: center;
      border: 1px solid rgb(255 255 255 / 0.35);
      border-radius: 50%;
      background: rgb(19 40 58 / 0.55);
      color: #fff;
      cursor: pointer;
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
    }

    .carousel-arrow:hover:not(:disabled) {
      background: rgb(19 40 58 / 0.8);
    }

    .carousel-arrow:disabled {
      opacity: 0.35;
      cursor: default;
    }

    .carousel-prev { left: 0.7rem; }
    .carousel-next { right: 0.7rem; }

    .carousel-counter {
      position: absolute;
      right: 0.8rem;
      bottom: 0.8rem;
      padding: 0.14rem 0.55rem;
      border-radius: 999px;
      background: rgb(19 40 58 / 0.65);
      color: #fff;
      font-size: 0.78rem;
      font-weight: 700;
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
    }

    .carousel-dots {
      position: absolute;
      left: 50%;
      bottom: 0.85rem;
      transform: translateX(-50%);
      display: flex;
      gap: 0.4rem;
    }

    .carousel-dot {
      width: 8px;
      height: 8px;
      padding: 0;
      border: 0;
      border-radius: 999px;
      background: rgb(255 255 255 / 0.55);
      cursor: pointer;
      transition: width 0.18s ease, background 0.18s ease;
    }

    .carousel-dot.is-active {
      width: 22px;
      background: var(--accent);
    }

    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }

    /* ----- lightbox ----- */

    .lightbox {
      position: fixed;
      inset: 0;
      width: 100dvw;
      height: 100dvh;
      box-sizing: border-box;
      z-index: 2000;
      display: grid;
      place-items: center;
      padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
        max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
      overflow: hidden;
      overscroll-behavior: contain;
      touch-action: none;
      background: rgb(10 22 34 / 0.94);
    }

    .lightbox-img {
      display: block;
      width: auto;
      height: auto;
      max-width: 100%;
      max-height: 100%;
      min-width: 0;
      min-height: 0;
      border-radius: 10px;
      object-fit: contain;
      user-select: none;
      -webkit-user-drag: none;
      box-shadow: 0 24px 60px rgb(0 0 0 / 0.45);
    }

    .lightbox-btn {
      position: absolute;
      z-index: 1;
      width: 48px;
      height: 48px;
      touch-action: manipulation;
      display: grid;
      place-items: center;
      border: 1px solid rgb(255 255 255 / 0.3);
      border-radius: 50%;
      background: rgb(255 255 255 / 0.08);
      color: #fff;
      cursor: pointer;
    }

    .lightbox-btn:hover:not(:disabled) {
      background: rgb(255 255 255 / 0.18);
    }

    .lightbox-btn:disabled {
      opacity: 0.3;
      cursor: default;
    }

    .lightbox-close {
      top: max(1rem, env(safe-area-inset-top));
      right: max(1rem, env(safe-area-inset-right));
    }

    .lightbox-prev { left: max(1rem, env(safe-area-inset-left)); top: 50%; transform: translateY(-50%); }
    .lightbox-next { right: max(1rem, env(safe-area-inset-right)); top: 50%; transform: translateY(-50%); }

    .lightbox-counter {
      position: absolute;
      left: 50%;
      bottom: max(1.1rem, env(safe-area-inset-bottom));
      transform: translateX(-50%);
      padding: 0.16rem 0.65rem;
      border-radius: 999px;
      background: rgb(255 255 255 / 0.12);
      color: #fff;
      font-size: 0.82rem;
      font-weight: 700;
    }
  `,
})
export class PhotoCarousel implements OnDestroy {
  readonly photos = input<ParkingLotPhotoResponse[]>([]);
  /** Capa legada, usada se a galeria vier vazia. */
  readonly photoUrl = input<string | null>(null);
  readonly name = input('');

  private readonly track = viewChild<ElementRef<HTMLDivElement>>('track');
  private readonly lightbox = viewChild<ElementRef<HTMLDivElement>>('lightbox');
  private readonly lightboxClose = viewChild<ElementRef<HTMLButtonElement>>('lightboxClose');
  private lightboxPlaceholder: Comment | null = null;
  private previousBodyOverflow: string | null = null;
  private touchStartX: number | null = null;

  protected readonly index = signal(0);
  protected readonly lightboxIndex = signal<number | null>(null);
  private readonly failed = signal<ReadonlySet<string>>(new Set());

  /** URLs prontas dos slides (galeria ordenada; capa legada como reserva). */
  protected readonly slides = computed(() => {
    const urls = this.photos()
      .map((photo) => resolvePhotoUrl(photo.url))
      .filter((url): url is string => !!url);
    if (urls.length === 0) {
      const cover = resolvePhotoUrl(this.photoUrl());
      if (cover) urls.push(cover);
    }
    return urls.filter((url) => !this.failed().has(url));
  });

  protected onSlideError(url: string): void {
    // Foto quebrada sai do carrossel em vez de mostrar imagem partida.
    this.failed.update((failed) => new Set(failed).add(url));
    if (this.index() >= this.slides().length) this.index.set(0);
  }

  protected onTrackScroll(): void {
    const track = this.track()?.nativeElement;
    if (!track || track.clientWidth === 0) return;
    const next = Math.round(track.scrollLeft / track.clientWidth);
    const clamped = Math.min(Math.max(next, 0), this.slides().length - 1);
    if (clamped !== this.index()) this.index.set(clamped);
  }

  protected goTo(index: number): void {
    const clamped = Math.min(Math.max(index, 0), this.slides().length - 1);
    this.index.set(clamped);
    const track = this.track()?.nativeElement;
    track?.scrollTo({ left: clamped * track.clientWidth, behavior: 'smooth' });
  }

  protected onCarouselKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.goTo(this.index() - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.goTo(this.index() + 1);
    }
  }

  // ----- lightbox -----

  protected openLightbox(index: number): void {
    this.lightboxIndex.set(index);
    // O card do detalhe tem animação/overflow e pode virar o bloco
    // contenedor do position:fixed, centralizando a foto na altura
    // inteira da página (lá embaixo). Como no mapa expandido, o
    // lightbox mora direto no body enquanto está aberto.
    requestAnimationFrame(() => {
      this.portalLightboxToBody();
      // Foco no fechar: Esc/setas funcionam de imediato e leitor de
      // tela anuncia o diálogo.
      this.lightboxClose()?.nativeElement.focus();
    });
  }

  protected closeLightbox(): void {
    const index = this.lightboxIndex();
    this.restoreLightboxFromBody();
    this.lightboxIndex.set(null);
    if (index !== null) this.goTo(index); // carrossel acompanha onde parou
  }

  ngOnDestroy(): void {
    this.restoreLightboxFromBody();
  }

  private portalLightboxToBody(): void {
    const element = this.lightbox()?.nativeElement;
    if (!element || this.lightboxPlaceholder) return;
    this.lightboxPlaceholder = document.createComment('photo-lightbox');
    element.parentNode?.insertBefore(this.lightboxPlaceholder, element);
    document.body.appendChild(element);
    this.previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }

  private restoreLightboxFromBody(): void {
    const element = this.lightbox()?.nativeElement;
    if (element && this.lightboxPlaceholder) {
      this.lightboxPlaceholder.parentNode?.insertBefore(element, this.lightboxPlaceholder);
      this.lightboxPlaceholder.remove();
      this.lightboxPlaceholder = null;
    }
    if (this.previousBodyOverflow !== null) {
      document.body.style.overflow = this.previousBodyOverflow;
      this.previousBodyOverflow = null;
    }
    this.touchStartX = null;
  }

  protected onLightboxTouchStart(event: TouchEvent): void {
    this.touchStartX = event.changedTouches[0]?.clientX ?? null;
  }

  protected onLightboxTouchEnd(event: TouchEvent): void {
    const startX = this.touchStartX;
    this.touchStartX = null;
    const endX = event.changedTouches[0]?.clientX;
    if (startX === null || endX === undefined || this.lightboxIndex() === null) return;
    const delta = endX - startX;
    if (Math.abs(delta) < 48) return;
    this.lightboxGoTo(this.lightboxIndex()! + (delta < 0 ? 1 : -1));
  }

  protected lightboxGoTo(index: number): void {
    const clamped = Math.min(Math.max(index, 0), this.slides().length - 1);
    this.lightboxIndex.set(clamped);
  }

  protected onLightboxBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeLightbox();
  }

  @HostListener('document:keydown', ['$event'])
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (this.lightboxIndex() === null) return;
    if (event.key === 'Escape') this.closeLightbox();
    else if (event.key === 'ArrowLeft') this.lightboxGoTo(this.lightboxIndex()! - 1);
    else if (event.key === 'ArrowRight') this.lightboxGoTo(this.lightboxIndex()! + 1);
  }
}
