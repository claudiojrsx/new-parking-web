/** Models espelhando os DTOs de Parking.Application/Dtos do backend. */

import type { AmenityCode } from './amenities';
import type { LiveStatus, PlaceType } from './place-type';
import type { PlanFeatures, PlanId } from './plans.config';

export type { AmenityCode, LiveStatus, PlaceType };
export type { PlanFeatures, PlanId };

/** Como a conta nasce: visitante (na hora) ou dono (passa por análise). */
export type AccountType = 'visitor' | 'owner';

/**
 * Acesso de dono de estabelecimento:
 * none = nunca pediu (visitante), pending = solicitação em análise,
 * approved = pode cadastrar locais, rejected = recusado (pode corrigir
 * e reenviar). Visitante não passa por aprovação; conta é uma só.
 */
export type OwnerAccessStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** Dados do estabelecimento na solicitação de acesso de dono. */
export interface OwnerRequestRequest {
  establishmentName: string;
  placeType: PlaceType;
  city: string;
  /** Telefone/WhatsApp de contato, como digitado (com DDD). */
  phone: string;
}

/** Solicitação de dono como a API devolve (em user/GET /me). */
export interface OwnerRequestResponse {
  establishmentName: string;
  placeType: PlaceType;
  city: string;
  phone: string;
  /** Motivo da recusa; null sem recusa. */
  rejectionReason: string | null;
  requestedAtUtc: string;
  /** Quando a administração decidiu; null enquanto aguarda. */
  reviewedAtUtc: string | null;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  accountType: AccountType;
  /** Obrigatório quando accountType é 'owner'; omitido p/ visitante. */
  ownerRequest?: OwnerRequestRequest;
}

export interface GoogleLoginRequest {
  idToken: string;
  accountType?: AccountType;
  ownerRequest?: OwnerRequestRequest;
}

export interface GoogleAuthConfig {
  enabled: boolean;
  clientId: string | null;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  newPassword: string;
}

/** Resposta simples dos fluxos de recuperação de senha. */
export interface MessageResponse {
  message: string;
}

export interface UserResponse {
  id: string;
  name: string;
  email: string;
  /** Quantos locais a conta tem (vem de GET /me; ausente no login antigo). */
  placesCount?: number;
  /** Administra a Maré (painel /admin); ausente em API antiga = não admin. */
  isAdmin?: boolean;
  /** Acesso de dono; ausente em API antiga/retrato salvo antigo. */
  ownerAccessStatus?: OwnerAccessStatus;
  /** Pode cadastrar locais (dono aprovado ou admin). */
  canCreatePlaces?: boolean;
  /** Solicitação de dono enviada; null/ausente se nunca pediu. */
  ownerRequest?: OwnerRequestResponse | null;
  /** Plano da conta (essential/plus/pro/multi); ausente em API antiga. */
  plan?: PlanId;
  /** Validade do plano pago; null/ausente = sem validade (Essencial). */
  planExpiresAtUtc?: string | null;
  /** Recursos que o plano atual libera; ausente em API antiga. */
  planFeatures?: PlanFeatures;
  /** Foto de perfil; null/ausente (API antiga) = iniciais do nome. */
  avatarUrl?: string | null;
}

/**
 * Conta do visitante/dono (GET /me) — uma conta só para os dois papéis.
 * Conta é OPCIONAL: sem login, favoritos/cupons/avaliações vivem no
 * aparelho; com login, vivem no servidor e seguem a pessoa.
 */
export interface MeResponse {
  id: string;
  name: string;
  email: string;
  placesCount: number;
  /** Administra a Maré (painel /admin); ausente em API antiga = não admin. */
  isAdmin?: boolean;
  /** Acesso de dono; ausente em API antiga. */
  ownerAccessStatus?: OwnerAccessStatus;
  /** Pode cadastrar locais (dono aprovado ou admin). */
  canCreatePlaces?: boolean;
  /** Solicitação de dono enviada; null/ausente se nunca pediu. */
  ownerRequest?: OwnerRequestResponse | null;
  /** Plano da conta (essential/plus/pro/multi); ausente em API antiga. */
  plan?: PlanId;
  /** Validade do plano pago; null/ausente = sem validade (Essencial). */
  planExpiresAtUtc?: string | null;
  /** Recursos que o plano atual libera; ausente em API antiga. */
  planFeatures?: PlanFeatures;
  /** Foto de perfil; null/ausente (API antiga) = iniciais do nome. */
  avatarUrl?: string | null;
}

/** PATCH /me — hoje só o nome é editável (e-mail é a identidade). */
export interface UpdateMeRequest {
  name: string;
}

/**
 * POST /me/avatar (multipart, campo `file`): a API pode devolver o
 * perfil inteiro (MeResponse) ou só a foto nova neste formato — o
 * front trata os dois. DELETE /me/avatar remove a foto.
 */
export interface AvatarResponse {
  avatarUrl: string | null;
}

/** POST /me/change-password. */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

/**
 * DELETE /me. Se a conta tiver locais e confirmDeletePlaces não vier
 * true, a API responde 409 { error, placesCount } e nada é apagado.
 */
export interface DeleteMeRequest {
  password: string;
  confirmDeletePlaces: boolean;
}

/** Favorito da conta (GET /me/favorites e retorno do merge). */
export interface FavoriteResponse {
  parkingLotId: string;
  createdAt: string;
}

/**
 * Avaliação da conta (GET /me/reviews): o ReviewResponse de sempre,
 * com o nome do local quando a API o inclui (para a lista não precisar
 * de uma chamada por avaliação).
 */
export interface MyReviewResponse extends ReviewResponse {
  placeName?: string | null;
}

/** PATCH /me/reviews/{id} — mesmos campos editáveis da avaliação pública. */
export interface UpdateMyReviewRequest {
  rating: number;
  authorName: string;
  comment: string | null;
}

export interface AuthResponse {
  token: string;
  expiresAt: string;
  user: UserResponse;
}

export interface PriceTableRequest {
  firstHour: number;
  additionalHour: number;
  dailyRate: number | null;
  monthlyRate: number | null;
}

/**
 * Horário de um dia da semana (dayOfWeek: 0 = domingo … 6 = sábado).
 * Fechado, 24 horas ou personalizado com opensAt/closesAt "HH:mm"
 * (fechar antes de abrir = virada de madrugada, ex.: 18:00–02:00).
 */
export interface OpeningHourRequest {
  dayOfWeek: number;
  opensAt: string | null;
  closesAt: string | null;
  isClosed: boolean;
  is24Hours: boolean;
}

export type OpeningHourResponse = OpeningHourRequest;

