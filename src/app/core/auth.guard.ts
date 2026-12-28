import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AccountService } from './account.service';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  // Guarda para onde a pessoa queria ir: depois de entrar, volta para lá
  // (ex.: tocou em Conta deslogado, cai na conta — não numa tela genérica).
  return auth.isAuthenticated()
    ? true
    : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** Evita mostrar login/cadastro para quem já está logado (vai para a conta,
 * que serve visitante e dono). */
export const guestGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isAuthenticated() ? router.createUrlTree(['/conta']) : true;
};

/**
 * Painel da administração (/admin): só conta isAdmin.
 * - Deslogado: vai ao login (com returnUrl e aviso na tela de entrar).
 * - Logado sem isAdmin no retrato salvo: confere no GET /me antes de
 *   barrar (a conta pode ter virado admin depois do login) e atualiza
 *   o retrato; confirmando que não é admin, volta para a busca com aviso.
 * A API continua sendo a autoridade: /admin-api responde 403 para
 * não-admin mesmo se alguém forçar a rota.
 */
export const adminGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const account = inject(AccountService);
  const router = inject(Router);

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login'], {
      queryParams: { returnUrl: state.url, aviso: 'admin-login' },
    });
  }
  if (auth.isAdmin()) return true;

  try {
    const profile = await firstValueFrom(account.getMe());
    auth.updateUser({
      name: profile.name,
      email: profile.email,
      placesCount: profile.placesCount,
      isAdmin: profile.isAdmin ?? false,
      ownerAccessStatus: profile.ownerAccessStatus,
      canCreatePlaces: profile.canCreatePlaces,
      ownerRequest: profile.ownerRequest ?? null,
    });
    if (profile.isAdmin === true) return true;
  } catch {
    // Sem confirmar no servidor, não abre o painel (mas avisa o porquê).
    return router.createUrlTree(['/'], { queryParams: { aviso: 'admin-verificacao' } });
  }
  return router.createUrlTree(['/'], { queryParams: { aviso: 'sem-acesso-admin' } });
};
