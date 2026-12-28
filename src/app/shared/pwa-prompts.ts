import { Component, inject } from '@angular/core';
import { PwaService } from '../core/pwa.service';

/**
 * Avisos discretos do PWA, fixos no rodapé:
 * - convite para instalar o aplicativo (Android) ou dica manual (iOS);
 * - "Nova versão disponível" quando o service worker baixa uma atualização.
 * Fica montado no app inteiro (app.html), mas só aparece quando há algo.
 */
@Component({
  selector: 'app-pwa-prompts',
  templateUrl: './pwa-prompts.html',
  styleUrl: './pwa-prompts.css',
})
export class PwaPrompts {
  readonly pwa = inject(PwaService);
}
