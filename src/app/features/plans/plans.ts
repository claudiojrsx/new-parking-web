import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import {
  PLAN_CARDS,
  PLAN_FAQS,
  PLAN_FEATURES,
  planPriceLabel,
  proContactUrl,
} from '../../shared/plans.config';

/**
 * Planos e preços (/planos), pública: visitante grátis, dono
 * Essencial grátis e Pro mensal por local. Página-vitrine — sem
 * pagamento online e sem trava de recursos nesta etapa; o CTA do
 * Pro chama a equipe pelo contato de plans.config.ts (placeholder
 * honesto enquanto o contato real não é preenchido).
 */
@Component({
  selector: 'app-plans',
  imports: [RouterLink],
  templateUrl: './plans.html',
  styleUrl: './plans.css',
})
export class Plans {
  private readonly auth = inject(AuthService);
  readonly isAuthenticated = this.auth.isAuthenticated;

  readonly cards = PLAN_CARDS;
  readonly features = PLAN_FEATURES;
  readonly faqs = PLAN_FAQS;
  readonly contactUrl = proContactUrl();
  readonly priceLabel = planPriceLabel;
}