export interface UpsertParkingLotRequest {
  /**
   * Tipo do local. Obrigatório no cadastro; imutável na edição
   * (omitir ou repetir o mesmo valor).
   */
  type?: PlaceType;
  name: string;
  address: string;
  neighborhood: string | null;
  /** CEP opcional normalizado "00000-000"; null = sem CEP (limpa na edição). */
  postalCode?: string | null;
  latitude: number;
  longitude: number;
  phone: string | null;
  whatsApp: string | null;
  /** Texto livre legado; o front não edita mais (null preserva o atual na edição). */
  openingHours: string | null;
  /**
   * Horário estruturado: null = não mexe; [] = remove;
   * 7 dias = substitui a semana inteira.
   */
  weeklyHours: OpeningHourRequest[] | null;
  /**
   * Comodidades pelos códigos da API (covered, pix...). Na edição,
   * null = não mexe; [] limpa; lista preenchida substitui o conjunto.
   */
  amenities: AmenityCode[] | null;
  /**
   * Descrição do local (máx. 600). Na edição, omitido/null preserva;
   * "" limpa.
   */
  description?: string | null;
  /**
   * Faixa de preço 1–4 ($–$$$$), só nos tipos que não são estacionamento. Na edição,
   * omitido/null preserva; 0 limpa.
   */
  priceLevel?: number | null;
  /** Movimento agora inicial/atual (tipos que não são estacionamento); omitido/null preserva. */
  liveStatus?: LiveStatus | null;
  /** Tags (máx. 8, 2–30 caracteres). Na edição, omitido/null preserva; [] limpa. */
  tags?: string[] | null;
  /** Só estacionamento; os demais tipos enviam null. */
  priceTable: PriceTableRequest | null;
  /** Só estacionamento; os demais tipos enviam null. */
  totalSpots: number | null;
  availableSpots: number | null;
}

/** Controle rápido do movimento agora: PATCH /parking-lots/{id}/live-status. */
export interface UpdateLiveStatusRequest {
  liveStatus: LiveStatus;
}

export interface UpdateAvailabilityRequest {
  availableSpots: number;
}

export interface PriceTableResponse {
  firstHour: number;
  additionalHour: number;
  dailyRate: number | null;
  monthlyRate: number | null;
}

export interface AvailabilityResponse {
  totalSpots: number;
  availableSpots: number;
  updatedAt: string;
}

/** Uma foto da galeria, na ordem de exibição (a primeira é a capa). */
export interface ParkingLotPhotoResponse {
  id: string;
  /** Caminho relativo (/uploads/...); resolva com resolvePhotoUrl. */
  url: string;
  sortOrder: number;
}

/**
 * Aprovação do local pela administração:
 * pending = aguardando aprovação (fora da busca pública),
 * approved = no ar (visível; selo "Local verificado"),
 * rejected = recusado (dono corrige e reenvia),
 * suspended = suspenso pela administração (fora da busca).
 */
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

/** Transferência de local para outra conta dona (POST /parking-lots/{id}/transfer). */
export interface TransferPlaceRequest {
  email: string;
  confirmEmail: string;
}

export interface TransferPlaceResponse {
  placeId: string;
  placeName: string;
  type: PlaceType;
  approvalStatus: ApprovalStatus;
  previousOwnerId: string;
  previousOwnerName: string;
  previousOwnerEmail: string;
  newOwnerId: string;
  newOwnerName: string;
  newOwnerEmail: string;
  message: string;
}

