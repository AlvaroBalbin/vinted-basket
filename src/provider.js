// Reuse the maintained parser and operations from the repo tested in the shopping chat.
import { searchItems, getSeller, getSellerItems } from "../vendor/vinted-client/endpoints.js";
import { SORT_VALUE } from "../vendor/vinted-client/types.js";
import { assessFit, collarSearchInches, conditionTier, eligible, InputError, planBasket, rankItems } from "./engine.js";
import {
  ALLOWED_ORIGINS,
  catalogCategoryId,
  conditionFiltersFor,
  convertToGbp,
  countryFromOrigin,
  getMarketplace,
  resolveBrandId,
  resolveColorIds,
  resolveSizeIds,
} from "./vinted-filters.js";
import { triageFinalists } from "./vision.js";

export class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProviderError";
  }
}
const ORIGIN = "https://www.vinted.co.uk";
const REQUEST_LIMIT = 48;
const DETAIL_CHECK_LIMIT = 20;
const SELLER_CHECK_LIMIT = 14;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export class PublicVintedTransport {
  constructor({ fetcher = fetch, delay = 1800, timeout = 12000, requestLimit = REQUEST_LIMIT } = {}) {
    this.fetcher = fetcher;
    this.delay = delay;
    this.timeout = timeout;
    this.requestLimit = requestLimit;
    this.cookies = new Map();
    this.next = 0;
    this.blocked = false;
    this.calls = 0;
  }
  async request(path, accept = "text/html", redirects = 0, country = "uk") {
    if (this.blocked)
      throw new ProviderError(
        "Vinted has blocked this connection. Live search has stopped. Try again later or use listing import.",
      );
    if (++this.calls > this.requestLimit)
      throw new ProviderError(
        "This search reached its request limit. Try a narrower brief.",
      );
    const market = getMarketplace(country);
    if (!market)
      throw new ProviderError(`Unsupported Vinted marketplace: ${country}.`);
    const url = new URL(path, market.origin);
    if (!ALLOWED_ORIGINS.has(url.origin))
      throw new ProviderError("Only supported Vinted marketplace URLs are allowed.");
    const targetCountry = countryFromOrigin(url.origin) ?? country;
    await pause(Math.max(0, this.next - Date.now()));
    this.next = Date.now() + this.delay;
    const cookie = this.cookies.get(targetCountry) ?? "";
    let response;
    try {
      response = await this.fetcher(url.href, {
        headers: {
          Accept: accept,
          "Accept-Language": targetCountry === "uk" ? "en-GB,en;q=0.9" : `${targetCountry},en;q=0.8`,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        signal: AbortSignal.timeout(this.timeout),
        redirect: "manual",
      });
    } catch {
      throw new ProviderError(
        "Vinted did not respond. Try again later or rank listing details you already have.",
      );
    }
    if ([401, 403, 429].includes(response.status)) {
      this.blocked = true;
      await response.body?.cancel();
      throw new ProviderError(
        `Vinted declined live access (${response.status}). No bypass or automatic retry was attempted.`,
      );
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects >= 1)
        throw new ProviderError("Vinted redirected this request unexpectedly.");
      const target = new URL(location, url);
      const originalItem = url.pathname.match(/^\/items\/(\d+)(?:-|$)/)?.[1];
      const targetItem = target.pathname.match(/^\/items\/(\d+)(?:-|$)/)?.[1];
      if (
        target.origin !== url.origin ||
        target.username ||
        target.password ||
        !originalItem ||
        targetItem !== originalItem
      )
        throw new ProviderError("Vinted redirected this request unexpectedly.");
      return this.request(target.href, accept, redirects + 1, targetCountry);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderError(
        `Vinted returned ${response.status}. Try again later.`,
      );
    }
    return response;
  }
  async bootstrap(country = "uk") {
    if (this.cookies.has(country)) return;
    const r = await this.request("/catalog", "text/html", 0, country);
    const cookies = r.headers.getSetCookie?.() || [];
    const header = cookies
      .map((s) => s.split(";")[0])
      .filter((s) => s.slice(s.indexOf("=") + 1))
      .join("; ");
    await r.body?.cancel();
    this.cookies.set(country, header);
  }
  async pageGet(country, path, parse) {
    if (!getMarketplace(country))
      throw new ProviderError(`Unsupported Vinted marketplace: ${country}.`);
    await this.bootstrap(country);
    const r = await this.request(path, "text/html", 0, country);
    const text = await r.text();
    if (/captcha-delivery|cf-chl-|verify you are human/i.test(text)) {
      this.blocked = true;
      throw new ProviderError(
        "Vinted requested a security check. Live search has stopped.",
      );
    }
    return parse(text);
  }
  async apiGet(country, path) {
    if (!getMarketplace(country))
      throw new ProviderError(`Unsupported Vinted marketplace: ${country}.`);
    await this.bootstrap(country);
    return (await this.request(path, "application/json", 0, country)).json();
  }
  async fetchHtml(url) {
    const parsed = new URL(url);
    const country = countryFromOrigin(parsed.origin) ?? "uk";
    const r = await this.request(url, "text/html", 0, country);
    return { status: r.status, body: await r.text() };
  }
}

