/**
 * Busca de endereço por CEP no cadastro do local.
 *
 * Consulta serviços públicos e gratuitos, sem chave de API, direto do
 * navegador com `fetch` nativo — assim o interceptor de auth nunca manda
 * o JWT do dono para fora, e o único dado que sai é o CEP digitado:
 *
 * 1. ViaCEP    https://viacep.com.br/ws/{cep}/json/
 * 2. BrasilAPI https://brasilapi.com.br/api/cep/v2/{cep}  (fallback)
 *
 * O fallback só entra quando o ViaCEP falha de verdade (rede, timeout ou
 * HTTP de erro). CEP inexistente é resposta definitiva, não falha:
 * ViaCEP responde 200 com `{"erro": "true"}` (string — já foi booleano
 * `true` na documentação, então os dois formatos são aceitos) e a
 * BrasilAPI responde 404. As bases podem divergir entre si (um CEP pode
 * existir numa e não na outra); quem responde primeiro manda.
 */

/** Endereço que a consulta de CEP devolve (rua/bairro podem vir vazios). */
export interface PostalCodeAddress {
  /** CEP normalizado "00000-000". */
  postalCode: string;
  /** Logradouro; vazio em CEP geral (cidade inteira, sem rua). */
  street: string;
  /** Bairro; pode vir vazio junto com o logradouro. */
  neighborhood: string;
  city: string;
  /** UF com duas letras (ex.: "SP"). */
  state: string;
  /** Serviço que respondeu (para diagnóstico; a tela não exibe). */
  source: 'viacep' | 'brasilapi';
}

export type PostalCodeLookupResult =
  | { status: 'found'; address: PostalCodeAddress }
  | { status: 'not-found' }
  /** Rede/timeout/HTTP nos dois serviços: nada foi concluído sobre o CEP. */
  | { status: 'unavailable' };

/** Tempo máximo de cada tentativa (ViaCEP e, se cair, BrasilAPI). */
const LOOKUP_TIMEOUT_MS = 8_000;

/** Só os dígitos do CEP (no máximo 8), de qualquer texto digitado/colado. */
export function postalCodeDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '').slice(0, 8);
}

/**
 * Máscara progressiva "00000-000" enquanto digita: até 5 dígitos sai como
 * está; do sexto em diante entra o hífen. Texto sem dígito vira "".
 */
export function formatPostalCode(value: string | null | undefined): string {
  const digits = postalCodeDigits(value);
  return digits.length <= 5 ? digits : `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

/** CEP completo normalizado "00000-000"; vazio ou incompleto vira null. */
export function normalizePostalCode(value: string | null | undefined): string | null {
  const digits = postalCodeDigits(value);
  return digits.length === 8 ? formatPostalCode(digits) : null;
}

/**
 * Número/complemento já digitado no fim do endereço ("Rua X, 100 - fundos"
 * devolve "100 - fundos"; "s/n" também). Serve para a busca por CEP trocar
 * o logradouro sem apagar o número que o dono já tinha escrito — o campo
 * de endereço é um só, sem número separado. Sem número no fim, null.
 */
export function addressNumberSuffix(address: string): string | null {
  const match = address
    .trim()
    .match(/(?:^|,|\s)\s*(s\/n|\d+[A-Za-z]?(?:\s*,\s*[^,]+|\s*[-–/]\s*.+)?)$/i);
  return match ? match[1].trim() : null;
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * GET JSON com timeout próprio e cancelamento externo opcional.
 * Lança em rede/timeout/HTTP de erro (exceto 404, que o chamador pode
 * querer tratar como "não encontrado" — por isso o status volta junto).
 */
async function fetchJson(
  url: string,
  signal: AbortSignal | undefined,
  fetchFn: typeof fetch,
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', onExternalAbort, { once: true });
  try {
    const response = await fetchFn(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (response.status === 404) return { status: 404, data: null };
    if (!response.ok) throw new Error(`CEP: serviço respondeu ${response.status}`);
    return { status: response.status, data: (await response.json()) as unknown };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

async function lookupViaCep(
  digits: string,
  signal: AbortSignal | undefined,
  fetchFn: typeof fetch,
): Promise<PostalCodeLookupResult> {
  const { data } = await fetchJson(
    `https://viacep.com.br/ws/${digits}/json/`,
    signal,
    fetchFn,
  );
  const record = (data ?? {}) as Record<string, unknown>;
  // Inexistente: 200 com {"erro": "true"} (string no serviço atual).
  if (record['erro'] === true || record['erro'] === 'true') {
    return { status: 'not-found' };
  }
  const city = cleanText(record['localidade']);
  const state = cleanText(record['uf']).toUpperCase();
  if (!city || !state) throw new Error('CEP: resposta do ViaCEP sem cidade/UF');
  return {
    status: 'found',
    address: {
      postalCode: formatPostalCode(digits),
      street: cleanText(record['logradouro']),
      neighborhood: cleanText(record['bairro']),
      city,
      state,
      source: 'viacep',
    },
  };
}

async function lookupBrasilApi(
  digits: string,
  signal: AbortSignal | undefined,
  fetchFn: typeof fetch,
): Promise<PostalCodeLookupResult> {
  const { status, data } = await fetchJson(
    `https://brasilapi.com.br/api/cep/v2/${digits}`,
    signal,
    fetchFn,
  );
  // Inexistente na BrasilAPI é 404 (diferente do ViaCEP, que usa 200+erro).
  if (status === 404) return { status: 'not-found' };
  const record = (data ?? {}) as Record<string, unknown>;
  const city = cleanText(record['city']);
  const state = cleanText(record['state']).toUpperCase();
  if (!city || !state) throw new Error('CEP: resposta da BrasilAPI sem cidade/UF');
  return {
    status: 'found',
    address: {
      postalCode: formatPostalCode(digits),
      // Em CEP geral a BrasilAPI manda street/neighborhood como null.
      street: cleanText(record['street']),
      neighborhood: cleanText(record['neighborhood']),
      city,
      state,
      source: 'brasilapi',
    },
  };
}

/**
 * Consulta o CEP (8 dígitos) no ViaCEP e, se ele falhar (rede, timeout ou
 * HTTP de erro), na BrasilAPI. Nunca lança: o desfecho é `found`,
 * `not-found` (resposta definitiva de um dos serviços) ou `unavailable`
 * (os dois falharam — ou a consulta foi cancelada pelo chamador).
 *
 * `fetchFn` existe para teste; no app é o `fetch` nativo do navegador.
 */
export async function lookupPostalCode(
  cep: string,
  options: { signal?: AbortSignal; fetchFn?: typeof fetch } = {},
): Promise<PostalCodeLookupResult> {
  const digits = postalCodeDigits(cep);
  if (digits.length !== 8) return { status: 'unavailable' };
  const fetchFn = options.fetchFn ?? fetch;
  try {
    return await lookupViaCep(digits, options.signal, fetchFn);
  } catch {
    if (options.signal?.aborted) return { status: 'unavailable' };
    // ViaCEP fora do ar/timeout/HTTP de erro: tenta a BrasilAPI.
  }
  try {
    return await lookupBrasilApi(digits, options.signal, fetchFn);
  } catch {
    return { status: 'unavailable' };
  }
}
