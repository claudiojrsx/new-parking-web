/**
 * Clima e condição do mar (Open-Meteo, via API pública) — tradução dos
 * códigos WMO e formatação pt-BR para a seção "Clima e mar agora" do
 * detalhe do quiosque. Linguagem simples, sem jargão.
 */

/** Grupo visual da condição (ícone SVG da seção). */
export type WeatherIconGroup =
  | 'sun'
  | 'moon'
  | 'partly'
  | 'cloud'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'storm';

export interface WeatherCondition {
  label: string;
  icon: WeatherIconGroup;
}

/**
 * Código WMO (weather_code do Open-Meteo) → rótulo simples em pt-BR.
 * isDay=false troca céu limpo/parcialmente nublado pelo ícone de noite.
 * Código desconhecido ou ausente = null (a seção omite o rótulo).
 */
export function weatherCondition(
  weatherCode: number | null,
  isDay: boolean | null,
): WeatherCondition | null {
  if (weatherCode === null || weatherCode === undefined) return null;
  const night = isDay === false;
  switch (weatherCode) {
    case 0:
      return { label: 'Céu limpo', icon: night ? 'moon' : 'sun' };
    case 1:
      return { label: 'Predominantemente limpo', icon: night ? 'moon' : 'sun' };
    case 2:
      return { label: 'Parcialmente nublado', icon: night ? 'moon' : 'partly' };
    case 3:
      return { label: 'Nublado', icon: 'cloud' };
    case 45:
    case 48:
      return { label: 'Neblina', icon: 'fog' };
    case 51:
      return { label: 'Garoa fraca', icon: 'drizzle' };
    case 53:
      return { label: 'Garoa moderada', icon: 'drizzle' };
    case 55:
      return { label: 'Garoa forte', icon: 'drizzle' };
    case 56:
    case 57:
      return { label: 'Garoa congelante', icon: 'drizzle' };
    case 61:
      return { label: 'Chuva fraca', icon: 'rain' };
    case 63:
      return { label: 'Chuva moderada', icon: 'rain' };
    case 65:
      return { label: 'Chuva forte', icon: 'rain' };
    case 66:
    case 67:
      return { label: 'Chuva congelante', icon: 'rain' };
    case 71:
      return { label: 'Neve fraca', icon: 'snow' };
    case 73:
      return { label: 'Neve moderada', icon: 'snow' };
    case 75:
      return { label: 'Neve forte', icon: 'snow' };
    case 77:
      return { label: 'Neve', icon: 'snow' };
    case 80:
      return { label: 'Pancadas de chuva fracas', icon: 'rain' };
    case 81:
      return { label: 'Pancadas de chuva moderadas', icon: 'rain' };
    case 82:
      return { label: 'Pancadas de chuva fortes', icon: 'rain' };
    case 85:
    case 86:
      return { label: 'Pancadas de neve', icon: 'snow' };
    case 95:
      return { label: 'Trovoada', icon: 'storm' };
    case 96:
    case 99:
      return { label: 'Trovoada com granizo', icon: 'storm' };
    default:
      return null;
  }
}

/**
 * Direção em graus → ponto cardeal pt-BR (N, NE, L, SE, S, SO, O, NO),
 * em faixas de 45° centradas em cada ponto. Para o vento é a direção
 * DE ONDE ele vem (convenção do Open-Meteo); para a onda, a direção de
 * onde ela vem também.
 */
export function cardinalDirection(degrees: number | null): string | null {
  if (degrees === null || degrees === undefined || !Number.isFinite(degrees)) return null;
  const points = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const normalized = ((degrees % 360) + 360) % 360;
  return points[Math.round(normalized / 45) % 8];
}

/**
 * Rótulo simples do mar pela altura da onda (critério fechado da etapa):
 *   < 0,5 m          → mar calmo
 *   0,5 m a < 1,0 m  → mar moderado
 *   1,0 m a 1,5 m    → mar agitado
 *   > 1,5 m          → mar bem agitado
 */
export function seaStateLabel(waveHeightMeters: number | null): string | null {
  if (waveHeightMeters === null || waveHeightMeters === undefined) return null;
  if (waveHeightMeters < 0.5) return 'Mar calmo';
  if (waveHeightMeters < 1.0) return 'Mar moderado';
  if (waveHeightMeters <= 1.5) return 'Mar agitado';
  return 'Mar bem agitado';
}

const oneDecimal = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const integer = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

/** "28,4" (1 casa decimal, vírgula pt-BR); null = omite o item. */
export function formatOneDecimal(value: number | null): string | null {
  return value === null || value === undefined || !Number.isFinite(value)
    ? null
    : oneDecimal.format(value);
}

/** "18" (inteiro arredondado, pt-BR); null = omite o item. */
export function formatInteger(value: number | null): string | null {
  return value === null || value === undefined || !Number.isFinite(value)
    ? null
    : integer.format(value);
}

/**
 * Horário da observação curto em pt-BR, sempre no fuso de Brasília
 * (America/Sao_Paulo), independente do fuso do aparelho: "28/12 às 11:15".
 * Data inválida = null (o rodapé omite o horário, mantém a atribuição).
 */
export function observedAtLabel(observedAtUtc: string): string | null {
  const date = new Date(observedAtUtc);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  // pt-BR devolve "28/12, 11:15" (ou "28/12 às 11:15" conforme o motor).
  return formatted.replace(/,\s*/, ' às ');
}
