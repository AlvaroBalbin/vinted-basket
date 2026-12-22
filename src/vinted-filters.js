import { COUNTRIES, DOMAIN } from "../vendor/vinted-client/types.js";
import { getColors, getSizeGroups, searchBrands } from "../vendor/vinted-client/endpoints.js";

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
const sizeGroupCache = new Map();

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
      if (palette.length) colorCache.set(country, { time: Date.now(), value: palette });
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

export async function resolveSizeIds(client, kind, fit = {}, department = "men", country = "uk") {
  if (!fit || typeof client?.apiGet !== "function") return [];
  const hasFilter =
    (fit.sizes && fit.sizes.length > 0) ||
    fit.collarCm != null ||
    fit.waistIn != null ||
    fit.lengthCm != null;
  if (!hasFilter) return [];

  const cached = sizeGroupCache.get(country);
  let groups = cached && Date.now() - cached.time < TTL_MS ? cached.value : null;
  if (!groups) {
    try {
      groups = await getSizeGroups(client, country);
      if (groups.length) sizeGroupCache.set(country, { time: Date.now(), value: groups });
    } catch {
      return [];
    }
  }
  const byDesc = (pattern) => groups.filter((g) => pattern.test(String(g.description || "")));
  const ids = new Set();

  if (kind === "shirts" && fit.collarCm != null) {
    const cm = Number(fit.collarCm);
    for (const g of byDesc(/men'?s shirts|collar \(cm\)/i)) {
      for (const s of g.sizes ?? []) {
        if (new RegExp(`\\b${cm}\\s*cm\\b`, "i").test(s.title)) ids.add(s.id);
      }
    }
    return [...ids];
  }

  if ((kind === "trousers" || kind === "shorts") && fit.waistIn) {
    const [minW, maxW] = fit.waistIn;
    const targetGroups =
      department === "women" ? byDesc(/^waist$/i) : byDesc(/men'?s trousers|^waist$/i);
    for (const g of targetGroups) {
      for (const s of g.sizes ?? []) {
        const m = s.title.match(/^W(\d{2})$/i);
        if (m && Number(m[1]) >= minW && Number(m[1]) <= maxW) ids.add(s.id);
      }
    }
    return [...ids];
  }

  if (kind === "belts") {
    const [minCm, maxCm] = fit.lengthCm ?? [null, null];
    const beltGroups =
      department === "women"
        ? byDesc(/women'?s belts/i)
        : department === "men"
          ? byDesc(/men'?s belts|women'?s belts/i)
          : byDesc(/belts/i).filter((g) => !/kids|maternity/i.test(g.description));
    for (const g of beltGroups) {
      for (const s of g.sizes ?? []) {
        if (/adjustable|one size/i.test(s.title)) {
          ids.add(s.id);
          continue;
        }
        if (minCm != null) {
          const cmM = s.title.match(/(\d{2,3})\s*cm/i);
          const inM = s.title.match(/^(\d{2})\s*inch/i);
          const cm = cmM ? Number(cmM[1]) : inM ? Number(inM[1]) * 2.5 : null;
          if (cm !== null && cm >= minCm - 1 && cm <= maxCm + 1) ids.add(s.id);
        } else if (fit.sizes?.length) {
          const titleUp = s.title.toUpperCase();
          if (fit.sizes.some((wanted) => titleUp.includes(wanted))) ids.add(s.id);
        }
      }
    }
    return [...ids];
  }

  if (kind === "shoes" && fit.sizes?.length) {
    const shoeGroups =
      department === "women"
        ? byDesc(/^footwear$|^uk$/i)
        : byDesc(/men'?s shoes|^uk$/i);
    const wantedNums = fit.sizes
      .map((s) => s.match(/^(?:UK\s*)?(\d{1,2}(?:\.5)?)$/i)?.[1])
      .filter(Boolean);
    for (const g of shoeGroups) {
      for (const s of g.sizes ?? []) {
        const num = s.title.match(/^(?:UK\s*)?(\d{1,2}(?:\.5)?)$/i)?.[1];
        if (num && wantedNums.includes(num)) ids.add(s.id);
      }
    }
    return [...ids];
  }

  if (fit.sizes?.length) {
    const letterGroups =
      department === "women"
        ? byDesc(/women'?s items|^s\/m\/l$/i)
        : department === "men"
          ? byDesc(/men'?s sizes|^s\/m\/l$/i)
          : byDesc(/men'?s sizes|women'?s items|^s\/m\/l$/i);
    for (const g of letterGroups) {
      for (const s of g.sizes ?? []) {
        const lead = s.title.split("/")[0].trim().toUpperCase();
        if (fit.sizes.includes(lead)) ids.add(s.id);
      }
    }
  }
  return [...ids];
}
