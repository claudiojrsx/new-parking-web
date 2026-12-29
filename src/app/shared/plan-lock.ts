import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountSyncService } from '../core/account-sync.service';
import {
  PLAN_FEATURE_INFO,
  PLAN_FEATURE_MIN_PLAN,
  PlanFeatureKey,
  planCard,
  planName,
  planPriceLabel,
} from './plans.config';

/**
 * Cadeado de plano das telas do dono: convite de upgrade quando o
 * recurso não está no plano atual (planFeatures do GET /me, via
 * AccountSyncService). Mostra o plano mínimo que libera o recurso,
 * o preço dele e o plano atual da conta, e leva para /planos.
 *
 * Quem decide mostrar é a tela (só quando sabe que está travado —
 * planFeatures null = ainda não sabemos/API antiga = sem cadeado).
 * O que já existe continua visível na tela; o cadeado trava criar/
 * configurar de novo. A nota opcional (`note`) explica isso em cada
 * tela ("seus cupons atuais continuam aqui…").
 *
 * Estilo em src/styles.css (.plan-lock) para não pesar no budget de
 * CSS de cada tela que usa.
 */
@Component({
  selector: 'app-plan-lock',
  imports: [RouterLink],
  template: `
    <section class="plan-lock" [class.is-compact]="compact()" role="note"
      [attr.aria-label]="info().label + ': recurso do plano ' + minPlan().name">
      <span class="plan-lock-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4.5" y="10.5" width="15" height="9.5" rx="2" />
          <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
          <path d="M12 14.8v1.6" />
        </svg>
      </span>
      <div class="plan-lock-text">
        <h2>{{ info().label }} é do plano {{ minPlan().name }}</h2>
        <p>{{ info().blurb }}</p>
        <p class="plan-lock-meta">
          @if (currentPlanName(); as current) {
            Seu plano atual é o <strong>{{ current }}</strong>.
          }
          O {{ minPlan().name }} custa
          <strong>{{ priceLabel() }}/mês</strong>
          {{ minPlan().id === 'multi' ? 'na conta' : 'por local' }}, sem fidelidade.
          @if (note()) {
            <span class="plan-lock-note">{{ note() }}</span>
          }
        </p>
      </div>
      <a class="btn btn-primary plan-lock-cta" routerLink="/planos">Ver planos</a>
    </section>
  `,
})
export class PlanLock {
  private readonly accountSync = inject(AccountSyncService);

  /** Recurso travado (coupons/events/reservations/points/cameras/metrics). */
  readonly feature = input.required<PlanFeatureKey>();
  /** Explicação do que continua funcionando nesta tela, se houver. */
  readonly note = input<string | null>(null);
  /** Versão enxuta (dentro de formulário, ex.: custo em pontos). */
  readonly compact = input(false);

  readonly info = computed(() => PLAN_FEATURE_INFO[this.feature()]);
  readonly minPlan = computed(() => planCard(PLAN_FEATURE_MIN_PLAN[this.feature()]));
  readonly priceLabel = computed(() => planPriceLabel(this.minPlan().monthlyPriceBrl));
  /** Plano atual da conta; null enquanto o perfil não confirma. */
  readonly currentPlanName = computed(() => {
    const plan = this.accountSync.plan();
    return plan ? planName(plan) : null;
  });
}
