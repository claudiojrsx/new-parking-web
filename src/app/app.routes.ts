import { Routes } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './core/auth.guard';

export const routes: Routes = [
  {
    // Busca pública com mapa — página inicial, sem login.
    path: '',
    loadComponent: () =>
      import('./features/public-search/public-search').then((m) => m.PublicSearch),
    title: 'Maré · Veja como a cidade está agora',
  },
  {
    // Página pública compartilhável do local, sem login (rota principal).
    path: 'local/:id',
    loadComponent: () =>
      import('./features/parking-detail/parking-detail').then((m) => m.ParkingDetail),
    title: 'Local · Maré',
  },
  {
    // Roteiro "Noite completa" do destino (não estacionamento) (público, sem login):
    // destino + estacionamentos perto. F5/deep-link funciona pelo
    // fallback de SPA (wrangler.jsonc) e pelo ngsw (navigationUrls
    // cobre /local/**); a rota não colide com o proxy (que só repassa
    // /auth, /parking-lots, /public, ^/me(/.*)?$, /uploads,
    // /admin-api e /hubs) — a API do roteiro é /public/**, sem cache.
    path: 'local/:id/noite-completa',
    loadComponent: () =>
      import('./features/night-plan/night-plan').then((m) => m.NightPlan),
    title: 'Noite completa · Maré',
  },
  {
    // Alias legado: links antigos de estacionamento continuam funcionando.
    path: 'estacionamento/:id',
    loadComponent: () =>
      import('./features/parking-detail/parking-detail').then((m) => m.ParkingDetail),
    title: 'Local · Maré',
  },
  {
    // Favoritos do aparelho, sem login (guardados no localStorage).
    path: 'favoritos',
    loadComponent: () =>
      import('./features/favorites/favorites').then((m) => m.Favorites),
    title: 'Favoritos · Maré',
  },
  {
    // Cupons pegos neste aparelho, sem login (localStorage + status na API).
    path: 'meus-cupons',
    loadComponent: () =>
      import('./features/my-coupons/my-coupons').then((m) => m.MyCoupons),
    title: 'Meus cupons · Maré',
  },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login/login').then((m) => m.Login),
    title: 'Entrar · Maré',
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/register/register').then((m) => m.Register),
    title: 'Criar conta · Maré',
  },
  {
    // Recuperação de senha, sem login e sem guestGuard: o link do e-mail
    // precisa funcionar mesmo se já houver uma sessão aberta no navegador.
    path: 'esqueci-minha-senha',
    loadComponent: () =>
      import('./features/auth/forgot-password/forgot-password').then((m) => m.ForgotPassword),
    title: 'Esqueci minha senha · Maré',
  },
  {
    path: 'redefinir-senha',
    loadComponent: () =>
      import('./features/auth/reset-password/reset-password').then((m) => m.ResetPassword),
    title: 'Redefinir senha · Maré',
  },
  {
    // Conta do visitante/dono (só logado; deslogado vai ao login e volta).
    path: 'conta',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/account/account').then((m) => m.Account),
    title: 'Minha conta · Maré',
  },
  {
    // Avaliações ligadas à conta (editar/apagar em qualquer aparelho).
    path: 'minhas-avaliacoes',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/my-reviews/my-reviews').then((m) => m.MyReviews),
    title: 'Minhas avaliações · Maré',
  },
  {
    // Central de avisos da conta (só logado; deslogado vai ao login e volta).
    path: 'avisos',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/notifications/notifications').then((m) => m.Notifications),
    title: 'Avisos · Maré',
  },
  {
    // Pontos e fidelidade da conta (só logado; deslogado vai ao login e volta).
    path: 'meus-pontos',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/my-points/my-points').then((m) => m.MyPoints),
    title: 'Meus pontos · Maré',
  },
  {
    // Minhas reservas de mesa/vaga (só logado; deslogado vai ao login e volta).
    path: 'minhas-reservas',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/my-reservations/my-reservations').then((m) => m.MyReservations),
    title: 'Minhas reservas · Maré',
  },
  {
    // Meus pedidos da comanda digital (só logado; deslogado vai ao login e volta).
    path: 'meus-pedidos',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/my-orders/my-orders').then((m) => m.MyOrders),
    title: 'Meus pedidos · Maré',
  },
  {
    // Planos e preços, pública (Essencial/Plus/Pro/Multi; Pix
    // Mercado Pago quando ligado no servidor, senão WhatsApp da
    // equipe; a rota não colide com o proxy nem com o ngsw, como
    // /privacidade).
    path: 'planos',
    loadComponent: () => import('./features/plans/plans').then((m) => m.Plans),
    title: 'Planos · Maré',
  },
  {
    // Privacidade em linguagem clara, pública.
    path: 'privacidade',
    loadComponent: () =>
      import('./features/privacy/privacy').then((m) => m.Privacy),
    title: 'Privacidade · Maré',
  },
  {
    path: 'meus-locais',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/parking-lots/parking-lot-list/parking-lot-list').then(
        (m) => m.ParkingLotList,
      ),
    title: 'Meus locais · Maré',
  },
  {
    // Alias legado da lista do dono.
    path: 'meus-estacionamentos',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/parking-lots/parking-lot-list/parking-lot-list').then(
        (m) => m.ParkingLotList,
      ),
    title: 'Meus locais · Maré',
  },
  {
    // Editor de cardápio/serviços/produtos do dono (estacionamento vê aviso).
    path: 'meus-locais/:id/cardapio',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/menu-editor/menu-editor').then((m) => m.MenuEditor),
    title: 'Cardápio, serviços e produtos · Maré',
  },
  {
    // Editor de câmeras do dono (qualquer tipo de local).
    path: 'meus-locais/:id/cameras',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/camera-editor/camera-editor').then((m) => m.CameraEditor),
    title: 'Câmeras · Maré',
  },
  {
    // Editor de cupons do dono + validação no balcão (qualquer tipo).
    path: 'meus-locais/:id/cupons',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/coupon-editor/coupon-editor').then((m) => m.CouponEditor),
    title: 'Cupons · Maré',
  },
  {
    // Editor da agenda de eventos e happy hour do dono (qualquer tipo).
    path: 'meus-locais/:id/eventos',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/event-editor/event-editor').then((m) => m.EventEditor),
    title: 'Eventos · Maré',
  },
  {
    // Reservas do local do dono: configuração, fila de pendentes e decisões.
    path: 'meus-locais/:id/reservas',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/reservation-manager/reservation-manager').then(
        (m) => m.ReservationManager,
      ),
    title: 'Reservas · Maré',
  },
  {
    // Central de reservas do dono: todos os locais numa tela só
    // (GET /me/owner-reservations; API antiga sem a rota mostra
    // estado honesto). Não colide com o proxy: a API é /me/**, já
    // coberta pela chave ^/me(/.*)?$ do proxy.conf.json.
    path: 'reservas-recebidas',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/owner-reservations/owner-reservations').then(
        (m) => m.OwnerReservations,
      ),
    title: 'Reservas recebidas · Maré',
  },
  {
    // Comanda digital do local do dono: fila, configuração, código e mesas com QR.
    path: 'meus-locais/:id/pedidos',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/menu-order-manager/menu-order-manager').then(
        (m) => m.MenuOrderManager,
      ),
    title: 'Pedidos · Maré',
  },
  {
    // Painel de métricas do dono (impressões, visualizações, cliques).
    path: 'metricas',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/metrics/metrics').then((m) => m.Metrics),
    title: 'Métricas · Maré',
  },
  {
    // Avaliações na área do dono (moderação: ocultar/reexibir e responder).
    path: 'avaliacoes',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/reviews/reviews').then((m) => m.Reviews),
    title: 'Avaliações · Maré',
  },
  {
    path: 'parking-lots/new',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/parking-lots/parking-lot-form/parking-lot-form').then(
        (m) => m.ParkingLotForm,
      ),
    title: 'Novo local · Maré',
  },
  {
    path: 'parking-lots/:id/edit',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/parking-lots/parking-lot-form/parking-lot-form').then(
        (m) => m.ParkingLotForm,
      ),
    title: 'Editar local · Maré',
  },
  {
    // Edição de qualquer local pela administração (mesmo formulário
    // do dono, em modo admin com banner do dono do local): só
    // isAdmin, como o painel; a API responde 403 ao resto. Salvar
    // volta para /admin?aba=places com toast.
    path: 'admin/locais/:id/editar',
    canActivate: [adminGuard],
    data: { adminEdit: true },
    loadComponent: () =>
      import('./features/parking-lots/parking-lot-form/parking-lot-form').then(
        (m) => m.ParkingLotForm,
      ),
    title: 'Editar local (administração) · Maré',
  },
  {
    // Painel da administração (aprovação de locais e usuários):
    // só isAdmin — o guard confere no /me e a API responde 403 ao resto.
    path: 'admin',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./features/admin/admin-panel').then((m) => m.AdminPanel),
    title: 'Administração · Maré',
  },
  { path: '**', redirectTo: '' },
];