export interface ParkingLotResponse {
  id: string;
  ownerId: string;
  /** Tipo do local: estacionamento, quiosque, bar, pizzaria, café, sorveteria, padaria, churrascaria, estúdio de beleza ou perfumaria. */
  type: PlaceType;
  name: string;
  address: string;
  neighborhood: string | null;
  /** CEP normalizado "00000-000"; null/ausente = não informado. */
  postalCode?: string | null;
  latitude: number;
  longitude: number;
  phone: string | null;
  whatsApp: string | null;
  openingHours: string | null;
  /** Foto de capa (primeira da galeria); null sem fotos. */
  photoUrl: string | null;
  /** Galeria ordenada (até 8; a primeira é a capa); vazio = sem fotos. */
  photos: ParkingLotPhotoResponse[];
  /** Quantidade de fotos da galeria. */
  photoCount: number;
  /** Comodidades pelos códigos da API; vazio = nenhuma. */
  amenities: AmenityCode[];
  /** Descrição do local; null = não informada. */
  description: string | null;
  /** Faixa de preço 1–4 ($–$$$$), só nos tipos que não são estacionamento; null = não informada. */
  priceLevel: number | null;
  /** Movimento agora (tipos que não são estacionamento); unknown = não informado. */
  liveStatus: LiveStatus;
  /** Quando o movimento foi atualizado; null = nunca. */
  liveStatusUpdatedAt: string | null;
  /** Tags do local (máx. 8); vazio = nenhuma. */
  tags: string[];
  isActive: boolean;
  /** Só estacionamento; null nos demais tipos. */
  priceTable: PriceTableResponse | null;
  /** Só estacionamento; null nos demais tipos. */
  availability: AvailabilityResponse | null;
  /** Horário estruturado (segunda a domingo); vazio = não informado. */
  weeklyHours: OpeningHourResponse[];
  /** Aberto agora (America/Sao_Paulo); null = horário não informado. */
  isOpenNow: boolean | null;
  openingStatusLabel: string | null;
  todayHoursLabel: string | null;
  /** Média das avaliações visíveis (1–5); null sem avaliações. */
  averageRating: number | null;
  /** Quantidade de avaliações visíveis. */
  reviewCount: number;
  /** Tem cardápio/serviços/produtos com itens (estacionamento sempre false). */
  hasMenu: boolean;
  /** Quantidade de itens do cardápio. */
  menuItemCount: number;
  /** Tem câmera pública ao vivo (qualquer tipo de local). */
  hasLiveCamera: boolean;
  /** Quantidade de câmeras públicas ao vivo. */
  liveCameraCount: number;
  /** Tem campanha de cupom ativa (pegável agora); ausente em API antiga. */
  hasCoupon?: boolean;
  /** Quantidade de campanhas de cupom ativas; ausente em API antiga. */
  couponCount?: number;
  /** Quantidade de eventos da agenda (ativos e pausados); ausente em API antiga. */
  eventCount?: number;
  /** Reserva de mesa/vaga/horário ligada neste local; ausente em API antiga = desligada. */
  reservationsEnabled?: boolean;
  /** Capacidade simultânea de reservas (mesas/vagas/horários); ausente em API antiga. */
  reservationCapacity?: number;
  /** Pedidos de reserva aguardando decisão do dono (badge em Meus locais). */
  pendingReservationsCount?: number;
  /** Agenda de verdade do estúdio ligada; ausente em API antiga = desligada. */
  studioBookingEnabled?: boolean;
  /** Confirmação automática da agenda do estúdio; ausente = manual. */
  studioAutoConfirm?: boolean;
  /** Passo da grade de horários do estúdio, em minutos; ausente = 30. */
  slotStepMinutes?: number;
  /** Antecedência mínima para agendar no estúdio, em minutos; ausente = 60. */
  minLeadMinutes?: number;
  /** Aprovação (visão do dono); ausente em API antiga = tratar como no ar. */
  approvalStatus?: ApprovalStatus;
  /** Motivo da recusa (ou da suspensão); null sem recusa/suspensão. */
  rejectionReason?: string | null;
  /** Quando foi enviado (ou reenviado) para aprovação; null se não consta. */
  submittedAtUtc?: string | null;
  /** Quando a administração decidiu; null enquanto aguarda. */
  reviewedAtUtc?: string | null;
  /** Aprovado pela administração = selo "Local verificado". */
  isVerified?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Visão pública de um local (GET /public/parking-lots) — sem dados do dono. */
export interface PublicParkingLotResponse {
  id: string;
  /** Tipo do local: estacionamento, quiosque, bar, pizzaria, café, sorveteria, padaria, churrascaria, estúdio de beleza ou perfumaria. */
  type: PlaceType;
  name: string;
  address: string;
  neighborhood: string | null;
  /** CEP normalizado "00000-000"; null/ausente = não informado. */
  postalCode?: string | null;
  latitude: number;
  longitude: number;
  phone: string | null;
  whatsApp: string | null;
  openingHours: string | null;
  /** Foto de capa (primeira da galeria); null sem fotos. */
  photoUrl: string | null;
  /** Galeria ordenada (até 8; a primeira é a capa); vazio = sem fotos. */
  photos: ParkingLotPhotoResponse[];
  /** Quantidade de fotos da galeria. */
  photoCount: number;
  /** Comodidades pelos códigos da API; vazio = nenhuma. */
  amenities: AmenityCode[];
  /** Descrição do local; null = não informada. */
  description: string | null;
  /** Faixa de preço 1–4 ($–$$$$), só nos tipos que não são estacionamento; null = não informada. */
  priceLevel: number | null;
  /** Movimento agora (tipos que não são estacionamento); unknown = não informado. */
  liveStatus: LiveStatus;
  /** Quando o movimento foi atualizado; null = nunca. */
  liveStatusUpdatedAt: string | null;
  /** Tags do local (máx. 8); vazio = nenhuma. */
  tags: string[];
  /** Só estacionamento; null nos demais tipos. */
  priceTable: PriceTableResponse | null;
  /** Só estacionamento; null nos demais tipos. */
  availability: AvailabilityResponse | null;
  /** Horário estruturado (segunda a domingo); vazio = não informado. */
  weeklyHours: OpeningHourResponse[];
  /** Aberto agora (America/Sao_Paulo); null = horário não informado. */
  isOpenNow: boolean | null;
  /** Ex.: "Aberto agora · fecha às 22:00", "Fechado · abre amanhã às 08:00". */
  openingStatusLabel: string | null;
  /** Horário de hoje: "08:00–22:00", "24 horas" ou "Fechado". */
  todayHoursLabel: string | null;
  /** Distância em km até o ponto de referência da busca; null sem coordenadas. */
  distanceKm: number | null;
  /** Média das avaliações visíveis (1–5); null sem avaliações. */
  averageRating: number | null;
  /** Quantidade de avaliações visíveis. */
  reviewCount: number;
  /** Tem cardápio/serviços/produtos com itens (estacionamento sempre false). */
  hasMenu: boolean;
  /** Quantidade de itens do cardápio. */
  menuItemCount: number;
  /** Tem câmera pública ao vivo (qualquer tipo de local). */
  hasLiveCamera: boolean;
  /** Quantidade de câmeras públicas ao vivo. */
  liveCameraCount: number;
  /** Tem campanha de cupom ativa (pegável agora); ausente em API antiga. */
  hasCoupon?: boolean;
  /** Quantidade de campanhas de cupom ativas; ausente em API antiga. */
  couponCount?: number;
  /** Tem evento ativo na agenda; ausente em API antiga. */
  hasEvents?: boolean;
  /** Quantidade de eventos ativos da agenda; ausente em API antiga. */
  eventCount?: number;
  /**
   * Evento de hoje para o selo do card (o que está acontecendo agora
   * ou o próximo de hoje); null/ausente = nada hoje.
   */
  todayEvent?: TodayEventResponse | null;
  /** Aprovado pela administração = selo "Local verificado" no público. */
  isVerified?: boolean;
  /** Aceita pedidos de reserva (mesa/vaga/horário); ausente em API antiga = não. */
  reservationsEnabled?: boolean;
  /** Capacidade simultânea de reservas (mesas/vagas/horários); ausente em API antiga. */
  reservationCapacity?: number;
  /**
   * Câmeras públicas ordenadas — só no detalhe (GET /public/parking-lots/{id});
   * busca e by-ids não trazem a lista (só hasLiveCamera/liveCameraCount).
   */
  cameras?: PublicCameraResponse[];
}

export interface PublicParkingSearchParams {
  /**
   * Tipo do local, ou lista de tipos separada por vírgula
   * (grupo "Comer e beber": "bar,pizzeria,cafe,iceCreamShop,bakery,steakhouse";
   * grupo "Beleza": "beautyStudio,perfumery");
   * omitido = todos.
   */
  type?: string;
  search?: string;
  neighborhood?: string;
  /** Cidade (slug de ?cidade= ou nome); omitido = todas. */
  city?: string;
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
  /** Corta o resultado já ordenado (vitrine inicial: 24 mais próximos). */
  limit?: number;
  onlyAvailable?: boolean;
  onlyOpenNow?: boolean;
  /** Só locais com campanha de cupom ativa. */
  onlyWithCoupon?: boolean;
  /** Só locais com evento acontecendo hoje (fuso America/Sao_Paulo). */
  onlyHappeningToday?: boolean;
  /** Comodidades exigidas (lógica E: precisa ter todas). */
  amenities?: AmenityCode[];
  /** distance | priceAsc | priceDesc | name | rating; omitido = padrão da API. */
  sort?: string;
  /** Média mínima das avaliações visíveis (1–5); sem avaliação fica fora. */
  minRating?: number;
}

/** Avaliação enviada pelo visitante (sem login; token do aparelho no corpo). */
export interface UpsertReviewRequest {
  rating: number;
  authorName: string;
  comment: string | null;
  reviewerToken: string;
}

/** Moderação do dono: campo omitido/null não mexe; ownerResponse '' limpa. */
export interface ModerateReviewRequest {
  isHidden: boolean | null;
  ownerResponse: string | null;
}

export interface ReviewResponse {
  id: string;
  parkingLotId: string;
  rating: number;
  authorName: string;
  /** Foto de perfil do autor; null/ausente (anônimo/API antiga) = iniciais. */
  authorAvatarUrl?: string | null;
  comment: string | null;
  ownerResponse: string | null;
  ownerRespondedAtUtc: string | null;
  /** Oculta pela moderação (só aparece assim na área do dono). */
  isHidden: boolean;
  isEdited: boolean;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface RatingDistributionItemResponse {
  rating: number;
  count: number;
}

/** Página de avaliações + resumo (média/distribuição só das visíveis). */
export interface ParkingLotReviewsResponse {
  parkingLotId: string;
  averageRating: number | null;
  reviewCount: number;
  hiddenCount: number;
  totalCount: number;
  ratingDistribution: RatingDistributionItemResponse[];
  page: number;
  pageSize: number;
  totalPages: number;
  items: ReviewResponse[];
}

/** Tipos de evento de métrica aceitos pela API (POST /public/parking-lots/.../events). */
export type ParkingLotEventType =
  | 'searchImpression'
  | 'detailView'
  | 'directionsClick'
  | 'whatsAppClick'
  | 'callClick'
  | 'shareClick'
  | 'favoriteClick'
  | 'menuView'
  | 'cameraView'
  | 'couponClaim'
  | 'couponRedeem'
  | 'eventView';

/** Totais por tipo de evento num período (painel de métricas do dono). */
export interface MetricsTotalsResponse {
  searchImpressions: number;
  detailViews: number;
  directionsClicks: number;
  whatsAppClicks: number;
  callClicks: number;
  shareClicks: number;
  favoriteClicks: number;
  /** Visualizações da seção Cardápio/Serviços/Produtos no detalhe. */
  menuViews: number;
  /** Visualizações da seção Ao vivo (câmeras) no detalhe. */
  cameraViews: number;
  /** Cupons pegos no período; ausente em API sem cupons. */
  couponClaims?: number;
  /** Cupons validados (usados) no período; ausente em API sem cupons. */
  couponRedeems?: number;
  /** Visualizações da seção Agenda no detalhe; ausente em API sem agenda. */
  eventViews?: number;
  /** Pedidos de reserva criados no período; ausente em API sem reservas. */
  reservationRequests?: number;
  /** Como chegar + WhatsApp + ligar (calculado pela API). */
  contactClicks: number;
}

/** Variação % vs. período anterior; null = sem base (anterior zerado). */
export interface MetricsVariationResponse {
  searchImpressions: number | null;
  detailViews: number | null;
  directionsClicks: number | null;
  whatsAppClicks: number | null;
  callClicks: number | null;
  shareClicks: number | null;
  favoriteClicks: number | null;
  menuViews: number | null;
  cameraViews: number | null;
  couponClaims?: number | null;
  couponRedeems?: number | null;
  eventViews?: number | null;
  reservationRequests?: number | null;
}

export interface MetricsDailyResponse {
  /** Dia no fuso America/Sao_Paulo (yyyy-MM-dd). */
  date: string;
  totals: MetricsTotalsResponse;
}

export interface ParkingLotMetricsSummaryItemResponse {
  parkingLotId: string;
  name: string;
  totals: MetricsTotalsResponse;
  previousTotals: MetricsTotalsResponse;
  variationPercent: MetricsVariationResponse;
  /** Cliques de contato/direções sobre visualizações; null sem visualizações. */
  conversionRate: number | null;
}

/** GET /parking-lots/metrics/summary?days=7|30 — todos os lotes do dono. */
export interface OwnerMetricsSummaryResponse {
  days: number;
  fromDate: string;
  toDate: string;
  totals: MetricsTotalsResponse;
  previousTotals: MetricsTotalsResponse;
  variationPercent: MetricsVariationResponse;
  conversionRate: number | null;
  daily: MetricsDailyResponse[];
  lots: ParkingLotMetricsSummaryItemResponse[];
}

/** GET /parking-lots/{id}/metrics?days=7|30 — um local. */
export interface ParkingLotMetricsResponse {
  parkingLotId: string;
  name: string;
  days: number;
  fromDate: string;
  toDate: string;
  totals: MetricsTotalsResponse;
  previousTotals: MetricsTotalsResponse;
  variationPercent: MetricsVariationResponse;
  conversionRate: number | null;
  daily: MetricsDailyResponse[];
}

/** Opção de um grupo de adicionais (ex.: "Bacon" +R$ 5,00). */
export interface MenuItemOption {
  id: string;
  name: string;
  /** Quanto soma ao preço do item (0 = sem custo extra). */
  priceDelta: number;
}

/**
 * Grupo de adicionais/opções do item (ex.: "Tamanho" obrigatório,
 * "Adicionais" até 3). minSelections/maxSelections limitam quantas
 * opções o cliente escolhe; required exige pelo menos uma.
 */
export interface MenuItemOptionGroup {
  id: string;
  name: string;
  required: boolean;
  minSelections: number;
  maxSelections: number;
  options: MenuItemOption[];
}

/** Item do cardápio/serviços/produtos. price 0 = exibir "Consultar". */
export interface MenuItemResponse {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  price: number;
  /**
   * Duração do serviço em minutos (estúdio de beleza; padrão 30,
   * 5–480). Ausente em API antiga = tratar como 30.
   */
  durationMinutes?: number;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
  /** Caminho relativo (/uploads/...); resolva com resolvePhotoUrl. */
  photoUrl: string | null;
  /** Grupos de adicionais/opções; ausente em API antiga = sem grupos. */
  optionGroups?: MenuItemOptionGroup[];
  /** Estoque restante; null/ausente = ilimitado (não controla). */
  stockQuantity?: number | null;
  /** Esgotado (estoque zerado ou indisponível); ausente = usar isAvailable. */
  isSoldOut?: boolean;
}

/** Categoria do cardápio, com os itens já ordenados. */
export interface MenuCategoryResponse {
  id: string;
  name: string;
  sortOrder: number;
  items: MenuItemResponse[];
}

/** Cardápio inteiro do local, categorias e itens ordenados. */
export interface MenuResponse {
  parkingLotId: string;
  categories: MenuCategoryResponse[];
}

/** Criar/renomear categoria do cardápio. */
export interface UpsertMenuCategoryRequest {
  name: string;
}

/** Reordenar categorias (ids de todas, na nova ordem). */
export interface ReorderMenuCategoriesRequest {
  categoryIds: string[];
}

/** Reordenar itens de uma categoria (ids de todos, na nova ordem). */
export interface ReorderMenuItemsRequest {
  itemIds: string[];
}

/** Criar item do cardápio (a categoria vai na URL). */
export interface CreateMenuItemRequest {
  name: string;
  description: string | null;
  /** 0 = "Consultar". */
  price: number;
  /** Duração do serviço (só estúdio manda; 5–480, padrão 30 no servidor). */
  durationMinutes?: number;
  /** Estoque do item; null = ilimitado. Ausente = não mexe (API antiga). */
  stockQuantity?: number | null;
  isAvailable: boolean;
  isFeatured: boolean;
}

/** Editar item do cardápio (categoryId permite mover de categoria). */
export interface UpdateMenuItemRequest extends CreateMenuItemRequest {
  categoryId: string;
}

/** Toggle rápido: esgotado/disponível. */
export interface UpdateMenuItemAvailabilityRequest {
  isAvailable: boolean;
}

/** Toggle rápido: destaque da casa. */
export interface UpdateMenuItemFeaturedRequest {
  isFeatured: boolean;
}

/** Criar/editar grupo de adicionais de um item. */
export interface UpsertMenuOptionGroupRequest {
  name: string;
  required: boolean;
  minSelections: number;
  maxSelections: number;
}

/** Criar/editar opção de um grupo de adicionais. */
export interface UpsertMenuOptionRequest {
  name: string;
  priceDelta: number;
}

/** Tipo de transmissão da câmera: vídeo HLS ou foto que atualiza (snapshot). */
export type CameraKind = 'hls' | 'snapshot';

/** Câmera do local na visão do dono (GET /parking-lots/{id}/cameras). */
export interface ParkingLotCameraResponse {
  id: string;
  name: string;
  /** URL HTTPS de streaming (HLS .m3u8 ou snapshot); nunca RTSP direto. */
  streamUrl: string;
  kind: CameraKind;
  /** true = aparece na página pública do local (seção Ao vivo). */
  isPublic: boolean;
  sortOrder: number;
  /** Quando o dono aceitou exibir publicamente; null = nunca aceitou. */
  consentAcceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Câmera pública no detalhe do local (só as públicas, já ordenadas). */
export interface PublicCameraResponse {
  id: string;
  name: string;
  streamUrl: string;
  kind: CameraKind;
  sortOrder: number;
}

/**
 * Criar/editar câmera do dono.
 * kind omitido = a API detecta pela URL; consentAccepted é obrigatório
 * (true) para salvar como pública.
 */
export interface UpsertCameraRequest {
  name: string;
  streamUrl: string;
  kind?: CameraKind;
  isPublic: boolean;
  consentAccepted: boolean;
}

/** Reordenar câmeras (ids de todas, na nova ordem). */
export interface ReorderCamerasRequest {
  cameraIds: string[];
}

/** Estado calculado de uma campanha de cupom (pela API, no fuso de São Paulo). */
export type CouponCampaignStatus =
  | 'active'
  | 'paused'
  | 'scheduled'
  | 'expired'
  | 'exhausted';

/**
 * Campanha de cupom na visão do dono
 * (GET/POST /parking-lots/{id}/coupons, PUT .../coupons/{campaignId}).
 * usageLimit/remainingCount null = sem limite de usos.
 */
export interface CouponCampaignResponse {
  id: string;
  parkingLotId: string;
  title: string;
  /** Regras do cupom em texto livre; null = sem regras detalhadas. */
  description: string | null;
  /** Início da campanha (ISO); null = já vale desde a criação. */
  startsAt: string | null;
  /** Fim da validade (ISO). */
  endsAt: string;
  /** Teto de cupons pegos; null = ilimitado. */
  usageLimit: number | null;
  /**
   * Custo em pontos de fidelidade; null = cupom normal (qualquer um
   * pega). > 0 = recompensa: só quem tem conta e saldo troca.
   */
  pointsCost: number | null;
  isActive: boolean;
  claimedCount: number;
  redeemedCount: number;
  /** usageLimit - claimedCount; null = ilimitado. */
  remainingCount: number | null;
  status: CouponCampaignStatus;
  createdAt: string;
  updatedAt: string;
}

/** Criar/editar campanha de cupom do dono. */
export interface UpsertCouponCampaignRequest {
  title: string;
  description: string | null;
  startsAt: string | null;
  endsAt: string;
  usageLimit: number | null;
  /** Null = cupom normal; 10–10000 = recompensa de fidelidade. */
  pointsCost: number | null;
  isActive: boolean;
}

/** Pausar/ativar campanha em um toque (PATCH .../coupons/{campaignId}/active). */
export interface SetCouponCampaignActiveRequest {
  isActive: boolean;
}

/** Resultado da validação de um código pelo dono (POST .../coupons/validate). */
export type CouponValidateStatus =
  | 'redeemed'
  | 'alreadyUsed'
  | 'expired'
  | 'exhausted'
  | 'notFound'
  | 'wrongPlace'
  | 'notStarted'
  | 'paused';

export interface ValidateCouponResponse {
  status: CouponValidateStatus;
  /** Mensagem pronta da API para exibir ao dono. */
  message: string;
  /** Título da campanha, quando o código existe. */
  title?: string | null;
  /** Local dono do código (relevante em wrongPlace). */
  placeName?: string | null;
  /** Quando foi usado (alreadyUsed/redeemed). */
  redeemedAt?: string | null;
}

/**
 * Campanha na visão pública do detalhe
 * (GET /public/parking-lots/{id}/coupons) — sem contadores internos,
 * só o que o visitante precisa para decidir pegar.
 */
export interface PublicCouponResponse {
  id: string;
  title: string;
  description: string | null;
  endsAt: string;
  /** Restantes para pegar; null = sem limite. */
  remainingCount: number | null;
  /** Null = cupom normal; > 0 = recompensa que custa pontos. */
  pointsCost: number | null;
  status: CouponCampaignStatus;
}

/** Estado de um cupom já pego por um aparelho. */
export type MyCouponStatus = 'claimed' | 'redeemed' | 'expired';

/**
 * Cupom pego pelo visitante
 * (POST /public/parking-lots/{id}/coupons/{campaignId}/claim, com o
 * header X-Device-Token). Pegar de novo no mesmo aparelho devolve o
 * mesmo código com alreadyClaimed=true.
 */
export interface ClaimedCouponResponse {
  code: string;
  campaignId: string;
  parkingLotId: string;
  placeName: string;
  title: string;
  description: string | null;
  endsAt: string;
  status: MyCouponStatus;
  claimedAt: string;
  redeemedAt: string | null;
  alreadyClaimed: boolean;
}

/** Status atualizado de um código (POST /public/coupons/status). */
export interface CouponStatusResponse {
  code: string;
  campaignId: string;
  parkingLotId: string;
  placeName: string;
  title: string;
  description: string | null;
  endsAt: string;
  status: MyCouponStatus;
  claimedAt: string;
  redeemedAt: string | null;
}

/* ---------- Administração (/admin-api, só isAdmin; senão 403) ---------- */

/** GET /admin-api/summary — números da visão geral do painel. */
export interface AdminSummaryResponse {
  users: number;
  /** Solicitações de dono aguardando análise; ausente em API antiga. */
  pendingOwnerRequests?: number;
  placesByStatus: {
    pending: number;
    approved: number;
    rejected: number;
    suspended: number;
  };
  couponsClaimed: number;
  couponsRedeemed: number;
  /** Pontos de fidelidade em circulação; ausente em API antiga. */
  totalPointsInCirculation?: number;
}

/** Dono de um local na visão da administração. */
export interface AdminPlaceOwnerResponse {
  id: string;
  name: string;
  email: string;
  isBlocked?: boolean;
}

/**
 * Local na visão da administração (GET /admin-api/places e .../places/{id}).
 * A lista pode vir mais enxuta e o detalhe completo (fotos, horários,
 * cardápio/cupons/câmeras em resumo); por isso quase tudo é opcional e a
 * tela mostra o que a API mandar, sem quebrar com campo ausente.
 */
export interface AdminPlaceResponse {
  id: string;
  name: string;
  type: PlaceType;
  approvalStatus: ApprovalStatus;
  rejectionReason?: string | null;
  submittedAtUtc?: string | null;
  reviewedAtUtc?: string | null;
  isVerified?: boolean;
  isActive?: boolean;
  address?: string | null;
  neighborhood?: string | null;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  whatsApp?: string | null;
  openingHours?: string | null;
  weeklyHours?: OpeningHourResponse[] | null;
  photoUrl?: string | null;
  photos?: ParkingLotPhotoResponse[] | null;
  photoCount?: number;
  amenities?: AmenityCode[] | null;
  description?: string | null;
  priceLevel?: number | null;
  liveStatus?: LiveStatus | null;
  tags?: string[] | null;
  priceTable?: PriceTableResponse | null;
  availability?: AvailabilityResponse | null;
  averageRating?: number | null;
  reviewCount?: number;
  hasMenu?: boolean;
  menuItemCount?: number;
  hasLiveCamera?: boolean;
  liveCameraCount?: number;
  hasCoupon?: boolean;
  couponCount?: number;
  /** Local completo (DTO do dono) aninhado; os campos achatados acima espelham ele. */
  place?: ParkingLotResponse | null;
  ownerId?: string;
  ownerName?: string | null;
  ownerEmail?: string | null;
  owner?: AdminPlaceOwnerResponse | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

/** POST /admin-api/places/{id}/reject|suspend — motivo da decisão. */
export interface AdminReasonRequest {
  /** Obrigatório na recusa; opcional (null) na suspensão. */
  reason: string | null;
}

/** Usuário na visão da administração (GET /admin-api/users). */
export interface AdminUserResponse {
  id: string;
  name: string;
  email: string;
  /** Foto de perfil; null/ausente (API antiga) = iniciais do nome. */
  avatarUrl?: string | null;
  isAdmin?: boolean;
  /** Conta bloqueada pela administração (não entra / não gerencia). */
  isBlocked?: boolean;
  placesCount?: number;
  /** Cupons pegos pela conta (resumo da exclusão); ausente em API antiga. */
  couponsClaimedCount?: number;
  /** Avaliações feitas pela conta (resumo da exclusão); ausente em API antiga. */
  reviewsCount?: number;
  /** Acesso de dono da conta; ausente em API antiga. */
  ownerAccessStatus?: OwnerAccessStatus;
  /** Plano da conta (essential/plus/pro/multi); ausente em API antiga. */
  plan?: PlanId;
  /** Validade do plano pago; null/ausente = sem validade. */
  planExpiresAtUtc?: string | null;
  createdAt?: string | null;
  createdAtUtc?: string | null;
}

/**
 * PUT /admin-api/users/{id}/plan — troca manual do plano da conta
 * (ativação pela equipe). planExpiresAtUtc null = sem validade.
 */
export interface UpdateUserPlanRequest {
  plan: PlanId;
  planExpiresAtUtc: string | null;
}

/**
 * POST /admin-api/places/approve-all e
 * POST /admin-api/owner-requests/approve-all — aprovação em lote da
 * fila pendente inteira. remainingCount > 0 = ainda restou item
 * aguardando (ex.: entrou durante a operação ou falhou); o botão
 * continua na tela para aprovar o restante.
 */
export interface AdminApproveAllResponse {
  approvedCount: number;
  failedCount: number;
  remainingCount: number;
  message: string;
}

/** Filtro da fila de solicitações de dono (omitido na API = pending). */
export type OwnerRequestStatusFilter = 'pending' | 'approved' | 'rejected';

/**
 * Solicitação de acesso de dono na visão da administração
 * (GET /admin-api/owner-requests e retorno de approve/reject).
 */
export interface AdminOwnerRequestResponse {
  userId: string;
  name: string;
  email: string;
  isBlocked?: boolean;
  ownerAccessStatus: OwnerAccessStatus;
  establishmentName: string;
  placeType: PlaceType;
  city: string;
  phone: string;
  rejectionReason: string | null;
  requestedAtUtc: string;
  reviewedAtUtc: string | null;
  createdAt?: string | null;
}

// ----- Alertas da Maré (central de avisos da conta) -----

/** Categoria do aviso — é o que as preferências ligam/desligam. */
export type NotificationCategory =
  | 'coupons'
  | 'movement'
  | 'decisions'
  | 'events'
  | 'points'
  | 'reservations'
  /** Avisos de administração (só conta admin recebe). */
  | 'admin';

/** Tipo fino do aviso (ícone/cor na central; categoria manda no resto). */
export type NotificationType =
  | 'couponNew'
  | 'couponExpiring'
  | 'placeEventNew'
  | 'placeQuiet'
  | 'spotsAvailable'
  | 'ownerRequestApproved'
  | 'ownerRequestRejected'
  | 'placeApproved'
  | 'placeRejected'
  | 'placeSuspended'
  | 'pointsEarned'
  | 'reservationNew'
  | 'reservationCancelledByVisitor'
  | 'reservationConfirmed'
  | 'reservationRejected'
  | 'reservationCancelledByOwner'
  /** Solicitação de dono nova aguardando análise (link /admin?aba=owners). */
  | 'adminOwnerRequest'
  /** Local novo aguardando aprovação (link /admin?aba=queue). */
  | 'adminPlacePending';

/** Um aviso da central (GET /me/notifications). */
export interface NotificationItemResponse {
  id: string;
  type: NotificationType;
  category: NotificationCategory;
  title: string;
  body: string | null;
  /** Destino interno ao tocar (ex.: /local/:id); null = só marca lido. */
  linkUrl: string | null;
  placeId: string | null;
  createdAtUtc: string;
  readAtUtc: string | null;
  isRead: boolean;
}

/** GET /me/notifications?take=50 — recentes primeiro. */
export interface NotificationsResponse {
  items: NotificationItemResponse[];
  unreadCount: number;
}

/** GET /me/notifications/unread-count e retorno de marcar lido(s). */
export interface UnreadCountResponse {
  unreadCount: number;
}

/**
 * GET/PUT /me/notification-preferences — um interruptor por categoria.
 * O padrão (tudo ligado) vem do servidor.
 */
export interface NotificationPreferencesResponse {
  coupons: boolean;
  movement: boolean;
  decisions: boolean;
  /** Eventos novos nos favoritos; ausente em API antiga = ligado. */
  events: boolean;
  /** Pontos de fidelidade ganhos; ausente em API antiga = ligado. */
  points: boolean;
  /** Reservas (pedidos novos e decisões); ausente em API antiga = ligado. */
  reservations: boolean;
  /**
   * Avisos de administração (solicitação de dono nova, local aguardando
   * aprovação); só faz efeito em conta admin. Ausente em API antiga =
   * ligado, como as outras categorias novas.
   */
  admin: boolean;
}

// ----- Avisos push no celular (Web Push/VAPID) -----

/**
 * GET /me/push-subscriptions/config (autenticado): o servidor tem
 * push configurado? Sem VAPID no servidor, enabled=false e
 * publicKey=null — o interruptor do aparelho fica desabilitado.
 */
export interface PushConfigResponse {
  enabled: boolean;
  /** Chave pública VAPID (base64url) para assinar neste aparelho. */
  publicKey: string | null;
}

/**
 * POST /me/push-subscriptions: registra a assinatura deste aparelho
 * na conta (upsert por endpoint; trocar de conta reassocia).
 * DELETE /me/push-subscriptions manda só { endpoint } (idempotente).
 */
export interface PushSubscriptionRequest {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent: string | null;
}

// ----- Agenda de eventos e happy hour -----

/** Categoria do evento da agenda (rótulos em shared/events.ts). */
export type PlaceEventCategory =
  | 'liveMusic'
  | 'happyHour'
  | 'feijoada'
  | 'sportsTv'
  | 'party'
  | 'promotion'
  | 'other';

/** none = data única; weekly = toda semana no mesmo dia. */
export type PlaceEventRecurrence = 'none' | 'weekly';

/**
 * Evento da agenda na visão do dono
 * (GET/POST /parking-lots/{id}/events, PUT/DELETE .../events/{eventId}).
 * Único: eventDate "yyyy-MM-dd" e weekday null. Semanal: weekday
 * 0 = domingo … 6 = sábado e eventDate null. startTime/endTime
 * "HH:mm"; fim antes do início = vira a madrugada (crossesMidnight);
 * fim igual ao início é inválido.
 */
export interface PlaceEventResponse {
  id: string;
  parkingLotId: string;
  title: string;
  category: PlaceEventCategory;
  description: string | null;
  recurrence: PlaceEventRecurrence;
  eventDate: string | null;
  weekday: number | null;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  isActive: boolean;
  /** Banner opcional do evento (URL pública); null = sem banner. Resolva com resolvePhotoUrl. */
  imageUrl?: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

/** Criar/editar evento do dono (mesmas regras do PlaceEventResponse). */
export interface UpsertPlaceEventRequest {
  title: string;
  category: PlaceEventCategory;
  description: string | null;
  recurrence: PlaceEventRecurrence;
  eventDate: string | null;
  weekday: number | null;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

/**
 * Uma ocorrência na agenda pública do detalhe
 * (GET /public/parking-lots/{id}/events, janela de 14 dias no fuso
 * America/Sao_Paulo): o evento semanal já expandido nas datas em que
 * acontece. isOngoing = está acontecendo agora.
 */
export interface PublicPlaceEventOccurrenceResponse {
  eventId: string;
  title: string;
  category: PlaceEventCategory;
  description: string | null;
  /** Data da ocorrência "yyyy-MM-dd" (fuso America/Sao_Paulo). */
  date: string;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  isToday: boolean;
  isOngoing: boolean;
  /** Banner opcional do evento (URL pública); null = sem banner. */
  imageUrl?: string | null;
}

/** Agenda pública do local: ocorrências dos próximos 14 dias, em ordem. */
export interface PublicPlaceEventsResponse {
  items: PublicPlaceEventOccurrenceResponse[];
}

/** Evento de hoje no DTO público de busca/detalhe/by-ids (selo do card). */
export interface TodayEventResponse {
  eventId: string;
  title: string;
  category: PlaceEventCategory;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  isOngoing: boolean;
  /** Banner opcional do evento (miniatura do selo); null = sem banner. */
  imageUrl?: string | null;
}

// ----- Pontos e fidelidade -----

/**
 * Um movimento de pontos da conta: earn = ganhou (cupom vinculado à
 * conta usado no balcão), spend = trocou por uma recompensa.
 * points é sempre positivo; o sinal vem do type.
 */
export interface PointTransactionResponse {
  id: string;
  type: 'earn' | 'spend';
  points: number;
  description: string;
  placeName: string | null;
  createdAtUtc: string;
}

/**
 * Recompensa disponível para trocar (campanha com pointsCost > 0,
 * ativa e dentro da validade). remaining null = sem limite.
 */
export interface PointsRewardResponse {
  campaignId: string;
  title: string;
  description: string | null;
  pointsCost: number;
  placeId: string;
  placeName: string;
  endsAtUtc: string;
  remaining: number | null;
}

/** GET /me/points — saldo, histórico e recompensas trocáveis. */
export interface MyPointsResponse {
  balance: number;
  transactions: PointTransactionResponse[];
  rewards: PointsRewardResponse[];
}

// ----- Reserva de mesa e vaga -----

/**
 * Estado de um pedido de reserva: pending aguarda o local confirmar;
 * confirmed vale; rejected/cancelled/expired/noShow são desfechos;
 * completed = o visitante veio e o dono concluiu.
 */
export type ReservationStatus =
  | 'pending'
  | 'confirmed'
  | 'rejected'
  | 'cancelled'
  | 'completed'
  | 'noShow'
  | 'expired';

/**
 * Um pedido de reserva (POST público, GET /me/reservations e lista do
 * dono). Na lista do dono vem também visitorEmail. startsAtUtc/
 * endsAtUtc em ISO UTC; a exibição é no fuso America/Sao_Paulo.
 */
export interface ReservationResponse {
  id: string;
  placeId: string;
  placeName: string;
  placeType: PlaceType;
  startsAtUtc: string;
  endsAtUtc: string;
  /** 60, 120, 180 ou 240. */
  durationMinutes: number;
  /** Pessoas (mesa/horário) ou veículos (estacionamento), 1–20. */
  partySize: number;
  phone: string | null;
  note: string | null;
  status: ReservationStatus;
  /** Motivo da recusa/cancelamento; null sem motivo. */
  statusReason: string | null;
  visitorName: string;
  /** Só na visão do dono. */
  visitorEmail?: string | null;
  createdAtUtc: string;
  /** Serviço agendado (agenda do estúdio); null/ausente = reserva genérica. */
  serviceId?: string | null;
  serviceName?: string | null;
  serviceDurationMinutes?: number | null;
  /** Preço do serviço no agendamento; null/0 = "Consultar". */
  servicePrice?: number | null;
  /** Profissional do atendimento; null/ausente = qualquer um/sem profissional. */
  professionalId?: string | null;
  professionalName?: string | null;
  /**
   * Serviços do agendamento com snapshot, na ordem escolhida (vários
   * serviços no mesmo atendimento). serviceName traz os nomes unidos
   * com " + ", serviceDurationMinutes/servicePrice são os totais.
   * Ausente em API antiga; vazio na reserva genérica.
   */
  services?: ReservationServiceResponse[];
  /** Total do agendamento (central do dono); ausente = usar servicePrice/serviços. */
  totalPrice?: number | null;
}

/** Um serviço do agendamento de estúdio (snapshot nome/duração/preço). */
export interface ReservationServiceResponse {
  /** Null se o serviço foi excluído depois do agendamento. */
  serviceId: string | null;
  name: string;
  durationMinutes: number;
  /** Preço no agendamento; 0 = "Consultar". */
  price: number;
}

/** Pedir reserva (POST /public/parking-lots/{id}/reservations, logado). */
export interface CreateReservationRequest {
  startsAtUtc: string;
  durationMinutes: number;
  partySize: number;
  phone?: string | null;
  note?: string | null;
  /** Serviço da agenda do estúdio (opcional; sem ele, reserva genérica). */
  serviceId?: string | null;
  /** Vários serviços no mesmo atendimento (1..10); manda sobre serviceId. */
  serviceIds?: string[] | null;
  /** Profissional escolhido; omitido/null = qualquer um disponível. */
  professionalId?: string | null;
}

/** GET /me/reservations e GET /parking-lots/{id}/reservations. */
export interface ReservationsResponse {
  items: ReservationResponse[];
}

/** Período da central de reservas do dono (GET /me/owner-reservations). */
export type OwnerReservationPeriod = 'today' | 'upcoming' | 'past' | 'all';

/** Um local do dono na central de reservas, com pendentes dele. */
export interface OwnerReservationPlace {
  id: string;
  name: string;
  type: PlaceType;
  pendingCount: number;
}

/**
 * GET /me/owner-reservations?placeId=&status=&period=&search= —
 * reservas de TODOS os locais do dono numa lista só. pendingCount e
 * places são globais (não seguem os filtros); todayCount/
 * upcomingCount são opcionais (API que não manda: a tela conta pelos
 * itens de chamadas sem filtro).
 */
export interface OwnerReservationsResponse {
  items: ReservationResponse[];
  pendingCount: number;
  places: OwnerReservationPlace[];
  todayCount?: number;
  upcomingCount?: number;
}

/** PUT /parking-lots/{id}/reservations/settings (dono). */
export interface ReservationSettingsRequest {
  enabled: boolean;
  /** Capacidade simultânea (mesas/vagas), 1–200. */
  capacity: number;
  /** Agenda do estúdio (opcionais; omitidos preservam o que está salvo). */
  studioBookingEnabled?: boolean;
  studioAutoConfirm?: boolean;
  slotStepMinutes?: number;
  minLeadMinutes?: number;
}

/** Resposta do PUT de configurações de reserva do local. */
export interface ReservationSettingsResponse {
  reservationsEnabled: boolean;
  reservationCapacity: number;
  /** Agenda do estúdio; ausentes em API antiga. */
  studioBookingEnabled?: boolean;
  studioAutoConfirm?: boolean;
  slotStepMinutes?: number;
  minLeadMinutes?: number;
}

/** Reagendar um pedido (dono): novo início e, se quiser, outro profissional. */
export interface RescheduleReservationRequest {
  startsAtUtc: string;
  professionalId?: string | null;
}

// ----- Agenda de verdade do estúdio de beleza -----

/** Jornada de um dia do profissional (mesmo formato do horário do local). */
export type StudioWorkingHour = OpeningHourRequest;

/**
 * Profissional do estúdio (visão do dono). serviceIds vazio = atende
 * todos os serviços; workingHours vazio = usa o horário do local.
 */
export interface StudioProfessionalResponse {
  id: string;
  name: string;
  photoUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  serviceIds: string[];
  workingHours: StudioWorkingHour[];
}

/** Criar/editar profissional (POST/PUT do dono). */
export interface UpsertStudioProfessionalRequest {
  name: string;
  photoUrl?: string | null;
  isActive: boolean;
  sortOrder?: number;
  /** Vazio = atende todos os serviços. */
  serviceIds: string[];
}

/** PUT da jornada: days vazio limpa e volta ao horário do local. */
export interface UpdateStudioWorkingHoursRequest {
  days: StudioWorkingHour[];
}

/** Bloqueio de agenda (folga, almoço longo, feriado); professionalId null = local todo. */
export interface StudioBlockResponse {
  id: string;
  professionalId: string | null;
  professionalName: string | null;
  startsAtUtc: string;
  endsAtUtc: string;
  reason: string | null;
}

export interface CreateStudioBlockRequest {
  professionalId?: string | null;
  startsAtUtc: string;
  endsAtUtc: string;
  reason?: string | null;
}

/** Por que a agenda pública não está disponível; null = disponível. */
export type StudioBookingUnavailableReason =
  | 'disabled'
  | 'plan'
  | 'noServices'
  | 'noProfessionals'
  | 'noHours';

/** Serviço agendável no detalhe público do estúdio. price 0 = "Consultar". */
export interface StudioBookingService {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string | null;
  price: number;
  durationMinutes: number;
  isFeatured: boolean;
  photoUrl: string | null;
}

/** Profissional agendável; serviceIds vazio = atende todos os serviços. */
export interface StudioBookingProfessional {
  id: string;
  name: string;
  photoUrl: string | null;
  serviceIds: string[];
}

/** GET /public/parking-lots/{id}/studio-booking (sem login). */
export interface StudioBookingResponse {
  placeId: string;
  enabled: boolean;
  autoConfirm: boolean;
  slotStepMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  services: StudioBookingService[];
  professionals: StudioBookingProfessional[];
  unavailableReason: StudioBookingUnavailableReason | null;
}

/** Um horário livre da grade (início/fim em ISO UTC). */
export interface StudioBookingSlot {
  startsAtUtc: string;
  endsAtUtc: string;
  professionalId: string;
  professionalName: string;
}

/** GET /public/parking-lots/{id}/studio-booking/slots. */
export interface StudioBookingSlotsResponse {
  date: string;
  /** Primeiro serviço da lista (compatibilidade). */
  serviceId: string;
  /** Serviços pedidos; ausente em API antiga. */
  serviceIds?: string[];
  /** Duração total (soma dos serviços). */
  durationMinutes: number;
  /** Preço total; ausente em API antiga. */
  totalPrice?: number;
  slots: StudioBookingSlot[];
}

/**
 * Clima agora (GET /public/parking-lots/{id}/weather, só quiosque).
 * Cada campo pode vir null (fonte sem aquele dado) — a seção omite só
 * aquele item; weather inteiro null = mostra só o mar.
 */
export interface PlaceWeatherNow {
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  relativeHumidityPercent: number | null;
  /** Código WMO da condição (0 céu limpo, 61 chuva fraca, 95 trovoada…). */
  weatherCode: number | null;
  isDay: boolean | null;
  windSpeedKmh: number | null;
  /** Direção DE ONDE o vento vem, em graus (0 = norte). */
  windDirectionDegrees: number | null;
  windGustsKmh: number | null;
}

/** Condição do mar agora; marine null = mostra só o clima. */
export interface PlaceMarineNow {
  waveHeightMeters: number | null;
  wavePeriodSeconds: number | null;
  /** Direção de onde a onda vem, em graus (0 = norte). */
  waveDirectionDegrees: number | null;
  seaSurfaceTemperatureC: number | null;
}

/** Previsão de um dia (hoje + 2 dias) no detalhe de qualquer tipo. */
export interface PlaceDailyForecast {
  /** Data local yyyy-MM-dd (America/Sao_Paulo). */
  date: string;
  weatherCode: number | null;
  temperatureMinC: number | null;
  temperatureMaxC: number | null;
  precipitationProbabilityPercent: number | null;
  windSpeedMaxKmh: number | null;
}

/** Resposta do clima/previsão (mar só no quiosque); 503 = seção some. */
export interface PlaceWeatherResponse {
  observedAtUtc: string;
  weather: PlaceWeatherNow | null;
  marine: PlaceMarineNow | null;
  /** Hoje + próximos 2 dias; ausente em API antiga. */
  dailyForecast?: PlaceDailyForecast[];
  /** Atribuição da fonte ("Open-Meteo", CC BY 4.0) — exibir no rodapé. */
  source: string;
}

/**
 * Motivo de um estacionamento entrar no roteiro da "Noite completa":
 * nearby = pertinho do destino, spotsAvailable = com vagas agora,
 * openNow = aberto agora, coupon = tem cupom, reservation = aceita
 * reserva de vaga.
 */
export type NightPlanReason =
  | 'nearby'
  | 'spotsAvailable'
  | 'openNow'
  | 'coupon'
  | 'reservation';

/** Um estacionamento sugerido no roteiro, já na ordem da API. */
export interface NightPlanSuggestion {
  /** O estacionamento, na mesma visão pública do detalhe/busca. */
  place: PublicParkingLotResponse;
  /** Distância em linha reta até o destino, em km. */
  distanceKm: number;
  /** Tempo a pé estimado, em minutos (estimativa, não trajeto real). */
  walkingMinutes: number;
  /** Selos do porquê ele foi sugerido; vazio = sem selo. */
  reasons: NightPlanReason[];
}

/**
 * Roteiro da "Noite completa"
 * (GET /public/parking-lots/{id}/night-plan?radiusKm=2&limit=5, sem
 * login): o destino (tipo que não é estacionamento) e os estacionamentos sugeridos
 * perto dele. Destino estacionamento = 400; inexistente/não aprovado
 * = 404 genérico, sempre com mensagem pt-BR no corpo.
 */
export interface NightPlanResponse {
  destination: PublicParkingLotResponse;
  /** Quando o roteiro foi gerado (ISO UTC). */
  generatedAtUtc: string;
  /** Raio de busca usado, em km. */
  radiusKm: number;
  /** Sugestões na ordem recebida (a tela não reordena). */
  suggestions: NightPlanSuggestion[];
}

/** Cidade com locais aprovados (GET /public/parking-lots/cities). */
export interface PublicCityResponse {
  name: string;
  state: string;
  slug: string;
  placeCount: number;
  latitude: number;
  longitude: number;
}

export type PaymentStatus = 'paid' | 'pending' | 'overdue' | 'cancelled' | 'essential' | 'expired' | 'rejected' | 'refunded';
export interface AdminPaymentResponse { id:string; userId:string; userName:string; userEmail:string; plan:PlanId; amount:number; method:string; status:PaymentStatus; dueAtUtc:string; paidAtUtc?:string|null; months:number; reference?:string|null; notes?:string|null; createdAtUtc:string; /** Origem: registro manual da equipe ou cobrança Pix do Mercado Pago (ausente em API antiga = manual). */ provider?:'manual'|'mercadopago'|null; /** Status cru no provedor, quando houver. */ providerStatus?:string|null; /** Locais que entraram no valor (Plus/Pro por local). */ placesCount?:number|null; }
export interface AdminPaymentClientResponse { userId:string; name:string; email:string; avatarUrl?:string|null; plan:PlanId; planExpiresAtUtc?:string|null; paymentStatus:PaymentStatus; lastAmount?:number|null; lastPaidAtUtc?:string|null; nextDueAtUtc?:string|null; placesCount:number; }
export interface AdminPaymentsOverviewResponse { paidClients:number; pendingClients:number; overdueClients:number; receivedThisMonth:number; pendingAmount:number; clients:AdminPaymentClientResponse[]; payments:AdminPaymentResponse[]; }
export interface AdminPaymentRequest { plan:PlanId; amount:number; method:string; status:'paid'|'pending'; dueAtUtc:string|null; paidAtUtc:string|null; months:number; reference:string|null; notes:string|null; }
