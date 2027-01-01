// Prévia de link por local (Open Graph) — funções puras, testáveis.
//
// Quem compartilha /local/:id no WhatsApp/Instagram/etc. quer ver nome,
// descrição e foto do estabelecimento, não a arte genérica da Maré. Os
// robôs de prévia não executam o Angular, então o Worker (index.js)
// intercepta só essas rotas e só para robôs, busca o local na API
// pública (que já filtra não aprovados) e injeta as meta tags no
// index.html servido. Usuário normal nem passa por aqui.

export const SITE_ORIGIN = 'https://marecidade.com.br';
export const API_ORIGIN = 'https://mare-api-c8h8.onrender.com';
export const FALLBACK_IMAGE = `${SITE_ORIGIN}/og-image.png`;

const BOT_PATTERN =
  /facebookexternalhit|facebot|whatsapp|twitterbot|telegrambot|linkedinbot|slackbot|discordbot|pinterest|redditbot|googlebot|bingbot|applebot|skypeuripreview|vkshare|embedly|iframely|meta-externalagent/i;

export function isPreviewBot(userAgent) {
  return BOT_PATTERN.test(userAgent ?? '');
}

const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Extrai o id de /local/:id ou do alias /estacionamento/:id. */
export function placeIdFromPath(pathname) {
  const match = /^\/(?:local|estacionamento)\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return GUID_PATTERN.test(id) ? id.toLowerCase() : null;
}

const TYPE_LABELS = {
  parking: 'Estacionamento',
  beachKiosk: 'Quiosque',
  bar: 'Bar',
  pizzeria: 'Pizzaria',
  cafe: 'Café',
  beautyStudio: 'Estúdio de beleza',
  iceCreamShop: 'Sorveteria',
  bakery: 'Padaria',
  perfumery: 'Perfumaria',
  steakhouse: 'Churrascaria',
};

/** Cidade a partir do endereço ("..., Guilhermina, Praia Grande/SP"). */
export function cityFromAddress(address) {
  if (!address) return null;
  const match = /,\s*([^,/]+)\/[A-Z]{2}\b/.exec(address);
  return match ? match[1].trim() : null;
}

/** Escapa valor que vai para atributo HTML (descrição, alt). */
export function escapeAttr(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncate(text, max) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** Foto de capa absoluta e https; relativa antiga resolve na API. */
export function absoluteImageUrl(place) {
  const raw = place?.photoUrl || place?.photos?.[0]?.url || null;
  if (!raw) return FALLBACK_IMAGE;
  try {
    const url = new URL(raw, API_ORIGIN);
    return url.protocol === 'https:' ? url.href : FALLBACK_IMAGE;
  } catch {
    return FALLBACK_IMAGE;
  }
}

/**
 * Monta título/descrição/imagem da prévia a partir do DTO público.
 * Só dado que a API pública já expõe; nada inventado.
 */
export function buildPlaceMeta(place, id) {
  const name = truncate(place?.name, 80) || 'Local na Maré';
  const type = TYPE_LABELS[place?.type] ?? null;
  const neighborhood = place?.neighborhood?.trim() || null;
  const city = cityFromAddress(place?.address);
  const where = [neighborhood, city].filter(Boolean).join(', ');

  const titleParts = [name];
  if (type && where) titleParts.push(`${type} em ${where}`);
  else if (type) titleParts.push(type);
  else if (where) titleParts.push(where);
  const title = `${titleParts.join(' · ')} | Maré`;

  const status = place?.openingStatusLabel?.trim() || null;
  const description = truncate(
    [status, place?.description].filter(Boolean).join(' — ') ||
      `${name}${where ? `, em ${where}` : ''}. Veja fotos, horário e como chegar na Maré.`,
    200,
  );

  return {
    title,
    titleAttr: escapeAttr(title),
    description: escapeAttr(description),
    image: absoluteImageUrl(place),
    imageAlt: escapeAttr(`Foto de ${name}`),
    url: `${SITE_ORIGIN}/local/${id}`,
  };
}