export function parseListingUrl(value, { allowAllCountries = false } = {}) {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new InputError("Paste a full Vinted listing link.");
  }
  const m = u.pathname.match(/^\/items\/(\d+)(?:-[^/]*)?\/?$/);
  const country = countryFromOrigin(u.origin);
  const validHost = allowAllCountries
    ? Boolean(country && getMarketplace(country))
    : u.hostname === "www.vinted.co.uk";
  if (
    u.protocol !== "https:" ||
    !validHost ||
    u.port ||
    u.username ||
    u.password ||
    !m
  )
    throw new InputError(
      allowAllCountries
        ? "Use a supported https://www.vinted.*/items/ listing link."
        : "Use a https://www.vinted.co.uk/items/ listing link.",
    );
  return { id: Number(m[1]), url: `${u.origin}${u.pathname.replace(/\/$/, "")}`, country: country ?? "uk" };
}

function clean(item, kind, country = "uk") {
  const allowAllCountries = country !== "uk";
  const parsed = parseListingUrl(item.url, { allowAllCountries });
  const rawPrice = Number(item.price);
  const rawCurrency = String(item.currency || getMarketplace(country)?.currency || "GBP").toUpperCase();
  const price = rawCurrency === "GBP" ? rawPrice : convertToGbp(rawPrice, rawCurrency);
  return {
    id: String(item.id),
    title: String(item.title).slice(0, 180),
    brand: String(item.brand || ""),
    kind,
    price,
    currency: "GBP",
    ...(rawCurrency !== "GBP" ? { originalPrice: rawPrice, originalCurrency: rawCurrency } : {}),
    ...(parsed.country !== "uk" ? { country: parsed.country } : {}),
    size: String(item.size || ""),
    description: String(item.description || "").slice(0, 3000),
    url: parsed.url,
    photoUrl: validImage(item.photoUrl || item.photos?.[0]),
    favouriteCount: typeof item.favouriteCount === "number" ? item.favouriteCount : null,
    sellerId: item.seller?.id ? String(item.seller.id) : null,
    sellerName: item.seller?.username || "",
    condition: String(item.condition || "Not specified"),
    available: item.raw?.ld?.offers?.availability !== "OutOfStock",
    observedAt: new Date().toISOString(),
  };
}
function validImage(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      /^images\d*\.vinted\.net$/.test(u.hostname)
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function listingGallery(html, primary) {
  const photos = new Map();
  for (const [tag] of html.matchAll(/<img\b[^>]*\bdata-testid="item-photo-\d+--img"[^>]*>/gi)) {
    const index = Number(tag.match(/\bdata-testid="item-photo-(\d+)--img"/i)[1]);
    const url = validImage(tag.match(/\bsrc="([^"]+)"/i)?.[1].replaceAll("&amp;", "&"));
    if (url && !photos.has(index)) photos.set(index, url);
  }
  const urls = [...new Set([...photos].sort(([a], [b]) => a - b).map(([, url]) => url))];
  if (urls.length) return { urls, source: "listing_gallery" };
  return { urls: [...new Set((Array.isArray(primary) ? primary : [primary]).map(validImage).filter(Boolean))],
    source: "listing_metadata" };
}

function publicDetail(html) {
  const m = html.match(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (!m)
    throw new ProviderError(
      "This listing could not be read. It may have sold or been removed.",
    );
  let ld;
  try {
    ld = JSON.parse(m[1]);
  } catch {
    throw new ProviderError("Vinted returned an unreadable listing.");
  }
  if (Array.isArray(ld)) ld = ld.find((x) => x["@type"] === "Product");
  if (!ld || ld["@type"] !== "Product")
    throw new ProviderError("This page is not a readable listing.");
  const rawPrice = Number(ld.offers?.price);
  const rawCurrency = String(ld.offers?.priceCurrency || "GBP").toUpperCase();
  const includedMatch =
    html.match(/aria-label="[£€$]\s*([\d.,]+)\s*(?:includes Vinted fee|Buyer Protection|incl)/i) ??
    html.match(/aria-label="([\d.,]+)\s*[£€$]\s*(?:incl|compris|protección|frais|Buyer)/i);
  const includedNum = includedMatch?.[1]
    ? Number(includedMatch[1].replace(/\.(?=\d{3}\b)/g, "").replace(",", "."))
    : null;
  const rawFee = Number.isFinite(includedNum)
    ? Math.round((includedNum - rawPrice) * 100) / 100
    : null;
  const price = rawCurrency === "GBP" ? rawPrice : convertToGbp(rawPrice, rawCurrency);
  const fee = rawFee !== null && Number.isFinite(rawFee) && rawFee >= 0
    ? (rawCurrency === "GBP" ? rawFee : convertToGbp(rawFee, rawCurrency))
    : null;
  const size = html
    .match(/itemprop="size"[^>]*>\s*<span[^>]*>\s*([^<]{1,70})</i)?.[1]
    ?.trim();
  const grade = html.match(/\bitemprop=["']status["'][^>]*>\s*<span\b[^>]*>\s*([^<]{1,70})</i)?.[1]?.trim();
  return {
    ld,
    price,
    rawPrice,
    rawCurrency,
    fee,
    size,
    listedCondition: conditionTier(grade) ? grade : null,
  };
}

export async function readListing(client, reference, kind, { allowAllCountries = false } = {}) {
  const { id, url, country } = parseListingUrl(reference, { allowAllCountries });
  const { body } = await client.fetchHtml(url);
  const { ld, price, rawPrice, rawCurrency, fee, size, listedCondition } = publicDetail(body);
  const gallery = listingGallery(body, ld.image);
  const sellerId = body.match(/href="\/member\/(\d+)/)?.[1];
  return {
    id: String(id),
    title: String(ld.name || "").slice(0, 180),
    brand: String(ld.brand?.name || ""),
    kind,
    price,
    currency: "GBP",
    ...(rawCurrency !== "GBP" ? { originalPrice: rawPrice, originalCurrency: rawCurrency } : {}),
    ...(country !== "uk" ? { country } : {}),
    size: size || "",
    description: String(ld.description || "").slice(0, 3000),
    url,
    photoUrl: gallery.urls[0] ?? null,
    photoUrls: gallery.urls,
    photoSource: gallery.source,
    sellerId: sellerId || null,
    sellerName: "",
    listedCondition,
    condition: listedCondition ?? (ld.offers?.itemCondition?.split("/").pop() || "Not specified"),
    available: ld.offers?.availability?.split("/").pop() === "InStock",
    fee,
    observedAt: new Date().toISOString(),
  };
}

export async function discover(
  profile,
  { client = new PublicVintedTransport(), onProgress = () => {}, expandWardrobes = true,
    extraSearches = true, onSnapshot, preview = false, deep = false, excludeIds = new Set(),
    seedBasket = [], personal, resolveFilters, vision, visionAnalyze } = {},
) {
  const items = [],
    warnings = [],
    seen = new Set();
  let queryCount = 0;
  const countries = profile.countries?.length ? profile.countries : ["uk"];
  const useNative = resolveFilters ?? (client instanceof PublicVintedTransport);
  const brands = profile.brands.length ? profile.brands : [""];
  const searches = [];
  for (const country of countries) {
    let colorIds = [];
    if (useNative && profile.colors?.length) {
      colorIds = await resolveColorIds(client, profile.colors, country);
    }
    const brandIdMap = new Map();
    if (useNative && profile.brands.length) {
      for (const b of profile.brands) {
        const bid = await resolveBrandId(client, b, country);
        if (bid) brandIdMap.set(b, bid);
      }
    }
    for (const want of profile.wants) {
      const fit = profile.fitByKind[want.kind];
      const sizeIds = useNative
        ? await resolveSizeIds(client, want.kind, fit, profile.department, country)
        : [];
      for (const brand of brands) {
        const isGenericKind = want.kind === "items" || want.kind === "accessories";
        const kind =
          want.kind === "trousers" || want.kind === "shoes" || want.kind === "shorts"
            ? want.kind
            : isGenericKind
              ? ""
              : want.kind.replace(/s$/, "");
        const collarCm = fit.collarCm;
        const collar = collarCm === null ? "" : String(collarSearchInches(collarCm));
        const style = profile.styleByKind?.[want.kind]?.search;
        const query = isGenericKind
          ? [brand, style || profile.brief.slice(0, 48).trim()].filter(Boolean).join(" ")
          : [brand, kind, collar].filter(Boolean).join(" ");
        const shoeSize = fit.sizes.find((size) => /^UK\s*\d/.test(size)) ??
          fit.sizes.find((size) => /^\d{1,2}(?:\.5)?$/.test(size) && Number(size) <= 20);
        const trouserSize = fit.waistIn && fit.inseamIn &&
          fit.waistIn[0] === fit.waistIn[1] && fit.inseamIn[0] === fit.inseamIn[1]
          ? `W${fit.waistIn[0]} L${fit.inseamIn[0]}` : "";
        const targeted = want.kind === "shoes" && style
          ? [brand, style, shoeSize].filter(Boolean).join(" ")
          : want.kind === "trousers" && trouserSize
            ? [brand, style || kind, trouserSize].filter(Boolean).join(" ") : null;
        searches.push({
          country,
          want,
          query,
          targeted,
          brand,
          brandId: brandIdMap.get(brand) ?? null,
          colorIds,
          sizeIds,
          collar,
          fits: 0,
        });
      }
    }
  }
  const requestCap = client.requestLimit ?? REQUEST_LIMIT;
  async function search(entry, order, page = 1) {
    const { want, query, country } = entry;
    queryCount++;
    onProgress(`${country.toUpperCase()}: ${query}${page > 1 ? ` (p${page})` : ""}`);
    const market = getMarketplace(country);
    const localMax = profile.budget > profile.delivery
      ? Math.ceil((profile.budget - profile.delivery) / (market?.toGbp ?? 1))
      : undefined;
    try {
      const result = await searchItems(client, {
        query,
        country,
        page,
        categoryId: catalogCategoryId(want.kind, profile.department),
        brandIds: entry.brandId ? [entry.brandId] : undefined,
        sizeIds: entry.sizeIds?.length ? entry.sizeIds : undefined,
        colorIds: entry.colorIds?.length ? entry.colorIds : undefined,
        priceMax: localMax,
        condition: conditionFiltersFor(profile.minCondition),
        perPage: 96,
        sortBy: order,
      });
      for (const item of result.items) {
        const key = `${country}:${want.kind}:${item.id}`;
        if (seen.has(key)) continue;
        const listing = clean(item, want.kind, country);
        seen.add(key);
        items.push(listing);
        if (!excludeIds.has(listing.id) && eligible(listing, profile)) entry.fits++;
      }
      return result;
    } catch (error) {
      if (client.blocked || !items.length) throw error;
      warnings.push(`${query}: ${error.message}`);
      return null;
    }
  }
  for (const entry of searches) {
    const primary = entry.targeted ? { ...entry, query: entry.targeted } : entry;
    const firstPage = await search(primary, "relevance", 1);
    const maxPages = deep ? 3 : 2;
    if (firstPage && firstPage.items.length >= 90 && firstPage.totalCount > 96) {
      for (let p = 2; p <= maxPages; p++) {
        if ((client.calls ?? 0) >= Math.floor(requestCap * 0.45)) break;
        const nextPage = await search(primary, "relevance", p);
        if (!nextPage || nextPage.items.length < 90) break;
      }
    }
  }
  if (extraSearches) {
    const gaps = [...searches].sort((a, b) => a.fits / a.want.qty - b.fits / b.want.qty);
    const styledKinds = new Set();
    const focused = [];
    for (const entry of gaps) {
      const kind = entry.want.kind;
      const phrase = profile.styleByKind?.[kind]?.search;
      if (!phrase || styledKinds.has(kind) || kind === "items" || kind === "accessories") continue;
      styledKinds.add(kind);
      const query = entry.targeted
        ? entry.want.kind === "shoes" ? [entry.brand, phrase].filter(Boolean).join(" ") :
          entry.targeted.replace(/\bW(\d+) L(\d+)$/, "$1 $2")
        : entry.want.kind === "jackets" && profile.fitByKind.jackets.pitToPitCm
          ? [entry.brand, phrase.replace(/\bwax(?:ed)?\b/i, "").trim(), "pit to pit",
            String(Math.round(profile.fitByKind.jackets.pitToPitCm[1] / 2.54))].filter(Boolean).join(" ")
          : `${entry.query} ${phrase}`;
      focused.push({ entry: { ...entry, query }, order: entry.want.kind === "trousers" ? "price_low_to_high" : "relevance" });
    }
    const alternativeNames = {
      shirts: "button down shirt",
      jumpers: "knit sweater",
      gilets: "body warmer",
      jackets: "coat",
      trousers: "chinos",
      shoes: "loafers",
      belts: "leather belt",
      shorts: "chino shorts",
      bags: "leather bag",
      scarves: "silk scarf",
      watches: "dress watch",
      accessories: "",
      items: "",
    };
    const variants = gaps.slice(0, 2).flatMap((entry) => {
      const kind = entry.want.kind;
      const alt = alternativeNames[kind];
      if (!alt) return [];
      const style = profile.styleByKind?.[kind]?.search;
      const range = profile.fitByKind[kind].pitToPitCm;
      const terms = kind === "jackets" && range && style
        ? [style, "pit to pit", String(Math.round((range[0] + range[1]) / 2))]
        : entry.targeted ? [entry.targeted.slice(entry.brand.length).trim(), alt]
          : [alt, entry.collar];
      return [{ entry: { ...entry, query: [entry.brand, ...terms].filter(Boolean).join(" ") }, order: "relevance" }];
    });
    const sorting = [SORT_VALUE.price_low_to_high, SORT_VALUE.newest_first]
      .map((order, index) => ({ entry: gaps[index % gaps.length], order }));
    const additional = (deep ? [...focused.slice(0, 2), ...variants, ...sorting] : [...focused, ...sorting])
      .slice(0, deep ? 5 : 2);
    for (const { entry, order } of additional) {
      if ((client.calls ?? 0) >= (deep ? 18 : 14)) break;
      await search(entry, order);
    }
  }
  // Validate and enrich a bounded shortlist using catalogue-wide deal spreads and quality signals.
  const relaxed = { ...profile, strictFit: false };
  const ranked = rankItems(items.filter(item => !excludeIds.has(item.id)), relaxed, {
    comparables: items,
    source: "observed_catalogue",
    preview: true,
    personal,
  });
  const countsBySeller = new Map();
  for (const item of ranked) {
    if (!item.sellerId || item.fit.status !== "match") continue;
    if (!countsBySeller.has(item.sellerId)) countsBySeller.set(item.sellerId, new Map());
    const counts = countsBySeller.get(item.sellerId);
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  }
  const groups = profile.wants.map((want) => {
    const matching = ranked.filter((item) => item.kind === want.kind);
    const bundles = matching.filter((item) => {
      const counts = countsBySeller.get(item.sellerId);
      return item.fit.status === "match" && counts &&
        (counts.size > 1 || (want.qty > 1 && counts.get(item.kind) > 1));
    });
    const ordered = [];
    for (const [index, item] of matching.slice(0, DETAIL_CHECK_LIMIT).entries()) {
      ordered.push(item);
      if (bundles[index]) ordered.push(bundles[index]);
    }
    return { want, candidates: [...new Set(ordered)], next: 0, checked: 0, qualified: 0 };
  });
  const refreshed = new Map();
  const retainedSellers = [...new Set(seedBasket.map(({ sellerId }) => sellerId).filter(Boolean))];
  const wardrobeEligible = expandWardrobes && (retainedSellers.length ||
    profile.wants.reduce((sum, want) => sum + want.qty, 0) > 1);
  const catalogueLimit = wardrobeEligible ? DETAIL_CHECK_LIMIT - 4 : DETAIL_CHECK_LIMIT;
  async function recheck(item, requiredSeller) {
    try {
      const detail = await readListing(client, item.url, item.kind, {
        allowAllCountries: Boolean(item.country && item.country !== "uk"),
      });
      if (requiredSeller && detail.sellerId && detail.sellerId !== requiredSeller) return null;
      return {
        ...item, ...detail,
        size: detail.size || item.size,
        sellerId: detail.sellerId || item.sellerId,
        condition: detail.listedCondition ?? (conditionTier(item.condition) ? item.condition : detail.condition),
      };
    } catch (e) {
      if (client.blocked) throw e;
      warnings.push(`Could not recheck ${item.title}. It was left out.`);
      return null;
    }
  }
  function canCheckDetails(reserve = 0) {
    return (client.calls ?? 0) < requestCap - 10 - reserve;
  }
  async function checkCatalogue(limit, reserve = 0) {
    while (refreshed.size < limit && canCheckDetails(reserve)) {
      const [group] = groups
        .filter((g) => g.next < g.candidates.length && g.qualified < g.want.qty + 2)
        .sort((a, b) => Number(a.qualified >= a.want.qty) - Number(b.qualified >= b.want.qty) ||
          a.checked - b.checked);
      if (!group) break;
      const item = group.candidates[group.next++];
      if (refreshed.has(item.id)) continue;
      group.checked++;
      const listing = await recheck(item);
      refreshed.set(item.id, listing);
      if (listing && eligible(listing, profile) && (!personal || personal.allow(listing))) group.qualified++;
    }
  }
  await checkCatalogue(catalogueLimit, wardrobeEligible ? 3 : 0);
  const wardrobeListings = [];
  const wardrobeAttemptsByKind = new Map();
  let wardrobesChecked = 0, wardrobeItemsSeen = 0, wardrobeDetailAttempts = 0;
  if (wardrobeEligible) {
    const seeds = rankItems([...refreshed.values()].filter(Boolean), profile);
    const provisional = planBasket(seeds, profile);
    const missingKinds = new Set(provisional.missing.map((want) => want.kind));
    const basketSellers = [...new Set(provisional.items.map((item) => item.sellerId).filter(Boolean))];
    const sellers = [...new Set(seeds.map((item) => item.sellerId).filter(Boolean))];
    const wardrobePotential = (seller) => {
      const counts = countsBySeller.get(seller) ?? new Map();
      return profile.wants.reduce((score, want) =>
        score + Math.min(want.qty, counts.get(want.kind) ?? 0) * (missingKinds.has(want.kind) ? 2 : 1), 0);
    };
    const first = basketSellers[0] ?? sellers[0];
    const other = sellers.filter((seller) => seller !== first)
      .sort((a, b) => wardrobePotential(b) - wardrobePotential(a))[0];
    for (const seller of [...new Set([...retainedSellers, first, other].filter(Boolean))].slice(0, 2)) {
      if (!canCheckDetails(1) || wardrobeDetailAttempts >= 4) break;
      let inventory;
      try {
        wardrobesChecked++;
        inventory = (await getSellerItems(client, Number(seller), "uk", 24)).items;
        wardrobeItemsSeen += inventory.length;
      } catch (e) {
        if (client.blocked) throw e;
        warnings.push("A seller wardrobe could not be checked.");
        continue;
      }
      const candidates = inventory.flatMap((row) => {
        if (excludeIds.has(String(row.id)) || refreshed.has(String(row.id)) ||
            wardrobeListings.some((item) => item.id === String(row.id))) return [];
        try {
          parseListingUrl(row.url);
        } catch {
          return [];
        }
        for (const { kind } of profile.wants) {
          const listing = clean(row, kind);
          if (eligible(listing, relaxed, { preview: true })) return [listing];
        }
        return [];
      });
      const shortlist = rankItems(candidates, relaxed, { preview: true }).sort((a, b) =>
        Number(missingKinds.has(b.kind)) - Number(missingKinds.has(a.kind)));
      for (const item of shortlist.slice(0, 2)) {
        if (!canCheckDetails() || wardrobeDetailAttempts >= 4) break;
        wardrobeDetailAttempts++;
        wardrobeAttemptsByKind.set(item.kind, (wardrobeAttemptsByKind.get(item.kind) ?? 0) + 1);
        const listing = await recheck(item, seller);
        if (listing) wardrobeListings.push(listing);
      }
    }
  }
  await checkCatalogue(DETAIL_CHECK_LIMIT - wardrobeDetailAttempts);
  const enriched = [...refreshed.values()].filter(Boolean).concat(wardrobeListings);
  const qualified = enriched.filter((item) => eligible(item, profile));
  const toVerify = preview ? qualified.concat(enriched.filter((item) =>
    !eligible(item, profile) && eligible(item, profile, { preview: true }))
    .sort((a, b) => Number(assessFit(b, profile).status === "near") -
      Number(assessFit(a, profile).status === "near")).slice(0, 6)) : qualified;
  const sellers = new Map();
  for (const item of toVerify) {
    if (!item.sellerId) continue;
    const itemCountry = item.country ?? "uk";
    const sellerKeyId = `${itemCountry}:${item.sellerId}`;
    if (!sellers.has(sellerKeyId)) {
      if (sellers.size >= SELLER_CHECK_LIMIT || client.calls >= requestCap) break;
      try {
        const s = await getSeller(client, Number(item.sellerId), itemCountry);
        sellers.set(sellerKeyId, {
          name: s.username,
          country: s.countryCode,
          stars: s.feedbackReputation
            ? Math.round(s.feedbackReputation * 50) / 10
            : null,
          reviews: s.feedbackCount,
        });
      } catch (e) {
        if (client.blocked) throw e;
        sellers.set(sellerKeyId, null);
      }
    }
  }
  const minStars = profile.minSellerStars ?? 4.0;
  const minReviews = profile.minSellerReviews ?? 0;
  let droppedLowRating = 0;
  const checked = toVerify
    .filter((i) => {
      const itemCountry = i.country ?? "uk";
      const s = sellers.get(`${itemCountry}:${i.sellerId}`);
      const allowed = getMarketplace(itemCountry)?.sellerCountries ?? new Set(["UK", "GB"]);
      if (!s || !allowed.has(s.country)) return false;
      if (minStars > 0 && Number.isFinite(s.stars) && Number(s.reviews) >= 5 && s.stars < minStars) {
        droppedLowRating++;
        return false;
      }
      if (minReviews > 0 && Number.isFinite(s.reviews) && s.reviews < minReviews) {
        droppedLowRating++;
        return false;
      }
      return true;
    })
    .map((i) => {
      const s = sellers.get(`${i.country ?? "uk"}:${i.sellerId}`);
      return {
        ...i,
        sellerName: s.name,
        sellerStars: s.stars,
        sellerReviews: s.reviews,
      };
    });
  if (droppedLowRating > 0)
    warnings.push(`${droppedLowRating} listing${droppedLowRating === 1 ? "" : "s"} filtered out by seller reputation gate.`);
  if (checked.length + droppedLowRating < toVerify.length)
    warnings.push("Listings with unverified seller location were left out.");

  let finalItems = checked;
  let visionMeta = null;
  const runVision = vision ?? (profile.vision === true || process.env.SCOUT_VISION === "1");
  if (runVision && checked.length > 0) {
    const triaged = await triageFinalists(checked, profile, {
      limit: deep ? 10 : 6,
      analyze: visionAnalyze,
    });
    finalItems = triaged.items;
    visionMeta = { ...triaged.stats, rejectedItems: triaged.rejected };
    for (const rej of triaged.rejected) {
      warnings.push(`Vision rejected ${rej.title}: ${rej.reason}`);
    }
  }

  const wardrobeIds = new Set(wardrobeListings.map((item) => item.id));
  const comparisonRows = new Map(items.map((item) => [item.id, item]));
  for (const [id, item] of refreshed) {
    if (item) comparisonRows.set(id, item);
    else comparisonRows.delete(id);
  }
  for (const item of wardrobeListings) comparisonRows.set(item.id, item);
  const comparables = [...comparisonRows.values()];
  if (onSnapshot) await onSnapshot({
    capturedAt: new Date().toISOString(),
    catalogue: finalItems.filter((item) => !wardrobeIds.has(item.id)),
    wardrobe: finalItems.filter((item) => wardrobeIds.has(item.id)),
    comparables,
  });
  return {
    items: finalItems,
    comparables,
    meta: {
      mode: "live",
      source: "Vinted UK via googlarz/vinted-mcp-cli",
      searched: items.length,
      queryCount,
      detailChecked: enriched.length,
      wardrobesChecked,
      wardrobeItemsSeen,
      wardrobeDetailAttempts,
      wardrobeMatches: finalItems.filter((item) => wardrobeIds.has(item.id)).length,
      ...(visionMeta ? { vision: visionMeta } : {}),
      coverage: groups.map((group) => ({
        kind: group.want.kind,
        detailAttempts: group.checked + (wardrobeAttemptsByKind.get(group.want.kind) ?? 0),
        eligibleAfterDetail: qualified.filter((item) => item.kind === group.want.kind).length,
        eligibleAfterSellerCheck: finalItems.filter((item) => item.kind === group.want.kind && eligible(item, profile)).length,
      })),
      warnings,
      limits: visionMeta?.reviewed
        ? "Bounded search with automated photo triage on finalists. Authenticity still requires seller/brand verification."
        : "Bounded search, not the entire marketplace. Label photos and authenticity have not been verified.",
    },
  };
}

export async function importListings(
  profile,
  links,
  { client = new PublicVintedTransport() } = {},
) {
  if (!Array.isArray(links) || links.length < 1 || links.length > 8)
    throw new InputError("Paste between one and eight listing links.");
  const { kindMatches } = await import("./engine.js");
  const items = [];
  for (const link of [...new Set(links)]) {
    const allowAllCountries = Boolean(profile.countries?.some((c) => c !== "uk"));
    const item = await readListing(client, link, "shirts", { allowAllCountries });
    const itemCountry = item.country ?? "uk";
    item.kind =
      profile.wants.find((w) => kindMatches(item, w.kind))?.kind || "other";
    if (item.sellerId) {
      const s = await getSeller(client, Number(item.sellerId), itemCountry);
      const allowed = getMarketplace(itemCountry)?.sellerCountries ?? new Set(["UK", "GB"]);
      if (!allowed.has(s.countryCode)) continue;
      item.sellerName = s.username;
      item.sellerStars = s.feedbackReputation * 5;
      item.sellerReviews = s.feedbackCount;
    }
    // A matching size must be present in the title or description if markup does not expose it.
    items.push(item);
  }
  return {
    items,
    meta: {
      mode: "import",
      searched: links.length,
      warnings: [],
      limits:
        "Imported listings only. Label photos and authenticity have not been verified.",
    },
  };
}

export async function discoverReplacements(profile, {
  kind, sellerIds, exclude, maxPrice, matches, bundleOnly = false, client = new PublicVintedTransport(),
}) {
  const checked = new Set(exclude);
  const items = [], warnings = [];
  const meta = { wardrobesChecked: 0, wardrobeItemsSeen: 0, catalogueQueries: 0,
    catalogueItemsSeen: 0, detailChecks: 0, wardrobeMatches: 0, catalogueMatches: 0, warnings };
  async function verify(rows, seller, limit) {
    let attempts = 0;
    const candidates = rows.flatMap((row) => {
      try {
        const item = clean(row, kind);
        if (checked.has(item.id) || item.price > maxPrice ||
            !eligible(item, profile, { preview: true })) return [];
        return [item];
      } catch {
        return [];
      }
    });
    const priority = (item) => Number(matches(item)) * 2 +
      Number(eligible(item, profile));
    candidates.sort((a, b) => priority(b) - priority(a) || a.price - b.price);
    for (const item of candidates) {
      if (attempts >= limit || (client.calls ?? 0) >= REQUEST_LIMIT - 3) break;
      if (checked.has(item.id)) continue;
      checked.add(item.id);
      attempts++;
      meta.detailChecks++;
      try {
        const detail = await readListing(client, item.url, kind);
        if (!detail.sellerId || (seller && detail.sellerId !== seller)) continue;
        const listing = { ...item, ...detail, size: detail.size || item.size,
          condition: conditionTier(item.condition) ? item.condition : detail.condition };
        if (!eligible(listing, profile) || !matches(listing) || listing.price > maxPrice) continue;
        if (!seller) {
          const owner = await getSeller(client, Number(detail.sellerId), "uk");
          if (owner.countryCode !== "UK") continue;
          listing.sellerName = owner.username;
        }
        items.push(listing);
        meta[seller ? "wardrobeMatches" : "catalogueMatches"]++;
      } catch (error) {
        if (client.blocked) throw error;
        warnings.push(`Could not verify ${item.title}.`);
      }
    }
  }

  for (const seller of [...new Set(sellerIds)].filter((id) => /^\d+$/.test(id)).slice(0, 6)) {
    if ((client.calls ?? 0) >= 15) break;
    try {
      const { items: rows } = await getSellerItems(client, Number(seller), "uk", 24);
      meta.wardrobesChecked++;
      meta.wardrobeItemsSeen += rows.length;
      await verify(rows, seller, 2);
    } catch (error) {
      if (client.blocked) throw error;
      warnings.push("A basket seller’s wardrobe could not be checked.");
    }
  }

  if (bundleOnly) return { items, meta };
  const collar = profile.fitByKind[kind].collarCm;
  const phrase = profile.styleByKind?.[kind]?.search;
  const garment = kind === "trousers" || kind === "shoes" ? kind : kind.slice(0, -1);
  const brands = profile.brands.length ? profile.brands : [""];
  const terms = phrase ? [phrase, ""] : [""];
  const catalogue = [];
  for (const term of terms) for (const brand of brands) {
    if (meta.catalogueQueries >= 6 || (client.calls ?? 0) >= 20) break;
    const query = [brand, garment, collar === null ? "" : collarSearchInches(collar), term].filter(Boolean).join(" ");
    try {
      const result = await searchItems(client, { query, country: "uk", priceMax: maxPrice,
        categoryId: catalogCategoryId(kind, profile.department),
        condition: conditionFiltersFor(profile.minCondition),
        perPage: 48, sortBy: term ? "relevance" : SORT_VALUE.price_low_to_high });
      meta.catalogueQueries++;
      meta.catalogueItemsSeen += result.items.length;
      catalogue.push(...result.items);
    } catch (error) {
      if (client.blocked) throw error;
      warnings.push(`Could not search ${query}.`);
    }
  }
  await verify(catalogue, null, 10);
  return { items, meta };
}
