import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountSyncService } from '../../core/account-sync.service';
import { AuthService } from '../../core/auth.service';
import { PlanPaymentService } from '../../core/plan-payment.service';
import { PlanCheckout } from '../../shared/plan-checkout';
import {
  MULTI_PLACE_LIMIT,
  PLAN_CARDS,
  PLAN_FAQS,
  PLAN_FEATURES,
  PlanId,
  VISITOR_PLAN,
  planContactUrl,
  planPriceLabel,
} from '../../shared/plans.config';

/**
 * Planos e preços (/planos), pública: faixa do visitante (grátis
 * para sempre) + os 4 planos do dono — Essencial grátis, Plus
 * (cupons/agenda/reservas), Pro em destaque (tudo do Plus + pontos,
 * câmeras, métricas, push e agenda do estúdio) e Multi (Pro em até MULTI_PLACE_LIMIT
 * locais da conta). Preço/contato/textos em plans.config.ts.
 *
 * Pagamento: com o Pix ligado no servidor (GET
 * /me/plan-payments/config), o CTA principal de cada plano pago é
 * "Pagar com Pix" — logado abre o checkout (shared/plan-checkout),
 * deslogado entra/cria conta e volta para cá (returnUrl). O
 * WhatsApp da equipe fica como caminho secundário discreto.
 * Pix desligado (ou config inacessível): volta o CTA de sempre,
 * "Quero o X" chamando a equipe, sem quebrar nada. Quem já está
 * logado vê o plano atual marcado no card correspondente.
 */
@Component({
  selector: 'app-plans',
  imports: [RouterLink, PlanCheckout],
  templateUrl: './plans.html',
  styleUrl: './plans.css',
})
export class Plans implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly planPayments = inject(PlanPaymentService);
  readonly isAuthenticated = this.auth.isAuthenticated;
  /** Plano atual da conta logada (null deslogado/ainda não sabemos). */
  readonly currentPlan = computed<PlanId | null>(() =>
    this.isAuthenticated() ? this.accountSync.plan() : null,
  );
  /** Pix de planos ligado no servidor (null = ainda conferindo). */
  readonly pixEnabled = signal<boolean | null>(null);
  /** Plano com o checkout Pix aberto (null = folha fechada). */
  readonly checkoutPlan = signal<PlanId | null>(null);

  readonly cards = PLAN_CARDS;
  readonly visitor = VISITOR_PLAN;
  readonly features = PLAN_FEATURES;
  readonly faqs = PLAN_FAQS;
  readonly multiPlaceLimit = MULTI_PLACE_LIMIT;
  readonly priceLabel = planPriceLabel;

  ngOnInit(): void {
    this.planPayments.config().subscribe({
      next: (config) => this.pixEnabled.set(config.enabled === true),
      // API antiga/desligada: página segue no CTA de WhatsApp.
      error: () => this.pixEnabled.set(false),
    });
  }

  /** Link de contato (WhatsApp/e-mail) de cada plano pago. */
  contactUrl(plan: PlanId): string | null {
    return planContactUrl(plan);
  }

  openCheckout(plan: PlanId): void {
    this.checkoutPlan.set(plan);
  }

  closeCheckout(): void {
    this.checkoutPlan.set(null);
  }
}
