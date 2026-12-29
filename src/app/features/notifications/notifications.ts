import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { NotificationsService } from '../../core/notifications.service';
import { RealtimeService } from '../../core/realtime.service';
import { NotificationItemResponse } from '../../shared/models';
import { PushToggle } from '../../shared/push-toggle';

type NotificationsState = 'loading' | 'ready' | 'error';

/**
 * Central de avisos (/avisos, só logado): cupons novos/vencendo e
 * eventos novos nos favoritos, movimento e vagas, pontos ganhos,
 * reservas (pedido novo, confirmação, recusa e cancelamentos),
 * decisões da conta (acesso de dono, aprovação/suspensão de local) e,
 * para a administração, solicitação de dono nova e local aguardando
 * aprovação (categoria admin; o toque segue o linkUrl do servidor,
 * /admin?aba=owners ou /admin?aba=queue). Recentes primeiro. Aviso de
 * pontos leva para /meus-pontos. Categoria/tipo desconhecido (API mais
 * nova que o front) cai no ícone/rótulo genéricos, sem quebrar a lista.
 *
 * Abrir a página NÃO marca nada como lido: tocar num aviso marca
 * aquele como lido e segue para o destino (linkUrl, ou a página do
 * local pelo placeId); "Marcar todos como lidos" é explícito.
 * Quais categorias chegam é escolha da pessoa, em /conta (Avisos).
 *
 * Com a página aberta, aviso novo pelo tempo real entra sozinho:
 * recarrega a lista em silêncio (sem skeleton, sem duplicar aviso que
 * já está na tela e sem desfazer leitura otimista em andamento).
 * Sem conexão, vale o comportamento de sempre ao abrir/navegar.
 */
