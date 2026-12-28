import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { MyPointsResponse } from '../shared/models';
import { AuthService } from './auth.service';
import { RealtimeService } from './realtime.service';

/**
 * Pontos e fidelidade da conta (GET /me/points, sempre autenticado; o
 * interceptor anexa o JWT). Usar um cupom vinculado à conta rende 10
 * pontos; recompensa é campanha com pointsCost > 0 e a troca reusa o
 * claim público de cupom (core/coupons.service.ts).
 *
 * O saldo conhecido mora aqui para o menu da conta, o atalho em
 * /conta, o detalhe público e a página /meus-pontos lerem o mesmo
 * valor. Com o tempo real conectado (core/realtime.service.ts), o
 * evento pointsChanged atualiza o saldo na hora — cupom validado no
 * balcão rende pontos com a tela aberta. Sem conexão, sem polling:
 * busca ao logar (e ao abrir o app já logado), ao abrir os menus do
 * header (teto de 1x/15s) e quando uma tela carrega /me/points ou
 * troca uma recompensa. Erro de rede não quebra o header: mantém o
 * último saldo conhecido (ou nenhum, se nunca carregou) — mesmo
 * padrão do sino de avisos.
 */
@Injectable({ providedIn: 'root' })
export class PointsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(RealtimeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly baseUrl = `${environment.apiUrl}/me`;

  /** Saldo conhecido; null = ainda não carregou (menu sem número). */
  readonly balance = signal<number | null>(null);

  private fetchedAt = 0;
  private fetching = false;

  constructor() {
    // Logou (ou abriu já logado): busca o saldo. Deslogou: some.
    effect(() => {
      const authenticated = this.auth.isAuthenticated();
      untracked(() => {
        if (authenticated) {
          this.refreshBalance(true);
        } else {
          this.balance.set(null);
          this.fetchedAt = 0;
        }
      });
    });

    // Tempo real: saldo novo vem no evento; sem ele, busca pela API.
    const realtime = this.realtime.pointsChanged$.subscribe((event) => {
      if (!this.auth.isAuthenticated()) return;
      if (event.balance !== null) this.noteBalance(event.balance);
      else this.refreshBalance(true);
    });
    this.destroyRef.onDestroy(() => realtime.unsubscribe());
  }

  /** Saldo + histórico + recompensas (página /meus-pontos). */
  getMyPoints(): Observable<MyPointsResponse> {
    return this.http
      .get<MyPointsResponse>(`${this.baseUrl}/points`)
      .pipe(tap((response) => this.noteBalance(response.balance)));
  }

  /**
   * Atualiza só o saldo conhecido — no máximo 1x/15s (force ignora o
   * teto, ex.: logo depois de logar ou de trocar uma recompensa).
   * Falha em silêncio: saldo no menu é enfeite, não pode quebrar a
   * navegação.
   */
  refreshBalance(force = false): void {
    if (!this.auth.isAuthenticated() || this.fetching) return;
    if (!force && Date.now() - this.fetchedAt < 15_000) return;
    this.fetching = true;
    this.fetchedAt = Date.now();
    this.getMyPoints().subscribe({
      next: () => {
        this.fetching = false;
      },
      error: () => {
        // Mantém o último saldo conhecido; o próximo menu tenta de novo.
        this.fetching = false;
      },
    });
  }

  private noteBalance(balance: number | null | undefined): void {
    if (typeof balance === 'number' && Number.isFinite(balance)) {
      this.balance.set(Math.max(0, Math.trunc(balance)));
      this.fetchedAt = Date.now();
    }
  }
}
