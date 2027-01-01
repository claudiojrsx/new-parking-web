import {
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { RouteStep } from '../../core/traffic.service';
import { formatDistanceMeters, maneuverIcon } from './route-guidance';

/**
 * Cartão do passo a passo sobre o mapa do detalhe: próxima manobra
 * (ícone, "em X m", instrução) e lista de passos expansível, com a
 * manobra atual destacada e as feitas marcadas. Sem passos da fonte
 * (steps null), só mostra o aviso de recálculo quando houver.
 * Quem calcula avanço/recálculo é o detalhe; aqui é só apresentação
 * (e o toque num passo pede para centrar o mapa nele).
 */
@Component({
  selector: 'app-route-guidance-card',
  templateUrl: './route-guidance-card.html',
  styleUrl: './route-guidance-card.css',
})
export class RouteGuidanceCard {
  readonly steps = input.required<RouteStep[]>();
  readonly currentIndex = input(0);
  /** "em 300 m" até a próxima manobra; null sem como calcular. */
  readonly distanceLabel = input<string | null>(null);
  readonly recalculating = input(false);
  /** Aviso passageiro (ex.: recálculo falhou, segue a rota atual). */
  readonly notice = input<string | null>(null);
  readonly centerStep = output<RouteStep>();

  readonly expanded = signal(false);
  readonly nextStep = computed<RouteStep | null>(
    () => this.steps()[this.currentIndex()] ?? null,
  );

  private readonly stepsListEl =
    viewChild<ElementRef<HTMLOListElement>>('stepsList');

  constructor() {
    // Lista aberta: a próxima manobra fica visível nela conforme
    // avança (sem roubar a rolagem da página, só a da lista).
    effect(() => {
      const index = this.currentIndex();
      if (!this.expanded()) return;
      const list = this.stepsListEl()?.nativeElement;
      const item = list?.querySelector<HTMLElement>(
        `[data-step-index="${index}"]`,
      );
      if (list && item) {
        list.scrollTo({
          top: item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2,
          behavior: 'smooth',
        });
      }
    });
  }

  toggle(): void {
    this.expanded.update((open) => !open);
  }

  /** Ícone da manobra (caminho SVG + transformação) pelo código. */
  stepIcon(step: RouteStep): { path: string; transform: string | null } {
    return maneuverIcon(step.maneuver);
  }

  /**
   * Linha de apoio de um passo na lista: "siga por 900 m" (até a
   * próxima manobra) e placa/saída quando a fonte traz. Null quando
   * não há nada além da instrução (chegada, por exemplo).
   */
  stepMetaLabel(step: RouteStep): string | null {
    const parts: string[] = [];
    if (
      typeof step.distanceToNextMeters === 'number' &&
      step.distanceToNextMeters > 0
    ) {
      parts.push(`siga por ${formatDistanceMeters(step.distanceToNextMeters)}`);
    }
    if (step.exitNumber) parts.push(`saída ${step.exitNumber}`);
    if (step.roundaboutExitNumber) {
      parts.push(`${step.roundaboutExitNumber}ª saída da rotatória`);
    }
    if (step.signpostText) parts.push(`placa: ${step.signpostText}`);
    return parts.length > 0 ? parts.join(' · ') : null;
  }
}
