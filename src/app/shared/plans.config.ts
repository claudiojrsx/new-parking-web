/**
 * Planos da Maré — ÚNICO lugar para ajustar preço, contato e textos
 * da página pública /planos. Para mudar qualquer valor, edite só
 * este arquivo (comentários em pt-BR) e publique o front de novo;
 * nenhum outro arquivo precisa ser tocado.
 *
 * Estado atual (29/12/2026): a página é vitrine. Ainda NÃO há
 * pagamento online nem trava de recursos por plano — todo local
 * aprovado usa tudo. O botão "Quero o Pro" chama a equipe pelo
 * contato abaixo e a ativação é feita manualmente. Quando a
 * cobrança existir, a trava entraria no backend (plano por local,
 * conferido nos endpoints de cupons/reservas/agenda/câmeras/
 * métricas) e esta página passaria a apontar para o checkout.
 */

/** Contato comercial exibido no botão "Quero o Pro".
 *  TODO(Claudio): preencher com o contato real antes de divulgar.
 *  - whatsapp: só dígitos com DDI+DDD, ex. '5513999999999'
 *    (vazio = botão mostra "canal a definir", sem inventar número)
 *  - email: ex. 'contato@mare.exemplo' (usado se o WhatsApp estiver vazio)
 */
export const PLANS_CONTACT = {
  whatsapp: '',
  email: '',
};

/** Preço mensal do Pro por local, em reais. Valor inicial de
 *  referência (R$ 39), ajustável aqui a qualquer momento. */
export const PRO_MONTHLY_PRICE_BRL = 39;

export interface PlanCard {
  id: 'visitor' | 'essential' | 'pro';
  name: string;
  audience: string;
  /** Preço mensal em reais; 0 = grátis. */
  monthlyPriceBrl: number;
  priceNote: string;
  tagline: string;
  highlights: string[];
  featured?: boolean;
}

export const PLAN_CARDS: PlanCard[] = [
  {
    id: 'visitor',
    name: 'Visitante',
    audience: 'Para quem usa a cidade',
    monthlyPriceBrl: 0,
    priceNote: 'grátis para sempre, sem precisar de conta',
    tagline: 'Quem paga é o local, não quem usa.',
    highlights: [
      'Buscar locais no mapa, com filtros e “aberto agora”',
      'Favoritar e avaliar',
      'Pegar cupons e juntar pontos',
      'Reservar mesa, vaga ou horário',
      'Avisos no celular (com conta gratuita)',
    ],
  },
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
      'Cardápio ou lista de serviços com preços',
      'Movimento ao vivo (tranquilo, moderado, cheio)',
      'Avaliações dos visitantes, com resposta do dono',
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
    highlights: [
      'Tudo do Essencial',
      'Cupons de desconto com código e QR',
      'Pontos e fidelidade para o cliente voltar',
      'Reservas de mesa, vaga ou horário',
      'Agenda de eventos e happy hour',
      'Câmeras ao vivo do local',
      'Métricas: visitas, cliques e conversão',
      'Avisos push para quem favoritou seu local',
    ],
  },
];

/** Linha do comparativo: true = incluído, false = não incluído,
 *  texto = detalhe curto no lugar do check. */
export interface PlanFeatureRow {
  label: string;
  visitor: boolean | string;
  essential: boolean | string;
  pro: boolean | string;
}

export const PLAN_FEATURES: PlanFeatureRow[] = [
  { label: 'Buscar e ver locais no mapa', visitor: true, essential: true, pro: true },
  { label: 'Favoritos, avaliações e cupons', visitor: true, essential: false, pro: false },
  { label: 'Reservar mesa, vaga ou horário', visitor: true, essential: false, pro: false },
  { label: 'Local publicado com foto, horário e cardápio/serviços', visitor: false, essential: true, pro: true },
  { label: 'Movimento ao vivo e selo de verificado', visitor: false, essential: true, pro: true },
  { label: 'Cupons e pontos de fidelidade', visitor: false, essential: false, pro: true },
  { label: 'Receber reservas pelo aplicativo', visitor: false, essential: false, pro: true },
  { label: 'Agenda de eventos e happy hour', visitor: false, essential: false, pro: true },
  { label: 'Câmeras ao vivo do local', visitor: false, essential: false, pro: true },
  { label: 'Métricas do local (visitas e cliques)', visitor: false, essential: false, pro: true },
  { label: 'Avisos push para clientes', visitor: false, essential: false, pro: true },
  { label: 'Destaque na busca da região', visitor: false, essential: false, pro: 'em breve' },
];

export const PLAN_FAQS: { question: string; answer: string }[] = [
  {
    question: 'Visitante paga alguma coisa?',
    answer:
      'Não. Buscar, favoritar, avaliar, pegar cupom e reservar é grátis para sempre — com ou sem conta. Quem sustenta a Maré é o plano Pro dos locais.',
  },
  {
    question: 'Preciso pagar para meu local aparecer?',
    answer:
      'Não. No plano Essencial, gratuito, seu local entra no mapa e na busca com foto, horário, cardápio ou serviços e avaliações. O Pro é opcional, para quem quer cupons, reservas, agenda, câmeras e métricas.',
  },
  {
    question: 'Como assino o Pro?',
    answer:
      'Por enquanto a ativação é feita pela equipe: toque em “Quero o Pro”, fale com a gente e ativamos no seu local. Ainda não há cobrança automática dentro do aplicativo.',
  },
  {
    question: 'Posso cancelar quando quiser?',
    answer:
      'Pode, sem fidelidade e sem multa. Cancelando, o local continua publicado no plano Essencial, gratuito — você só perde as ferramentas do Pro.',
  },
  {
    question: 'O preço é por local ou por conta?',
    answer:
      'Por local. Se você tem mais de um estabelecimento, cada um pode estar no plano que fizer sentido para ele.',
  },
];

/** Link do botão "Quero o Pro": WhatsApp se preenchido, senão
 *  e-mail, senão null (a página mostra o placeholder honesto). */
export function proContactUrl(): string | null {
  const message = encodeURIComponent(
    'Olá! Quero ativar o plano Pro da Maré no meu local. Podem me passar os próximos passos?',
  );
  const whatsapp = PLANS_CONTACT.whatsapp.replace(/\D/g, '');
  if (whatsapp) return `https://wa.me/${whatsapp}?text=${message}`;
  const email = PLANS_CONTACT.email.trim();
  if (email) return `mailto:${email}?subject=${encodeURIComponent('Quero o Pro da Maré')}&body=${message}`;
  return null;
}

/** "Grátis" ou "R$ 39" a partir do preço mensal. */
export function planPriceLabel(monthlyPriceBrl: number): string {
  if (monthlyPriceBrl <= 0) return 'Grátis';
  return monthlyPriceBrl.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: Number.isInteger(monthlyPriceBrl) ? 0 : 2,
  });
}
