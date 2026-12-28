import { HttpErrorResponse } from '@angular/common/http';

/**
 * Extrai uma mensagem amigável dos formatos de erro da API:
 * - { "error": "..." } (middleware do backend)
 * - ProblemDetails de validação do ASP.NET: { errors: { Campo: ["..."] } }
 */
export function apiErrorMessage(error: unknown, fallback = 'Algo deu errado. Tente novamente.'): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) {
      return 'Não consegui falar com a API. Confira se o backend está rodando.';
    }
    const body = error.error as { error?: string; errors?: Record<string, string[]> } | null;
    if (body?.error) return body.error;
    if (body?.errors) {
      const messages = Object.values(body.errors).flat();
      if (messages.length) return messages.join(' ');
    }
    if (error.status === 401) return 'Sessão expirada. Faça login de novo.';
    if (error.status === 404) return 'Não encontrado.';
  }
  return fallback;
}
