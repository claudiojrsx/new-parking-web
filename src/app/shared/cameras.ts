import { Component, input } from '@angular/core';
import { CameraKind } from './models';

/** Teto de câmeras por local (o editor mostra o contador "x de 4"). */
export const MAX_CAMERAS_PER_LOT = 4;

/** De quanto em quanto tempo a foto (snapshot) atualiza no player. */
export const SNAPSHOT_REFRESH_MS = 10_000;

/**
 * Selo "Ao vivo": ponto vermelho pulsante discreto + texto.
 * Usado no card da busca/favoritos (quando hasLiveCamera) e no cabeçalho
 * da seção Ao vivo do detalhe (rótulo "AO VIVO"). A pulsação respeita
 * prefers-reduced-motion.
 */
@Component({
  selector: 'app-live-badge',
  template: `
    <span class="live-badge">
      <span class="live-dot" aria-hidden="true"></span>
      {{ label() }}@if (count() > 1) {<span class="live-count">· {{ count() }} câmeras</span>}
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      max-width: 100%;
      min-width: 0;
    }

    .live-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.42rem;
      max-width: 100%;
      padding: 0.22rem 0.7rem;
      border-radius: 999px;
      background: var(--danger-soft);
      border: 1px solid var(--danger-border);
      color: var(--danger);
      font-size: 0.83rem;
      font-weight: 700;
      white-space: nowrap;
    }

    .live-dot {
      width: 7px;
      height: 7px;
      flex: none;
      border-radius: 50%;
      background: var(--danger);
      animation: live-pulse 1.8s ease-in-out infinite;
    }

    .live-count {
      font-weight: 600;
    }

    @keyframes live-pulse {
      0%,
      100% {
        opacity: 1;
        box-shadow: 0 0 0 0 rgb(166 61 69 / 0.35);
      }
      50% {
        opacity: 0.55;
        box-shadow: 0 0 0 4px rgb(166 61 69 / 0);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .live-dot {
        animation: none;
      }
    }
  `,
})
export class LiveBadge {
  readonly label = input('Ao vivo');
  /** Quantidade de câmeras públicas; o "· N câmeras" só aparece se > 1. */
  readonly count = input(1);
}

/** Rótulo amigável do tipo de transmissão (editor e seletor do detalhe). */
export function cameraKindLabel(kind: CameraKind): string {
  return kind === 'hls' ? 'Vídeo ao vivo (HLS)' : 'Foto que atualiza';
}

/**
 * Detecta o tipo pela URL: .m3u8 = HLS; imagem (.jpg/.png/.webp...) ou
 * "snapshot" no caminho = foto que atualiza. null = não deu para saber
 * (a API detecta quando o kind vai omitido).
 */
export function detectCameraKind(streamUrl: string): CameraKind | null {
  let pathname: string;
  try {
    pathname = new URL(streamUrl.trim()).pathname.toLowerCase();
  } catch {
    return null;
  }
  if (pathname.endsWith('.m3u8')) return 'hls';
  if (/\.(jpe?g|png|webp|gif|bmp)$/.test(pathname) || pathname.includes('snapshot')) {
    return 'snapshot';
  }
  return null;
}

/**
 * Valida a URL de streaming no front (a API valida de novo):
 * só HTTPS, nunca RTSP nem endereço direto da câmera.
 * Devolve a mensagem de erro em português, ou null se está ok.
 */
export function streamUrlError(streamUrl: string): string | null {
  const value = streamUrl.trim();
  if (!value) return 'Cole a URL HTTPS de streaming da câmera.';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'URL inválida. Cole o endereço completo, começando com https://';
  }
  if (url.protocol === 'rtsp:' || url.protocol === 'rtmp:') {
    return 'Link RTSP/RTMP não funciona no navegador e expõe a câmera. Use um serviço de transmissão que entregue uma URL HTTPS (HLS ou snapshot).';
  }
  if (url.protocol !== 'https:') {
    return 'A URL precisa ser HTTPS (começando com https://) para tocar na página pública.';
  }
  if (url.username || url.password) {
    return 'Não cole URL com usuário/senha da câmera — ela ficaria visível para qualquer visitante. Use a URL pública do serviço de transmissão.';
  }
  return null;
}

/** URL da foto com cache-busting, para o snapshot sempre vir fresco. */
export function snapshotUrl(streamUrl: string, at: number): string {
  const separator = streamUrl.includes('?') ? '&' : '?';
  return `${streamUrl}${separator}_t=${at}`;
}
