/**
 * Planos da Maré — ÚNICO lugar para ajustar preço, contato e textos
 * da página pública /planos e dos cadeados das telas do dono. Para
 * mudar qualquer valor, edite só este arquivo (comentários em pt-BR)
 * e publique o front de novo; nenhum outro arquivo precisa ser tocado.
 *
 * Estado atual (29/12/2026): gating ligado. O plano é da CONTA do
 * dono e vem do backend no perfil (GET /me: `plan`, `planExpiresAtUtc`
 * e `planFeatures`); as telas do dono leem `planFeatures` para mostrar
 * o cadeado e o convite de upgrade, e o backend confere de novo nos
 * endpoints (403 com mensagem em pt-BR quando o plano não cobre).
 * Pagamento: com o Pix ligado no servidor (GET
 * /me/plan-payments/config), o botão de cada plano pago abre o
 * checkout Pix (Mercado Pago) e o plano libera sozinho ao
 * confirmar; o contato abaixo vira caminho secundário. Pix
 * desligado, o botão chama a equipe pelo contato e a ativação é
 * manual (a administração troca o plano da conta no painel
 * /admin, aba Usuários/Pagamentos). Os textos da página servem
 * aos dois estados, sem prometer o que estiver desligado.
 *
 * Divisão de recursos:
 * - Essencial (grátis): local publicado e o básico.
 * - Plus: cupons, agenda de eventos e reservas.
 * - Pro: tudo do Plus + pontos/recompensa, câmeras, métricas,
 *   avisos push de divulgação para quem favoritou o local, a
 *   agenda de verdade do estúdio de beleza (profissionais, horários
 *   livres e confirmação automática) e a comanda digital (pedido
 *   pelo cardápio com validação no local, tipos de comida).
 * - Multi: o Pro valendo para vários locais da mesma conta
 *   (até MULTI_PLACE_LIMIT; acima disso, falar com a equipe).
 */

/** Ids de plano como o backend devolve em `plan` (GET /me e admin). */
export type PlanId = 'essential' | 'plus' | 'pro' | 'multi';

/** Recursos traváveis por plano, como o backend devolve em `planFeatures`. */
export type PlanFeatureKey =
  | 'coupons'
  | 'events'
  | 'reservations'
  | 'points'
  | 'cameras'
  | 'metrics'
  | 'pushMarketing'
  | 'studioBooking'
  | 'menuOrdering';

/** Espelho do `planFeatures` do perfil: true = o plano atual libera. */
export interface PlanFeatures {
  coupons: boolean;
  events: boolean;
  reservations: boolean;
  points: boolean;
  cameras: boolean;
  metrics: boolean;
  pushMarketing: boolean;
  /** Agenda de estúdio (profissionais + horários livres); ausente em API antiga. */
  studioBooking?: boolean;
  /** Comanda digital (pedido pelo cardápio); ausente em API antiga. */
  menuOrdering?: boolean;
}

/**
 * Contato comercial dos botões "Quero o Plus/Pro/Multi" (fornecido
 * pelo Claudio para a página de planos).
 * - whatsapp: DDD + número, só dígitos (o DDI 55 é acrescentado na
 *   hora de montar o link wa.me; se já vier com 55 na frente, usa
 *   como está). Vazio = cai para o e-mail.
 * - email: usado se o WhatsApp estiver vazio. Os dois vazios = a
 *   página mostra o placeholder honesto de canal a definir.
 */
export const PLANS_CONTACT = {
  whatsapp: '13992140115',
  email: 'claudiojrs1993@gmail.com',
};

/** Preços mensais em reais (Plus/Pro por local; Multi por conta). */
export const PLUS_MONTHLY_PRICE_BRL = 29.9;
export const PRO_MONTHLY_PRICE_BRL = 49.9;
export const MULTI_MONTHLY_PRICE_BRL = 99.9;

/** Quantos locais da conta o Multi cobre com o Pro. Editável aqui. */
export const MULTI_PLACE_LIMIT = 10;

export interface PlanCard {
  id: PlanId;
  name: string;
  audience: string;
  /** Preço mensal em reais; 0 = grátis. */
  monthlyPriceBrl: number;
  priceNote: string;
  tagline: string;
  highlights: string[];
  featured?: boolean;
  /** Selo no topo do card (ex.: "Para vender mais"). */
  badge?: string;
}

