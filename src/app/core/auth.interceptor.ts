import {
  HttpContextToken,
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';

/**
 * Injeta o Bearer nas chamadas à PRÓPRIA API e desloga em 401.
 *
 * Para onde o token vai (e para onde NUNCA vai):
 * - Chamadas à própria API fora de /public/ (dono, /me): sempre.
 * - /public/ é anônimo por padrão, EXCETO as escritas do visitante que
 *   aceitam conta opcional: pegar cupom (claim) e avaliar (upsert e a
 *   própria avaliação em /reviews/mine). Logado, essas vão com JWT e o
 *   cupom/avaliação nasce ligado à conta; deslogado, vão como sempre.
 * - Pedir reserva (POST /public/parking-lots/{id}/reservations) é a
 *   exceção que EXIGE conta: vai com JWT e um 401 ali é sessão morta
 *   (desloga e vai ao login com retorno), nunca repete anônimo.
 *   A comanda digital é igual: validar presença
 *   (POST .../menu-ordering/validate) e enviar pedido
 *   (POST .../menu-orders) exigem conta; a leitura
 *   GET .../menu-ordering continua pública e anônima.
 * - Terceiros (Nominatim, ViaCEP, BrasilAPI) usam fetch fora do
 *   HttpClient e nunca veem o token; mesmo se um dia usarem HttpClient,
 *   URL absoluta fora da apiUrl não recebe Authorization aqui.
 * - /auth/ (login/cadastro/recuperação) não recebe token velho.
 *
 * 401:
 * - Em endpoint autenticado: sessão morreu → desloga e vai para o login
 *   (com returnUrl para voltar).
 * - Nas escritas públicas com token: a sessão morreu mas a ação é
 *   opcional — desloga em silêncio e repete UMA vez sem token, para o
 *   visitante não perder o cupom/avaliação por causa de sessão vencida
 *   (o merge no próximo login liga à conta).
 * - Conferência de senha (trocar senha / excluir conta) e /auth/:
 *   401 ali é "senha errada", não sessão morta — não desloga.
 */

/** Escritas públicas que aceitam JWT opcional (conta do visitante). */
const OPTIONAL_AUTH_PUBLIC: ReadonlyArray<{ method: string; pattern: RegExp }> = [
  // POST /public/parking-lots/{id}/coupons/{campaignId}/claim
  { method: 'POST', pattern: /^\/public\/parking-lots\/[^/]+\/coupons\/[^/]+\/claim$/ },
  // POST /public/parking-lots/{id}/reviews (publicar/editar a própria)
  { method: 'POST', pattern: /^\/public\/parking-lots\/[^/]+\/reviews$/ },
  // GET|DELETE /public/parking-lots/{id}/reviews/mine (a própria)
  { method: 'GET', pattern: /^\/public\/parking-lots\/[^/]+\/reviews\/mine$/ },
  { method: 'DELETE', pattern: /^\/public\/parking-lots\/[^/]+\/reviews\/mine$/ },
];

/**
 * Chamada de limpeza no logout (remover a assinatura push do
 * servidor, em core/push.service.ts): o token vai junto, mas um 401
 * ali NÃO desloga nem redireciona para o login — quem chamou já está
 * saindo e decide o que fazer com a falha.
 */
export const SKIP_SESSION_EXPIRED_HANDLING = new HttpContextToken<boolean>(() => false);

/** Escritas públicas que exigem JWT (reserva de mesa/vaga). */
const REQUIRED_AUTH_PUBLIC: ReadonlyArray<{ method: string; pattern: RegExp }> = [
  // POST /public/parking-lots/{id}/reservations
  { method: 'POST', pattern: /^\/public\/parking-lots\/[^/]+\/reservations$/ },
  // POST /public/parking-lots/{id}/menu-ordering/validate (comanda)
  { method: 'POST', pattern: /^\/public\/parking-lots\/[^/]+\/menu-ordering\/validate$/ },
  // POST /public/parking-lots/{id}/menu-orders (comanda)
  { method: 'POST', pattern: /^\/public\/parking-lots\/[^/]+\/menu-orders$/ },
];

/** Caminho da chamada dentro da própria API, ou null se for de terceiro. */
function apiPath(req: HttpRequest<unknown>): string | null {
  const url = req.url;
  if (environment.apiUrl) {
    if (!url.startsWith(environment.apiUrl)) return null;
    return url.slice(environment.apiUrl.length).split('?')[0];
  }
  // apiUrl vazio = mesma origem, caminhos relativos (/auth, /me, ...).
  // URL absoluta (http://...) é de terceiro: nunca recebe token.
  if (!url.startsWith('/')) return null;
  return url.split('?')[0];
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  const path = apiPath(req);
  const isApiCall = path !== null;
  const isAuthEndpoint = path?.startsWith('/auth/') ?? false;
  const isPublicEndpoint = path?.startsWith('/public/') ?? false;
  const isOptionalAuthPublic =
    isPublicEndpoint &&
    OPTIONAL_AUTH_PUBLIC.some(
      (entry) => entry.method === req.method && entry.pattern.test(path ?? ''),
    );
  const isRequiredAuthPublic =
    isPublicEndpoint &&
    REQUIRED_AUTH_PUBLIC.some(
      (entry) => entry.method === req.method && entry.pattern.test(path ?? ''),
    );
  // Trocar senha / excluir conta conferem a senha atual: 401 = senha errada.
  const isPasswordCheck =
    (req.method === 'POST' && path === '/me/change-password') ||
    (req.method === 'DELETE' && path === '/me');

  const token = auth.token;
  const shouldAttach =
    isApiCall &&
    !isAuthEndpoint &&
    (!isPublicEndpoint || isOptionalAuthPublic || isRequiredAuthPublic) &&
    !!token;
  const request = shouldAttach
    ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
    : req;

  return next(request).pipe(
    catchError((error: unknown) => {
      const is401 = error instanceof HttpErrorResponse && error.status === 401;
      if (
        is401 &&
        isApiCall &&
        !isAuthEndpoint &&
        !isPasswordCheck &&
        !req.context.get(SKIP_SESSION_EXPIRED_HANDLING)
      ) {
        if (isOptionalAuthPublic && shouldAttach) {
          // Sessão vencida numa ação opcional: desloga e repete anônimo
          // uma única vez (next() direto não reentra no interceptor).
          auth.logout();
          const anonymous = req.clone({ headers: req.headers.delete('Authorization') });
          return next(anonymous);
        }
        if (!isPublicEndpoint || isRequiredAuthPublic) {
          auth.logout();
          const returnUrl = router.url;
          void router.navigate(['/login'], {
            queryParams: returnUrl && !returnUrl.startsWith('/login') ? { returnUrl } : undefined,
          });
        }
      }
      return throwError(() => error);
    }),
  );
};