@Component({
  selector: 'app-notifications',
  imports: [RouterLink, PushToggle],
  templateUrl: './notifications.html',
  styleUrl: './notifications.css',
})
export class Notifications implements OnInit {
  private readonly notifications = inject(NotificationsService);
  private readonly realtime = inject(RealtimeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private silentReloadTimer: ReturnType<typeof setTimeout> | null = null;
  private silentReloadInFlight = false;
  private silentReloadQueued = false;

  readonly state = signal<NotificationsState>('loading');
  readonly error = signal<string | null>(null);
  readonly items = signal<NotificationItemResponse[]>([]);
  readonly markingAll = signal(false);
  readonly actionError = signal<string | null>(null);

  /** Não lidos da lista (o botão de marcar todos só aparece se houver). */
  readonly unreadInList = computed(() => this.items().filter((item) => !item.isRead).length);

  ngOnInit(): void {
    this.load();
    const realtime = this.realtime.notificationCreated$.subscribe((event) => {
      // Já está na lista (ex.: evento repetido): nada a recarregar.
      if (event.notificationId && this.items().some((item) => item.id === event.notificationId)) {
        return;
      }
      this.scheduleSilentReload();
    });
    this.destroyRef.onDestroy(() => {
      realtime.unsubscribe();
      if (this.silentReloadTimer) clearTimeout(this.silentReloadTimer);
    });
  }

  retry(): void {
    this.load();
  }

  /**
   * Tocar no aviso: marca como lido (otimista, sem travar a navegação)
   * e vai para o destino, se houver. Sem destino, só marca como lido.
   */
  open(item: NotificationItemResponse): void {
    if (!item.isRead) {
      this.items.update((items) =>
        items.map((current) =>
          current.id === item.id
            ? { ...current, isRead: true, readAtUtc: new Date().toISOString() }
            : current,
        ),
      );
      // Se falhar, o badge volta ao valor anterior e a próxima
      // atualização corrige a lista — não vale travar o toque por isso.
      this.notifications.markRead(item.id).subscribe({ error: () => undefined });
    }
    const destination = destinationOf(item);
    if (destination) void this.router.navigateByUrl(destination);
  }

  markAllRead(): void {
    if (this.markingAll() || this.unreadInList() === 0) return;
    const previous = this.items();
    this.markingAll.set(true);
    this.actionError.set(null);
    this.items.update((items) =>
      items.map((item) =>
        item.isRead ? item : { ...item, isRead: true, readAtUtc: new Date().toISOString() },
      ),
    );
    this.notifications.markAllRead().subscribe({
      next: () => this.markingAll.set(false),
      error: (err: unknown) => {
        this.markingAll.set(false);
        this.items.set(previous);
        this.actionError.set(
          apiErrorMessage(err, 'Não foi possível marcar os avisos como lidos agora.'),
        );
      },
    });
  }

  /** Rótulo curto da categoria (chip no cartão). */
  categoryLabel(item: NotificationItemResponse): string {
    switch (item.category) {
      case 'coupons':
        return 'Cupons';
      case 'movement':
        return 'Movimento e vagas';
      case 'decisions':
        return 'Decisão da conta';
      case 'events':
        return 'Eventos';
      case 'points':
        return 'Pontos';
      case 'reservations':
        return 'Reservas';
      case 'admin':
        return 'Administração';
      default:
        return 'Aviso';
    }
  }

  /** Recusa/suspensão ganham o tom de alerta; o resto segue a categoria. */
  isAlert(item: NotificationItemResponse): boolean {
    return (
      item.type === 'ownerRequestRejected' ||
      item.type === 'placeRejected' ||
      item.type === 'placeSuspended' ||
      item.type === 'reservationRejected' ||
      item.type === 'reservationCancelledByOwner'
    );
  }

  /** Tempo relativo em português: agora, há 2 h, ontem, data. */
  timeLabel(isoDate: string): string {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return '';
    const diffMs = Date.now() - date.getTime();
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 1) return 'agora';
    if (minutes < 60) return `há ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `há ${hours} h`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'ontem';
    if (days < 7) return `há ${days} dias`;
    return date.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  /** Data/hora completa para o title (passar o mouse / leitor de tela). */
  fullDateLabel(isoDate: string): string {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  /** Agrupa rajadas de eventos numa recarga só. */
  private scheduleSilentReload(): void {
    if (this.silentReloadTimer) return;
    this.silentReloadTimer = setTimeout(() => {
      this.silentReloadTimer = null;
      this.reloadSilently();
    }, 250);
  }

  /**
   * Recarrega sem skeleton e sem piscar: a lista atual fica na tela
   * até a nova chegar. Leitura otimista (tocou/marcar todos, resposta
   * ainda a caminho) é preservada por id. Falha em silêncio — a lista
   * atual continua valendo e o próximo evento/navegação corrige.
   */
  private reloadSilently(): void {
    if (this.state() === 'loading') return; // a carga inicial já traz
    if (this.state() === 'error') {
      this.load(); // servidor respondeu ao evento: vale tentar de novo
      return;
    }
    if (this.silentReloadInFlight) {
      this.silentReloadQueued = true;
      return;
    }
    this.silentReloadInFlight = true;
    this.notifications.list(50).subscribe({
      next: (response) => {
        const readIds = new Set(
          this.items()
            .filter((item) => item.isRead)
            .map((item) => item.id),
        );
        this.items.set(
          (response.items ?? []).map((item) =>
            readIds.has(item.id) && !item.isRead
              ? { ...item, isRead: true, readAtUtc: item.readAtUtc ?? new Date().toISOString() }
              : item,
          ),
        );
        this.state.set('ready');
        this.finishSilentReload();
      },
      error: () => this.finishSilentReload(),
    });
  }

  private finishSilentReload(): void {
    this.silentReloadInFlight = false;
    if (this.silentReloadQueued) {
      this.silentReloadQueued = false;
      this.scheduleSilentReload();
    }
  }

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.actionError.set(null);
    this.notifications.list(50).subscribe({
      next: (response) => {
        this.items.set(response.items ?? []);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar seus avisos agora.'));
      },
    });
  }
}

/**
 * Destino do toque: o linkUrl do servidor (só caminho interno — link
 * externo ou estranho não navega) ou, sem ele, a página do local.
 */
function destinationOf(item: NotificationItemResponse): string | null {
  const link = item.linkUrl?.trim();
  if (link && link.startsWith('/') && !link.startsWith('//')) return link;
  if (item.placeId) return `/local/${item.placeId}`;
  return null;
}
