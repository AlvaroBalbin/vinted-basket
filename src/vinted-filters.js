import { COUNTRIES, DOMAIN } from "../vendor/vinted-client/types.js";
import { getColors, searchBrands } from "../vendor/vinted-client/endpoints.js";

// Multi-marketplace metadata: domain, currency, approximate GBP FX rate, and
// seller country codes that ship domestically within each Vinted region.
export const MARKETPLACES = {
  uk: {
    country: "uk",
    domain: DOMAIN.uk,
    origin: `https://${DOMAIN.uk}`,
    currency: "GBP",
    toGbp: 1,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["UK", "GB"]),
  },
  es: {
    country: "es",
    domain: DOMAIN.es,
    origin: `https://${DOMAIN.es}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["ES", "FR", "IT", "PT", "BE", "NL"]),
  },
  fr: {
    country: "fr",
    domain: DOMAIN.fr,
    origin: `https://${DOMAIN.fr}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["FR", "ES", "IT", "BE", "NL", "PT", "DE"]),
  },
  de: {
    country: "de",
    domain: DOMAIN.de,
    origin: `https://${DOMAIN.de}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 5.0,
    sellerCountries: new Set(["DE", "AT", "FR", "IT", "NL", "BE"]),
  },
  it: {
    country: "it",
    domain: DOMAIN.it,
    origin: `https://${DOMAIN.it}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["IT", "FR", "ES", "PT", "BE", "NL", "DE"]),
  },
  nl: {
    country: "nl",
    domain: DOMAIN.nl,
    origin: `https://${DOMAIN.nl}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["NL", "BE", "FR", "ES", "IT", "DE"]),
  },
  be: {
    country: "be",
    domain: DOMAIN.be,
    origin: `https://${DOMAIN.be}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["BE", "NL", "FR", "ES", "IT", "DE"]),
  },
  pt: {
    country: "pt",
    domain: DOMAIN.pt,
    origin: `https://${DOMAIN.pt}`,
    currency: "EUR",
    toGbp: 0.85,
    defaultDelivery: 4.5,
    sellerCountries: new Set(["PT", "ES", "FR", "IT"]),
  },
  pl: {
    country: "pl",
    domain: DOMAIN.pl,
    origin: `https://${DOMAIN.pl}`,
    currency: "PLN",
    toGbp: 0.2,
    defaultDelivery: 20,
    sellerCountries: new Set(["PL"]),
  },
};

export const SUPPORTED_COUNTRIES = Object.keys(MARKETPLACES);
export const ALLOWED_ORIGINS = new Set(
  COUNTRIES.map((code) => `https://${DOMAIN[code]}`),
);

export function getMarketplace(country = "uk") {
  const key = String(country || "uk").toLowerCase();
  return MARKETPLACES[key] ?? null;
}

export function countryFromOrigin(origin) {
  for (const code of COUNTRIES) {
    if (`https://${DOMAIN[code]}` === origin) return code;
  }
  return null;
}

export function convertToGbp(amount, currency = "GBP") {
  if (!Number.isFinite(amount)) return amount;
  const code = String(currency || "GBP").toUpperCase();
  if (code === "GBP") return Math.round(amount * 100) / 100;
  if (code === "EUR") return Math.round(amount * 0.85 * 100) / 100;
  if (code === "PLN") return Math.round(amount * 0.2 * 100) / 100;
  if (code === "USD") return Math.round(amount * 0.79 * 100) / 100;
  return Math.round(amount * 100) / 100;
}

const TTL_MS = 60 * 60 * 1000;
const brandCache = new Map();
const colorCache = new Map();

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export async function resolveBrandId(client, brandName, country = "uk") {
  if (!brandName || typeof client?.apiGet !== "function") return null;
  const target = norm(brandName);
  if (!target) return null;
  const cacheKey = `${country}:${target}`;
  const cached = brandCache.get(cacheKey);
  if (cached && Date.now() - cached.time < TTL_MS) return cached.value;
  try {
    const matches = await searchBrands(client, brandName, country);
    const exact = matches.find((b) => norm(b.title) === target);
    const starts = matches.find((b) => norm(b.title).startsWith(target));
    const best = exact ?? starts ?? null;
    const value = best && Number.isInteger(best.id) && best.id > 0 ? best.id : null;
    brandCache.set(cacheKey, { time: Date.now(), value });
    return value;
  } catch {
    return null;
  }
}

export async function resolveColorIds(client, colorNames = [], country = "uk") {
  if (!colorNames?.length || typeof client?.apiGet !== "function") return [];
  const cached = colorCache.get(country);
  let palette = cached && Date.now() - cached.time < TTL_MS ? cached.value : null;
  if (!palette) {
    try {
      palette = await getColors(client, country);
      colorCache.set(country, { time: Date.now(), value: palette });
    } catch {
      return [];
    }
  }
  const aliases = { gray: "grey", tan: "brown", sand: "beige", ecru: "cream", olive: "khaki" };
  const ids = [];
  for (const raw of colorNames) {
    const wanted = aliases[norm(raw)] ?? norm(raw);
    const hit = palette.find((c) => norm(c.title) === wanted || norm(c.code) === wanted);
    if (hit && Number.isInteger(hit.id)) ids.push(hit.id);
  }
  return [...new Set(ids)];
}

// Vinted's Men's (2050) and Women's (1904) clothing categories exclude shoes,
// belts, bags, scarves, watches, accessories and open-world items.
const CLOTHING_KINDS = new Set([
  "shirts",
  "jumpers",
  "gilets",
  "jackets",
  "trousers",
  "shorts",
]);

export function catalogCategoryId(kind, department) {
  if (!CLOTHING_KINDS.has(kind)) return undefined;
  if (department === "men") return 2050;
  if (department === "women") return 1904;
  return undefined;
}

export function conditionFiltersFor(minCondition = "good") {
  const order = ["satisfactory", "good", "very_good", "new_without_tags", "new_with_tags"];
  const idx = order.indexOf(minCondition);
  return idx >= 0 ? order.slice(idx) : ["good", "very_good", "new_without_tags", "new_with_tags"];
}
