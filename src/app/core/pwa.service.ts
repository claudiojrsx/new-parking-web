import { Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';

/** Evento do Chrome/Android que oferece a instalação do PWA. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISSED_KEY = 'parking.installDismissedAt';
/** Depois de dispensar o convite, ele só volta a aparecer após 30 dias. */
const DISMISS_DAYS = 30;

/**
 * Cuida das duas pontas do PWA:
 * - convite de instalação (beforeinstallprompt no Android/Chrome;
 *   dica manual no iOS, que não tem esse evento);
 * - aviso de nova versão do service worker (nunca recarrega sozinho).
 */
@Injectable({ providedIn: 'root' })
export class PwaService {
  private readonly swUpdate = inject(SwUpdate);

  private installPrompt: BeforeInstallPromptEvent | null = null;

  /** Já está rodando como aplicativo instalado (tela cheia, sem barra do navegador). */
  readonly isStandalone = signal(this.detectStandalone());
  /** O navegador ofereceu a instalação e o convite não foi dispensado há pouco. */
  readonly canInstall = signal(false);
  /** iPhone/iPad no Safari: instalação é manual, pelo menu Compartilhar. */
  readonly showIosHint = signal(false);
  /** Uma versão nova do app foi baixada e está esperando para ativar. */
  readonly updateAvailable = signal(false);

  constructor() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.installPrompt = event as BeforeInstallPromptEvent;
      if (!this.isStandalone() && !this.recentlyDismissed()) {
        this.canInstall.set(true);
      }
    });

    window.addEventListener('appinstalled', () => {
      this.installPrompt = null;
      this.canInstall.set(false);
      this.isStandalone.set(true);
    });

    if (this.isIos() && !this.isStandalone() && !this.recentlyDismissed()) {
      this.showIosHint.set(true);
    }

    // Recuperação de versão misturada: depois de um deploy, uma aba/PWA
    // com a versão antiga pode pedir um chunk lazy que já não existe no
    // servidor — o fallback SPA devolve HTML, o import falha e a tela
    // fica só no fundo do tema (azul no escuro). Ao detectar falha de
    // carregamento de chunk, ativa a versão nova e recarrega uma vez
    // (trava em sessionStorage pra nunca entrar em loop de reload).
    window.addEventListener('unhandledrejection', (event) => {
      if (this.isChunkLoadError(event.reason)) {
        void this.recoverFromStaleVersion();
      }
    });
    window.addEventListener(
      'error',
      (event) => {
        if (this.isChunkLoadError(event.error ?? event.message)) {
          void this.recoverFromStaleVersion();
        }
      },
      true,
    );

    if (this.swUpdate.isEnabled) {
      this.swUpdate.versionUpdates
        .pipe(filter((event) => event.type === 'VERSION_READY'))
        .subscribe(() => this.updateAvailable.set(true));

      // Estado irrecuperável do ngsw (cache inconsistente): recarregar
      // limpo é a saída oficial — sem isso a tela fica vazia.
      this.swUpdate.unrecoverable.subscribe(() => {
        void this.recoverFromStaleVersion();
      });

      // Procura versão nova ao abrir e de hora em hora, sem incomodar:
      // se houver, só aparece o aviso "Nova versão disponível".
      void this.swUpdate.checkForUpdate().catch(() => undefined);
      setInterval(
        () => void this.swUpdate.checkForUpdate().catch(() => undefined),
        60 * 60 * 1000,
      );
    }
  }

  /** Abre o diálogo nativo de instalação do Android/Chrome. */
  async install(): Promise<void> {
    if (!this.installPrompt) {
      return;
    }
    const prompt = this.installPrompt;
    this.installPrompt = null;
    this.canInstall.set(false);
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === 'dismissed') {
      this.rememberDismissal();
    }
  }

  /** "Agora não": esconde o convite e não mostra de novo por 30 dias. */
  dismissInstall(): void {
    this.canInstall.set(false);
    this.showIosHint.set(false);
    this.rememberDismissal();
  }

  /** Ativa a versão nova baixada e recarrega a página com ela. */
  async applyUpdate(): Promise<void> {
    try {
      await this.swUpdate.activateUpdate();
    } finally {
      document.location.reload();
    }
  }

  /** Erro típico de chunk de versão antiga que sumiu do servidor. */
  private isChunkLoadError(reason: unknown): boolean {
    const text =
      reason instanceof Error
        ? `${reason.name} ${reason.message}`
        : String(reason ?? '');
    return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(
      text,
    );
  }

  /**
   * Sai da versão misturada: ativa a atualização baixada (se houver),
   * limpa os caches do service worker e recarrega — no máximo uma vez
   * por sessão de aba, pra um erro persistente não virar loop.
   */
  private async recoverFromStaleVersion(): Promise<void> {
    const KEY = 'mare.recoveredStaleVersionAt';
    try {
      const last = Number(sessionStorage.getItem(KEY) ?? 0);
      if (Date.now() - last < 60_000) {
        return;
      }
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      // sem sessionStorage: segue mesmo assim, o reload resolve
    }
    try {
      if (this.swUpdate.isEnabled) {
        await this.swUpdate.checkForUpdate().catch(() => undefined);
        await this.swUpdate.activateUpdate().catch(() => undefined);
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
    } finally {
      document.location.reload();
    }
  }

  private detectStandalone(): boolean {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true
    );
  }

  private isIos(): boolean {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  private recentlyDismissed(): boolean {
    const raw = localStorage.getItem(DISMISSED_KEY);
    if (!raw) {
      return false;
    }
    const dismissedAt = Number(raw);
    return (
      Number.isFinite(dismissedAt) &&
      Date.now() - dismissedAt < DISMISS_DAYS * 24 * 60 * 60 * 1000
    );
  }

  private rememberDismissal(): void {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  }
}