/** Os 4 planos do dono, na ordem da página /planos. */
export const PLAN_CARDS: PlanCard[] = [
  {
    id: 'essential',
    name: 'Essencial',
    audience: 'Para o dono do local',
    monthlyPriceBrl: 0,
    priceNote: 'grátis, por local',
    tagline: 'Seu local na Maré, sem risco e sem mensalidade.',
    highlights: [
      'Local no mapa e na busca, com selo de verificado',
      'Foto e galeria, endereço e como chegar',
      'Horários e “aberto agora” automáticos',
      'Cardápio, lista de serviços ou catálogo de produtos com preços',
      'Movimento ao vivo (tranquilo, moderado, cheio)',
      'Avaliações dos visitantes, com resposta do dono',
    ],
  },
  {
    id: 'plus',
    name: 'Plus',
    audience: 'Para o dono que quer movimento',
    monthlyPriceBrl: PLUS_MONTHLY_PRICE_BRL,
    priceNote: 'por mês, por local — sem fidelidade',
    tagline: 'Cupom, agenda e reserva para encher a casa.',
    highlights: [
      'Tudo do Essencial',
      'Cupons de desconto com código e QR',
      'Agenda de eventos e happy hour',
      'Reservas de mesa, vaga ou horário',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    audience: 'Para o dono que quer vender mais',
    monthlyPriceBrl: PRO_MONTHLY_PRICE_BRL,
    priceNote: 'por mês, por local — sem fidelidade',
    tagline: 'As ferramentas que trazem o cliente de volta.',
    featured: true,
    badge: 'Para vender mais',
    highlights: [
      'Tudo do Plus',
      'Pontos e fidelidade para o cliente voltar',
      'Câmeras ao vivo do local',
      'Métricas: visitas, cliques e conversão',
      'Avisos push para quem favoritou seu local',
      'Agenda do estúdio: profissionais, horários livres e confirmação automática',
      'Comanda digital: pedido pelo cardápio com código ou QR da mesa',
    ],
  },
  {
    id: 'multi',
    name: 'Multi',
    audience: 'Para quem tem vários locais',
    monthlyPriceBrl: MULTI_MONTHLY_PRICE_BRL,
    priceNote: `por mês, na conta — Pro em até ${MULTI_PLACE_LIMIT} locais`,
    tagline: 'Um plano só para a rede inteira.',
    highlights: [
      'Tudo do Pro em cada local',
      `Vale para até ${MULTI_PLACE_LIMIT} locais da mesma conta`,
      `Mais de ${MULTI_PLACE_LIMIT} locais? Fale com a equipe`,
      'Sem fidelidade',
    ],
  },
];

/** Visitante: faixa separada na página, sem virar card de plano. */
export const VISITOR_PLAN = {
  name: 'Visitante',
  text: 'Para quem usa a cidade é grátis para sempre — buscar no mapa, favoritar, avaliar, pegar cupom, juntar pontos e reservar, com ou sem conta. Quem paga é o local, não quem usa.',
};

/** Linha do comparativo: true = incluído, false = não incluído,
 *  texto = detalhe curto no lugar do check. */
export interface PlanFeatureRow {
  label: string;
  essential: boolean | string;
  plus: boolean | string;
  pro: boolean | string;
  multi: boolean | string;
}

export const PLAN_FEATURES: PlanFeatureRow[] = [
  { label: 'Local publicado com foto, horário e cardápio/serviços/produtos', essential: true, plus: true, pro: true, multi: true },
  { label: 'Movimento ao vivo e selo de verificado', essential: true, plus: true, pro: true, multi: true },
  { label: 'Avaliações dos visitantes, com resposta do dono', essential: true, plus: true, pro: true, multi: true },
  { label: 'Cupons de desconto com código e QR', essential: false, plus: true, pro: true, multi: true },
  { label: 'Agenda de eventos e happy hour', essential: false, plus: true, pro: true, multi: true },
  { label: 'Receber reservas pelo aplicativo', essential: false, plus: true, pro: true, multi: true },
  { label: 'Pontos e recompensa de fidelidade', essential: false, plus: false, pro: true, multi: true },
  { label: 'Câmeras ao vivo do local', essential: false, plus: false, pro: true, multi: true },
  { label: 'Métricas do local (visitas e cliques)', essential: false, plus: false, pro: true, multi: true },
  { label: 'Avisos push para quem favoritou o local', essential: false, plus: false, pro: true, multi: true },
  { label: 'Agenda do estúdio (profissionais, horários livres e confirmação automática)', essential: false, plus: false, pro: true, multi: true },
  { label: 'Comanda digital (pedido pelo cardápio, sem pagamento pelo app)', essential: false, plus: false, pro: true, multi: true },
  {
    label: 'Locais cobertos',
    essential: 'grátis por local',
    plus: 'por local',
    pro: 'por local',
    multi: `até ${MULTI_PLACE_LIMIT} locais`,
  },
  { label: 'Destaque na busca da região', essential: false, plus: false, pro: 'em breve', multi: 'em breve' },
];

export const PLAN_FAQS: { question: string; answer: string }[] = [
  {
    question: 'Visitante paga alguma coisa?',
    answer:
      'Não. Buscar, favoritar, avaliar, pegar cupom, juntar pontos e reservar é grátis para sempre — com ou sem conta. Quem sustenta a Maré são os planos dos locais.',
  },
  {
    question: 'Preciso pagar para meu local aparecer?',
    answer:
      'Não. No plano Essencial, gratuito, seu local entra no mapa e na busca com foto, horário, cardápio, serviços ou catálogo de produtos e avaliações. Os planos pagos são opcionais: o Plus libera cupons, agenda e reservas; o Pro soma pontos, câmeras, métricas, avisos push e a agenda do estúdio (profissionais, horários livres e confirmação automática).',
  },
  {
    question: 'Como assino o Plus, o Pro ou o Multi?',
    answer:
      'Toque no botão do plano aqui na página: quando o pagamento por Pix estiver disponível, você paga na hora (QR ou copia-e-cola, na sua conta) e o plano libera assim que o pagamento confirmar. Se preferir, fale com a gente no WhatsApp (ou por e-mail) que a equipe ativa para você. Sem fidelidade: é uma mensalidade por vez, renovada quando você quiser.',
  },
  {
    question: 'O preço é por local ou por conta?',
    answer: `Plus e Pro são por local: cada estabelecimento paga a sua mensalidade. O Multi é por conta e cobre o Pro em até ${MULTI_PLACE_LIMIT} locais da mesma conta por um valor só — acima disso, fale com a equipe para combinar.`,
  },
  {
    question: 'Tenho vários locais. Qual plano vale a pena?',
    answer: `Se são até ${MULTI_PLACE_LIMIT} locais e você quer as ferramentas do Pro em todos, o Multi sai mais barato que pagar o Pro local a local. Com um local só, o Pro; querendo só cupom, agenda e reserva, o Plus.`,
  },
  {
    question: 'Posso cancelar ou voltar para o Essencial?',
    answer:
      'Pode, sem fidelidade e sem multa. Voltando para o Essencial, o local continua publicado e gratuito — você só perde as ferramentas pagas para criar coisas novas. Cupom que já foi criado continua valendo até expirar, e o que já existe (cupons, eventos, reservas, câmeras) continua visível no seu painel.',
  },
];

/** Nome exibido e preço de um plano, a partir do id do backend. */
export function planCard(plan: PlanId): PlanCard {
  return PLAN_CARDS.find((card) => card.id === plan) ?? PLAN_CARDS[0];
}

/** Id válido de plano? (o backend pode mandar texto qualquer). */
export function isPlanId(value: unknown): value is PlanId {
  return value === 'essential' || value === 'plus' || value === 'pro' || value === 'multi';
}

/** Nome do plano para exibir; desconhecido/ausente = Essencial. */
export function planName(plan: string | null | undefined): string {
  return isPlanId(plan) ? planCard(plan).name : 'Essencial';
}

/** O que cada plano libera (espelho da regra do backend). */
export function featuresForPlan(plan: PlanId): PlanFeatures {
  const plusUp = plan === 'plus' || plan === 'pro' || plan === 'multi';
  const proUp = plan === 'pro' || plan === 'multi';
  return {
    coupons: plusUp,
    events: plusUp,
    reservations: plusUp,
    points: proUp,
    cameras: proUp,
    metrics: proUp,
    pushMarketing: proUp,
    studioBooking: proUp,
    menuOrdering: proUp,
  };
}

/**
 * Recursos efetivos a partir do perfil: `planFeatures` do backend
 * manda; sem ele, deriva do `plan`. Sem nenhum dos dois (API antiga,
 * perfil ainda não carregado) devolve null = "não sabemos" — as telas
 * NÃO mostram cadeado nesse caso, para não travar ninguém por engano
 * numa publicação em que o front subiu antes do backend.
 */
export function resolvePlanFeatures(
  plan: string | null | undefined,
  planFeatures: Partial<PlanFeatures> | null | undefined,
): PlanFeatures | null {
  if (!isPlanId(plan) && !planFeatures) return null;
  const base = isPlanId(plan)
    ? featuresForPlan(plan)
    : {
        coupons: false,
        events: false,
        reservations: false,
        points: false,
        cameras: false,
        metrics: false,
        pushMarketing: false,
        studioBooking: false,
        menuOrdering: false,
      };
  if (!planFeatures) return base;
  const resolved = { ...base };
  (Object.keys(resolved) as PlanFeatureKey[]).forEach((key) => {
    if (typeof planFeatures[key] === 'boolean') resolved[key] = planFeatures[key];
  });
  return resolved;
}

/** Plano mínimo que libera cada recurso (para o convite de upgrade). */
export const PLAN_FEATURE_MIN_PLAN: Record<PlanFeatureKey, PlanId> = {
  coupons: 'plus',
  events: 'plus',
  reservations: 'plus',
  points: 'pro',
  cameras: 'pro',
  metrics: 'pro',
  pushMarketing: 'pro',
  studioBooking: 'pro',
  menuOrdering: 'pro',
};

/** Título e explicação de cada recurso, para o cadeado das telas. */
export const PLAN_FEATURE_INFO: Record<PlanFeatureKey, { label: string; blurb: string }> = {
  coupons: {
    label: 'Cupons',
    blurb: 'Crie campanhas de desconto com código e QR para o cliente pegar no celular e usar no balcão.',
  },
  events: {
    label: 'Agenda de eventos',
    blurb: 'Publique happy hour, música ao vivo e eventos do local, com selo de hoje/agora na busca.',
  },
  reservations: {
    label: 'Reservas',
    blurb: 'Receba pedidos de mesa, vaga ou horário pelo aplicativo e confirme ou recuse por aqui.',
  },
  points: {
    label: 'Pontos e recompensa',
    blurb: 'Transforme cupom em recompensa de fidelidade: o cliente junta pontos e troca no seu local.',
  },
  cameras: {
    label: 'Câmeras ao vivo',
    blurb: 'Mostre o movimento do local ao vivo na página pública, para o cliente decidir antes de sair de casa.',
  },
  metrics: {
    label: 'Métricas',
    blurb: 'Veja quantas pessoas viram seu local na busca, abriram a página e chamaram no WhatsApp.',
  },
  pushMarketing: {
    label: 'Avisos push para clientes',
    blurb: 'Avise no celular de quem favoritou seu local quando sair cupom ou evento novo.',
  },
  studioBooking: {
    label: 'Agenda do estúdio',
    blurb: 'Profissionais com jornada própria, horários livres calculados na hora e confirmação automática ou manual para o cliente agendar sozinho.',
  },
  menuOrdering: {
    label: 'Comanda digital',
    blurb: 'O cliente pede pelo cardápio no celular, validando com o código do local ou o QR da mesa — e a conta fecha no local, sem pagamento pelo aplicativo.',
  },
};

/**
 * Link do botão de um plano pago: WhatsApp se preenchido (DDI 55
 * acrescentado quando o número vem só com DDD), senão e-mail, senão
 * null (a página mostra o placeholder honesto). A mensagem já vai
 * pronta, nomeando o plano e o preço.
 */
export function planContactUrl(plan: PlanId): string | null {
  const card = planCard(plan);
  const price =
    card.monthlyPriceBrl > 0 ? ` (${planPriceLabel(card.monthlyPriceBrl)}/mês)` : '';
  const message = encodeURIComponent(
    `Olá! Quero ativar o plano ${card.name} da Maré${price} no meu local. Podem me passar os próximos passos?`,
  );
  let whatsapp = PLANS_CONTACT.whatsapp.replace(/\D/g, '');
  if (whatsapp.length === 10 || whatsapp.length === 11) whatsapp = `55${whatsapp}`;
  if (whatsapp) return `https://wa.me/${whatsapp}?text=${message}`;
  const email = PLANS_CONTACT.email.trim();
  if (email) {
    return `mailto:${email}?subject=${encodeURIComponent(`Quero o ${card.name} da Maré`)}&body=${message}`;
  }
  return null;
}

/** Compat: link do Pro (nome antigo, de quando só havia Essencial × Pro). */
export function proContactUrl(): string | null {
  return planContactUrl('pro');
}

/** "Grátis" ou "R$ 29,90" a partir do preço mensal. */
export function planPriceLabel(monthlyPriceBrl: number): string {
  if (monthlyPriceBrl <= 0) return 'Grátis';
  return monthlyPriceBrl.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: Number.isInteger(monthlyPriceBrl) ? 0 : 2,
    maximumFractionDigits: Number.isInteger(monthlyPriceBrl) ? 0 : 2,
  });
}
