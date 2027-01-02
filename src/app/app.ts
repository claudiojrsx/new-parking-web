import { Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AccountSyncService } from './core/account-sync.service';
import { AdminService } from './core/admin.service';
import { AuthService } from './core/auth.service';
import { CouponsService } from './core/coupons.service';
import { FavoritesService } from './core/favorites.service';
import { NotificationsService } from './core/notifications.service';
import { PointsService } from './core/points.service';
import { PushService } from './core/push.service';
import { RealtimeService } from './core/realtime.service';
import { ReservationsService } from './core/reservations.service';
import { ThemeService } from './core/theme.service';
import { formatPoints } from './shared/points';
import { AccountInvite } from './shared/account-invite';
import { PwaPrompts } from './shared/pwa-prompts';
import { ThemeToggle } from './shared/theme-toggle';
import { ToastHost } from './shared/toast-host';
import { UserAvatar } from './shared/user-avatar';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, AccountInvite, PwaPrompts, ThemeToggle, ToastHost, UserAvatar],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly auth = inject(AuthService);
  private readonly favorites = inject(FavoritesService);
  private readonly coupons = inject(CouponsService);
  /** Instancia a sincronização da conta (perfil + migração pós-login). */
  private readonly accountSync = inject(AccountSyncService);
  private readonly admin = inject(AdminService);
  /** Sino de avisos (instancia o serviço: badge atualiza logado). */
  private readonly notifications = inject(NotificationsService);
  /** Saldo de pontos (instancia o serviço: busca ao logar). */
  private readonly points = inject(PointsService);
  /** Badge de reservas pendentes do dono (instancia o serviço). */
  private readonly reservations = inject(ReservationsService);
  /** Tempo real (instancia o serviço: conecta só logado, sem UI própria). */
  private readonly realtime = inject(RealtimeService);
  /**
   * Avisos push (instancia o serviço: escuta o toque na notificação
   * e cuida da assinatura na troca de conta; permissão só no toque
   * de ligar, em /avisos ou /conta — nunca ao abrir).
   */
  private readonly push = inject(PushService);
  /** Tema claro/escuro/automático do aparelho (interruptor no topo e menus). */
  readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly user = this.auth.user;
  /** Favoritos efetivos: da conta logado, do aparelho deslogado. */
  readonly favoritesCount = this.favorites.count;
  /** Cupons ainda válidos (conta ∪ aparelho logado; aparelho deslogado). */
  readonly couponsCount = this.coupons.usableCount;
  readonly isAuthenticated = this.auth.isAuthenticated;
  /** Meus locais: só quem pode criar (dono aprovado/admin) ou já tem locais. */
  readonly showMyPlacesLink = this.accountSync.showMyPlacesLink;
  /** Métricas/Avaliações dos locais: só quem já tem local. */
  readonly showOwnerToolsLinks = this.accountSync.showOwnerToolsLinks;
  readonly hasPlaces = this.accountSync.hasPlaces;
  /** Menu Administração: só para conta isAdmin (confirmado no /me). */
  readonly isAdmin = this.accountSync.isAdmin;
  /** Filas aguardando análise: locais + solicitações de dono (badge). */
  readonly adminPendingCount = this.admin.pendingCount;
  /** Badge de pendentes em Reservas recebidas (null = sem badge). */
  readonly ownerReservationsBadge = this.reservations.ownerPendingBadge;
  /** Badge do sino de avisos (teto visual 99+; null = sem badge). */
  readonly notificationsBadge = this.notifications.unreadBadge;
  /** Saldo de pontos formatado p/ o menu; null = ainda não carregou. */
  readonly pointsBalanceLabel = computed(() => {
    const balance = this.points.balance();
    return balance === null ? null : formatPoints(balance);
  });
  /** Rótulo acessível do sino, com a contagem quando há não lidos. */
  readonly notificationsLabel = computed(() => {
    const count = this.notifications.unreadCount();
    if (count === null || count <= 0) return 'Avisos';
    return `Avisos, ${count} ${count === 1 ? 'não lido' : 'não lidos'}`;
  });
  /** Aviso de redirecionamento (ex.: tentou /admin sem ser admin). */
  readonly routeNotice = signal<string | null>(null);

  /** Aviso discreto de sincronização da conta/favoritos, com retry. */
  readonly syncNotice = computed(
    () => this.accountSync.notice() ?? this.favorites.syncError(),
  );
  readonly syncRetrying = signal(false);

  /** Menu no mobile (hambúrguer). No desktop os links ficam na barra. */
  readonly menuOpen = signal(false);
  /** Menu da conta no desktop (chip do usuário). */
  readonly accountMenuOpen = signal(false);
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');
  private readonly accountButton = viewChild<ElementRef<HTMLButtonElement>>('accountButton');

  private readonly currentUrl = signal(this.router.url);
  /**
   * Telas de autenticação têm o próprio painel de marca em tela cheia;
   * o topo global some nelas (senão o header sticky sobrepõe o painel).
   * Vale para as quatro: login, cadastro, esqueci e redefinir senha.
   */
  readonly showTopbar = computed(() => {
    const path = this.currentUrl().split(/[?#]/)[0];
    return !['/login', '/register', '/esqueci-minha-senha', '/redefinir-senha'].includes(path);
  });

  /**
   * Dentro do APK (Capacitor) a barra inferior nativa da cópia isolada
   * já existe: a versão web não pode duplicar. O Capacitor injeta o
   * global no WebView; no navegador comum ele não existe.
   */
  private readonly isNativeApp = (() => {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return cap?.isNativePlatform?.() === true || window.location.protocol === 'capacitor:';
  })();

  /** Teclado aberto (visualViewport encolhe): a barra sai da frente. */
  readonly keyboardOpen = signal(false);

  /** Menu inferior web: só fora do app e fora das telas de autenticação. */
  readonly showBottomNav = computed(() => this.showTopbar() && !this.isNativeApp);

  /** Aba tocada por último: indicador desliza já no toque, sem esperar a rota. */
  private readonly tappedNavIndex = signal<number | null>(null);
  /**
   * Índice da aba ativa do menu inferior (-1 fora das cinco abas).
   * No detalhe do local (e na Noite completa) o Início fica ativo:
   * é de onde a pessoa veio e para onde o polegar volta.
   */
  readonly bottomNavIndex = computed(() => {
    const tapped = this.tappedNavIndex();
    if (tapped !== null) return tapped;
    const [path, query = ''] = this.currentUrl().split('#')[0].split('?');
    if (path === '/' && new URLSearchParams(query).get('busca') === '1') return 2;
    if (path === '/' || path.startsWith('/local/') || path.startsWith('/estacionamento/')) return 0;
    if (path.startsWith('/favoritos')) return 1;
    if (path.startsWith('/meus-cupons')) return 3;
    if (path.startsWith('/conta') || path === '/login') return 4;
    return -1;
  });

  constructor() {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.currentUrl.set(event.urlAfterRedirects);
        this.tappedNavIndex.set(null);
        this.menuOpen.set(false); // navegar fecha os menus
        this.accountMenuOpen.set(false);
        this.routeNotice.set(noticeForUrl(event.urlAfterRedirects));
      });
    this.routeNotice.set(noticeForUrl(this.router.url));
    // Respiro no fim do conteúdo só quando a barra web existe
    // (no app ela não entra, então nada de espaço vazio lá).
    effect(() => {
      document.body.classList.toggle('has-web-bottom-nav', this.showBottomNav());
      // No APK a barra é a nativa: o submenu também para acima dela.
      document.body.classList.toggle(
        'has-native-bottom-nav',
        this.isNativeApp && this.showTopbar(),
      );
    });
    // Teclado do celular: visualViewport encolhe bem mais que a
    // barra de endereços; acima do limiar, esconde o menu inferior.
    const viewport = window.visualViewport;
    if (viewport) {
      const onViewport = () =>
        this.keyboardOpen.set(window.innerHeight - viewport.height > 140);
      viewport.addEventListener('resize', onViewport);
      onViewport();
    }
    // Badge da fila de aprovação: busca ao virar admin nesta sessão
    // (e ao abrir o menu, com teto no serviço) — nada de polling.
    effect(() => {
      if (this.isAdmin()) this.admin.refreshPendingCount();
    });
  }

  /** Toque numa aba do menu inferior: indicador desliza na hora. */
  navTap(index: number): void {
    this.tappedNavIndex.set(index);
    this.closeMenu();
  }

  /** Início já estando na home: sobe ao topo em vez de não fazer nada. */
  goHome(): void {
    this.navTap(0);
    if (this.currentUrl().split(/[?#]/)[0] === '/') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      this.tappedNavIndex.set(null);
    }
  }

  /**
   * Busca do menu inferior: vai à home com ?busca=1 (a home foca o
   * campo); já estando nela, foca direto e sobe ao hero.
   */
  goSearch(): void {
    this.navTap(2);
    if (this.currentUrl().split(/[?#]/)[0] === '/') {
      const input = document.querySelector<HTMLInputElement>('.hero-search input[type="search"]');
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input.focus({ preventScroll: true });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      this.tappedNavIndex.set(null);
      return;
    }
    void this.router.navigate(['/'], { queryParams: { busca: 1 } });
  }

  dismissRouteNotice(): void {
    this.routeNotice.set(null);
  }

  toggleMenu(): void {
    this.menuOpen.update((open) => !open);
    if (this.menuOpen() && this.isAdmin()) this.admin.refreshPendingCount();
    if (this.menuOpen()) {
      this.notifications.refreshUnreadCount();
      this.points.refreshBalance();
      this.reservations.refreshOwnerPendingCount();
    }
  }

  closeMenu(): void {
    this.menuOpen.set(false);
    this.accountMenuOpen.set(false);
  }

  toggleAccountMenu(): void {
    this.accountMenuOpen.update((open) => !open);
    if (this.accountMenuOpen()) {
      this.notifications.refreshUnreadCount();
      this.points.refreshBalance();
      this.reservations.refreshOwnerPendingCount();
    }
  }

  async retrySync(): Promise<void> {
    if (this.syncRetrying()) return;
    this.syncRetrying.set(true);
    try {
      if (this.accountSync.notice()) await this.accountSync.retry();
      else await this.favorites.retrySync();
    } catch {
      // O aviso continua (com o texto atualizado) para tentar de novo.
    } finally {
      this.syncRetrying.set(false);
    }
  }

  dismissSyncNotice(): void {
    this.accountSync.dismissNotice();
    this.favorites.dismissSyncError();
  }

  /** Clique fora do header fecha os menus. */
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.menuOpen() && !this.accountMenuOpen()) return;
    const header = this.host.nativeElement.querySelector('.topbar');
    if (header && !header.contains(event.target as Node)) this.closeMenu();
  }

  /** Esc fecha os menus e devolve o foco ao botão que os abriu. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.accountMenuOpen()) {
      this.accountMenuOpen.set(false);
      this.accountButton()?.nativeElement.focus();
    } else if (this.menuOpen()) {
      this.closeMenu();
      this.menuButton()?.nativeElement.focus();
    }
  }

  async logout(): Promise<void> {
    this.closeMenu();
    // Remove o registro push do servidor ainda com o token (com teto
    // de tempo no serviço): aviso desta conta não chega deslogado.
    await this.push.beforeLogout();
    this.auth.logout();
    void this.router.navigate(['/']);
  }
}

/** Texto do aviso que o guard de /admin deixa na URL ao redirecionar. */
function noticeForUrl(url: string): string | null {
  const aviso = new URLSearchParams(url.split('?')[1] ?? '').get('aviso');
  if (aviso === 'sem-acesso-admin') {
    return 'O painel de administração é só para contas administradoras da Maré. Você voltou para a busca.';
  }
  if (aviso === 'admin-verificacao') {
    return 'Não consegui confirmar agora se a sua conta é administradora, então o painel não abriu. Tente de novo em instantes.';
  }
  return null;
}
