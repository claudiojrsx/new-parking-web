import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountSyncService } from '../../core/account-sync.service';
import { AuthService } from '../../core/auth.service';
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
 * Sem pagamento online: o CTA de cada plano pago chama a equipe no
 * WhatsApp (fallback e-mail) com mensagem pronta do plano, e a
 * ativação é manual no painel admin. Quem já está logado vê o plano
 * atual marcado no card correspondente.
 */
@Component({
  selector: 'app-plans',
  imports: [RouterLink],
  templateUrl: './plans.html',
  styleUrl: './plans.css',
})
export class Plans {
  private readonly auth = inject(AuthService);
  private readonly accountSync = inject(AccountSyncService);
  readonly isAuthenticated = this.auth.isAuthenticated;
  /** Plano atual da conta logada (null deslogado/ainda não sabemos). */
  readonly currentPlan = computed<PlanId | null>(() =>
    this.isAuthenticated() ? this.accountSync.plan() : null,
  );

  readonly cards = PLAN_CARDS;
  readonly visitor = VISITOR_PLAN;
  readonly features = PLAN_FEATURES;
  readonly faqs = PLAN_FAQS;
  readonly multiPlaceLimit = MULTI_PLACE_LIMIT;
  readonly priceLabel = planPriceLabel;

  /** Link de contato (WhatsApp/e-mail) de cada plano pago. */
  contactUrl(plan: PlanId): string | null {
    return planContactUrl(plan);
  }
}
