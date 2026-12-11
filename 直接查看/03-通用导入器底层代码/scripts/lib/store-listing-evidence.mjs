const STORE_ROUTE = /^\/ww\/en\/store-locator\/[^/?#]+\.html$/;

function decodeHtml(value) {
  return String(value ?? '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function attribute(segment, name) {
  const match = segment.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'is'));
  return decodeHtml(match?.[2] || '').trim();
}

function classText(segment, className) {
  const match = segment.match(new RegExp(`<[^>]+class\\s*=\\s*(["'])[^"']*(?<![\\w-])${className}(?![\\w-])[^"']*\\1[^>]*>([\\s\\S]*?)<\\/[^>]+>`, 'i'));
  return decodeHtml(String(match?.[2] || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function exactStoreRoute(segment) {
  const match = segment.match(/<a\b[^>]*\bclass\s*=\s*(["'])[^"']*\bstore-buttons__btn-listing\b[^"']*\1[^>]*>/i);
  const href = attribute(match?.[0] || '', 'href');
  if (!href) return null;
  let parsed;
  try { parsed = new URL(href, 'https://www.cassina.com'); } catch { return null; }
  if (parsed.origin !== 'https://www.cassina.com' || parsed.search || parsed.hash || !STORE_ROUTE.test(parsed.pathname)) return null;
  return parsed.pathname;
}

export function extractStoreDetailEvidence({ html, sourceReplayFile }) {
  if (typeof html !== 'string') throw new TypeError('html must be a string');
  if (!String(sourceReplayFile || '').trim()) throw new TypeError('sourceReplayFile is required');
  const records = [];
  const issues = [];
  const seen = new Set();
  const segments = html.split(/<div\b[^>]*\bdata-store-id\s*=\s*(["']).*?\1[^>]*>/is).filter((_, index) => index % 2 === 0).slice(1);

  segments.forEach((segment, recordIndex) => {
    const route = exactStoreRoute(segment);
    const title = classText(segment, 'store-name');
    const city = classText(segment, 'store-address-city');
    const streetAddress = classText(segment, 'store-address');
    const postalCode = classText(segment, 'store-zip');
    const listingLink = segment.match(/<a\b[^>]*\bclass\s*=\s*(["'])[^"']*\bstore-buttons__btn-listing\b[^"']*\1[^>]*>/i)?.[0] || '';
    const emailNode = segment.match(/<[^>]+\bclass\s*=\s*(["'])[^"']*\bstore-email\b[^"']*\1[^>]*>/i)?.[0] || '';
    const email = attribute(emailNode, 'data-email') || attribute(listingLink, 'data-email');
    const pointOfSaleId = attribute(listingLink, 'data-store-detailpointofsaleid');
    const missing = [];
    if (!route) missing.push('route');
    if (!title) missing.push('title');
    if (!streetAddress) missing.push('streetAddress');
    if (missing.length) {
      issues.push({ code: 'invalid-store-record', route, recordIndex, missing });
      return;
    }
    if (seen.has(route)) {
      issues.push({ code: 'duplicate-route', route, recordIndex });
      return;
    }
    seen.add(route);
    const addressLines = [streetAddress, city, postalCode].filter(Boolean);
    records.push({
      route,
      title,
      city,
      streetAddress,
      postalCode,
      addressLines,
      email,
      pointOfSaleId,
      evidence: { sourceReplayFile, recordIndex },
    });
  });

  return { records, issues };
}

