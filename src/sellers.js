import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getSeller, getSellerItems, searchItems } from "../vendor/vinted-client/endpoints.js";
import {
  assessFit,
  calculateCosts,
  conditionTier,
  eligible,
  InputError,
  kindMatches,
  KINDS,
  planBasket,
  rankItems,
  round,
  validateProfile,
} from "./engine.js";
import { PublicVintedTransport, parseListingUrl, readListing } from "./provider.js";
import {
  catalogCategoryId,
  conditionFiltersFor,
  convertToGbp,
  countryFromOrigin,
  getMarketplace,
  resolveBrandId,
  resolveSizeIds,
} from "./vinted-filters.js";
import { triageFinalists } from "./vision.js";

export const defaultSellersPath = () =>
  resolve(process.env.SCOUT_SELLERS_FILE || join(homedir(), ".secondhand-scout", "sellers.json"));

const emptyStore = () => ({ version: 1, sellers: {} });

export function parseMemberUrl(value, defaultCountry = "uk") {
  const raw = String(value ?? "").trim();
  if (/^\d{3,15}$/.test(raw)) {
    const market = getMarketplace(defaultCountry);
    if (!market) throw new InputError(`Unsupported Vinted country: ${defaultCountry}.`);
    return { id: raw, country: defaultCountry, url: `${market.origin}/member/${raw}` };
  }
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new InputError("Paste a full Vinted member profile URL or numeric seller ID.");
  }
  const country = countryFromOrigin(u.origin);
  const m = u.pathname.match(/^\/member\/(\d+)(?:-[^/]*)?\/?$/);
  if (u.protocol !== "https:" || !country || !getMarketplace(country) || !m || u.port || u.username || u.password) {
    throw new InputError("Use a supported https://www.vinted.*/member/<id> profile link.");
  }
  return { id: m[1], country, url: `${u.origin}${u.pathname.replace(/\/$/, "")}` };
}

function formatBundleDiscount(rawDiscount) {
  if (!rawDiscount || typeof rawDiscount !== "object") return null;
  if (rawDiscount.enabled === false) return null;
  const tiers = rawDiscount.discounts ?? rawDiscount.tiers ?? rawDiscount;
  if (Array.isArray(tiers)) {
    const clean = tiers
      .map((t) => ({ minItems: Number(t.minimal_item_count ?? t.minItems), percent: Number(t.fraction ? t.fraction * 100 : t.percent) }))
      .filter((t) => Number.isFinite(t.minItems) && Number.isFinite(t.percent) && t.percent > 0);
    return clean.length ? clean : null;
  }
  return null;
}

export function applyBundleDiscount(itemTotal, itemCount, bundleDiscount) {
  if (!Array.isArray(bundleDiscount) || !bundleDiscount.length || itemCount < 2) {
    return { percent: 0, savings: 0, discountedItemTotal: round(itemTotal) };
  }
  const eligibleTiers = bundleDiscount.filter((t) => itemCount >= t.minItems);
  if (!eligibleTiers.length) return { percent: 0, savings: 0, discountedItemTotal: round(itemTotal) };
  const best = eligibleTiers.sort((a, b) => b.percent - a.percent)[0];
  const savings = round(itemTotal * (best.percent / 100));
  return { percent: best.percent, savings, discountedItemTotal: round(itemTotal - savings) };
}

async function readStore(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    if (parsed?.version !== 1 || !parsed.sellers || typeof parsed.sellers !== "object") {
      throw new Error("Invalid Scout sellers file.");
    }
    return parsed;
  } catch (err) {
    if (err.code === "ENOENT") return emptyStore();
    throw err;
  }
}

async function writeStore(file, state) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(state, null, 2));
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await unlink(temp).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}

async function withLock(file, fn) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const lockPath = `${file}.lock`;
  let lock;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch (err) {
    if (err.code === "EEXIST") throw new Error("Another Scout sellers command is using this file.");
    throw err;
  }
  try {
    return await fn();
  } finally {
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
}

export async function inspectSellerProfile(sellerRef, { client = new PublicVintedTransport(), country = "uk" } = {}) {
  const parsed = parseMemberUrl(sellerRef, country);
  const s = await getSeller(client, Number(parsed.id), parsed.country);
  const raw = s.raw ?? {};
  return {
    id: String(s.id || parsed.id),
    username: s.username || "",
    country: parsed.country,
    sellerCountryCode: s.countryCode || "",
    stars: s.feedbackReputation ? Math.round(s.feedbackReputation * 50) / 10 : null,
    reviews: Number(s.feedbackCount ?? 0),
    itemCount: Number(s.itemCount ?? 0),
    canBundle: raw.can_bundle !== false,
    isPro: Boolean(raw.business || raw.business_account_id),
    bundleDiscount: formatBundleDiscount(raw.bundle_discount),
    profileUrl: raw.share_profile_url || s.profileUrl || parsed.url,
    observedAt: new Date().toISOString(),
  };
}

function normalizeWardrobeItem(row, kind, country, seller) {
  const parsed = parseListingUrl(row.url, { allowAllCountries: country !== "uk" });
  const rawPrice = Number(row.price);
  const rawCurrency = String(row.currency || getMarketplace(country)?.currency || "GBP").toUpperCase();
  const price = rawCurrency === "GBP" ? rawPrice : convertToGbp(rawPrice, rawCurrency);
  return {
    id: String(row.id),
    title: String(row.title || "").slice(0, 180),
    brand: String(row.brand || ""),
    kind,
    price,
    currency: "GBP",
    ...(rawCurrency !== "GBP" ? { originalPrice: rawPrice, originalCurrency: rawCurrency } : {}),
    ...(country !== "uk" ? { country } : {}),
    size: String(row.size || ""),
    description: "",
    url: parsed.url,
    photoUrl: row.photoUrl || null,
    favouriteCount: typeof row.favouriteCount === "number" ? row.favouriteCount : null,
    sellerId: seller.id,
    sellerName: seller.username,
    sellerStars: seller.stars,
    sellerReviews: seller.reviews,
    condition: String(row.condition || "Not specified"),
    available: true,
    observedAt: new Date().toISOString(),
  };
}

function inferKind(row, wantedKinds) {
  for (const kind of wantedKinds) {
    if (kind === "items" || kind === "accessories") continue;
    if (kindMatches(row, kind)) return kind;
  }
  for (const kind of Object.keys(KINDS)) {
    if (kind === "items" || kind === "accessories") continue;
    if (kindMatches(row, kind)) return wantedKinds.includes(kind) ? kind : null;
  }
  if (wantedKinds.includes("items")) return "items";
  if (wantedKinds.includes("accessories")) return "accessories";
  return null;
}

export async function mineSellerWardrobe(
  sellerRef,
  rawProfile,
  {
    client = new PublicVintedTransport({ requestLimit: 48 }),
    country = "uk",
    maxPages = 3,
    maxDetailChecks = 8,
    vision,
    visionAnalyze,
  } = {},
) {
  const profile = validateProfile(rawProfile);
  const seller = await inspectSellerProfile(sellerRef, { client, country });
  const wantedKinds = profile.wants.map((w) => w.kind);
  const relaxed = { ...profile, strictFit: false };
  const rawRows = [];
  const seenIds = new Set();

  for (let page = 1; page <= maxPages; page++) {
    const res = await getSellerItems(client, Number(seller.id), seller.country, 96, page);
    for (const row of res.items) {
      const id = String(row.id);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      rawRows.push(row);
    }
    if (res.items.length < 90 || rawRows.length >= (res.totalCount || 0)) break;
  }

  const brandCounts = new Map();
  const candidates = [];
  for (const row of rawRows) {
    if (row.brand) brandCounts.set(row.brand, (brandCounts.get(row.brand) ?? 0) + 1);
    const kind = inferKind(row, wantedKinds);
    if (!kind) continue;
    try {
      const item = normalizeWardrobeItem(row, kind, seller.country, seller);
      if (eligible(item, relaxed, { preview: true })) candidates.push(item);
    } catch {
      // Skip malformed rows.
    }
  }

  const rankedStubs = rankItems(candidates, relaxed, { preview: true });
  const checked = [];
  for (const stub of rankedStubs.slice(0, maxDetailChecks)) {
    try {
      const detail = await readListing(client, stub.url, stub.kind, {
        allowAllCountries: seller.country !== "uk",
      });
      const merged = {
        ...stub,
        ...detail,
        size: detail.size || stub.size,
        sellerId: seller.id,
        sellerName: seller.username,
        sellerStars: seller.stars,
        sellerReviews: seller.reviews,
        condition: detail.listedCondition ?? (conditionTier(stub.condition) ? stub.condition : detail.condition),
      };
      if (eligible(merged, profile)) checked.push(merged);
    } catch (err) {
      if (client.blocked) throw err;
    }
  }

  let finalItems = checked;
  let visionMeta = null;
  const runVision = vision ?? (profile.vision === true || process.env.SCOUT_VISION === "1");
  if (runVision && checked.length > 0) {
    const triaged = await triageFinalists(checked, profile, {
      limit: Math.min(6, checked.length),
      analyze: visionAnalyze,
    });
    finalItems = triaged.items;
    visionMeta = { ...triaged.stats, rejectedItems: triaged.rejected };
  }

  const ranked = rankItems(finalItems, profile, { comparables: candidates, source: "seller_wardrobe" });
  const basket = planBasket(ranked, profile);
  const discount = applyBundleDiscount(basket.cost.itemTotal, basket.items.length, seller.bundleDiscount);
  const singleParcelTotal = round(discount.discountedItemTotal + basket.cost.fees + (basket.items.length ? profile.delivery : 0));
  const separateParcelsPostage = round(basket.items.length * profile.delivery);
  const postageSaved = basket.items.length > 1 ? round((basket.items.length - 1) * profile.delivery) : 0;

  return {
    seller: {
      ...seller,
      topBrands: [...brandCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([brand, count]) => ({ brand, count })),
    },
    scannedItems: rawRows.length,
    matchedStubs: candidates.length,
    verifiedMatches: ranked.length,
    items: ranked.slice(0, 24).map(({ adjustment, ...i }) => i),
    bundle: {
      items: basket.items.map(({ adjustment, ...i }) => i),
      missing: basket.missing,
      itemTotal: basket.cost.itemTotal,
      bundleDiscountPercent: discount.percent,
      bundleDiscountSavings: discount.savings,
      fees: basket.cost.fees,
      singleParcelPostage: basket.items.length ? profile.delivery : 0,
      separateParcelsPostage,
      postageSaved,
      totalSaved: round(postageSaved + discount.savings),
      estimatedTotal: singleParcelTotal,
    },
    ...(visionMeta ? { vision: visionMeta } : {}),
  };
}

export async function discoverSolidSellers(
  rawProfile,
  {
    client = new PublicVintedTransport({ requestLimit: 48 }),
    maxSellers = 12,
    minReviews = 30,
    minStars = 4.8,
    minMatchingStubs = 2,
    resolveFilters,
  } = {},
) {
  const profile = validateProfile(rawProfile);
  const countries = profile.countries?.length ? profile.countries : ["uk"];
  const useNative = resolveFilters ?? (client instanceof PublicVintedTransport);
  const brands = profile.brands.length ? profile.brands : [""];
  const relaxed = { ...profile, strictFit: false };
  const bySeller = new Map();
  let scanned = 0;

  for (const country of countries) {
    const market = getMarketplace(country);
    const localMax = profile.budget > profile.delivery
      ? Math.ceil((profile.budget - profile.delivery) / (market?.toGbp ?? 1))
      : undefined;
    for (const want of profile.wants) {
      const sizeIds = useNative
        ? await resolveSizeIds(client, want.kind, profile.fitByKind[want.kind], profile.department, country)
        : [];
      const isGeneric = want.kind === "items" || want.kind === "accessories";
      const kindWord = want.kind === "trousers" || want.kind === "shoes" || want.kind === "shorts"
        ? want.kind
        : isGeneric ? "" : want.kind.replace(/s$/, "");
      const style = profile.styleByKind?.[want.kind]?.search || "";
      for (const brand of brands) {
        const brandId = useNative && brand ? await resolveBrandId(client, brand, country) : null;
        const query = isGeneric
          ? [brand, style || profile.brief.slice(0, 48).trim()].filter(Boolean).join(" ")
          : [brand, kindWord, style].filter(Boolean).join(" ");
        const res = await searchItems(client, {
          query,
          country,
          categoryId: catalogCategoryId(want.kind, profile.department),
          brandIds: brandId ? [brandId] : undefined,
          sizeIds: sizeIds.length ? sizeIds : undefined,
          priceMax: localMax,
          condition: conditionFiltersFor(profile.minCondition),
          perPage: 96,
          sortBy: "relevance",
        });
        for (const row of res.items) {
          scanned++;
          if (!row.seller?.id) continue;
          const sid = String(row.seller.id);
          const key = `${country}:${sid}`;
          try {
            const stub = normalizeWardrobeItem(row, want.kind, country, { id: sid, username: "", stars: null, reviews: null });
            if (!eligible(stub, relaxed, { preview: true })) continue;
            if (!bySeller.has(key)) bySeller.set(key, { id: sid, country, items: [] });
            const bucket = bySeller.get(key);
            if (!bucket.items.some((x) => x.id === stub.id)) bucket.items.push(stub);
          } catch {
            // Skip invalid URLs.
          }
        }
      }
    }
  }

  // Prefer sellers who already have multiple matching items in the search results.
  const rankedCandidates = [...bySeller.values()].sort(
    (a, b) =>
      b.items.length - a.items.length ||
      Math.min(...a.items.map((i) => i.price)) - Math.min(...b.items.map((i) => i.price)),
  );
  const pool = rankedCandidates.filter((c) => c.items.length >= minMatchingStubs);
  const toCheck = (pool.length >= 4 ? pool : rankedCandidates).slice(0, maxSellers);

  const solid = [];
  for (const cand of toCheck) {
    try {
      const info = await inspectSellerProfile(cand.id, { client, country: cand.country });
      const allowed = getMarketplace(cand.country)?.sellerCountries ?? new Set(["UK", "GB"]);
      if (info.sellerCountryCode && !allowed.has(info.sellerCountryCode)) continue;
      if (!info.canBundle) continue;
      if (info.stars !== null && info.stars < minStars) continue;
      if (info.reviews < minReviews) continue;
      const prices = cand.items.map((i) => i.price);
      const avgPrice = round(prices.reduce((a, b) => a + b, 0) / prices.length);
      const estimatedBundlePostageSaved =
        cand.items.length > 1 ? round((Math.min(cand.items.length, 4) - 1) * profile.delivery) : 0;
      const uniqueBrands = [...new Set(cand.items.map((i) => i.brand).filter(Boolean))];
      const uniqueKinds = [...new Set(cand.items.map((i) => i.kind))];
      solid.push({
        ...info,
        matchingItems: cand.items.length,
        matchingKinds: uniqueKinds,
        matchingBrands: uniqueBrands.slice(0, 5),
        avgMatchPrice: avgPrice,
        estimatedBundlePostageSaved,
        sampleItems: cand.items.slice(0, 4).map((i) => ({
          id: i.id,
          title: i.title,
          brand: i.brand,
          kind: i.kind,
          price: i.price,
          size: i.size,
          condition: i.condition,
          photoUrl: i.photoUrl,
          url: i.url,
        })),
      });
    } catch (err) {
      if (client.blocked) throw err;
    }
  }

  solid.sort(
    (a, b) =>
      b.matchingItems - a.matchingItems ||
      Number(Boolean(b.bundleDiscount)) - Number(Boolean(a.bundleDiscount)) ||
      Number(b.isPro) - Number(a.isPro) ||
      b.itemCount - a.itemCount ||
      b.reviews - a.reviews,
  );

  return {
    scannedListings: scanned,
    uniqueSellersSeen: bySeller.size,
    profilesChecked: toCheck.length,
    sellers: solid,
  };
}

export async function saveSeller(
  sellerRef,
  { note = "", country = "uk", client = new PublicVintedTransport(), file = defaultSellersPath() } = {},
) {
  const info = await inspectSellerProfile(sellerRef, { client, country });
  return withLock(file, async () => {
    const store = await readStore(file);
    const key = `${info.country}:${info.id}`;
    const existing = store.sellers[key];
    store.sellers[key] = {
      ...existing,
      ...info,
      key,
      note: note || existing?.note || "",
      savedAt: existing?.savedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await writeStore(file, store);
    return { saved: true, created: !existing, seller: store.sellers[key] };
  });
}

export async function listSavedSellers({ file = defaultSellersPath() } = {}) {
  const store = await readStore(file);
  return Object.values(store.sellers).sort((a, b) => (b.reviews ?? 0) - (a.reviews ?? 0));
}

export async function removeSavedSeller(sellerIdOrKey, { file = defaultSellersPath() } = {}) {
  const raw = String(sellerIdOrKey ?? "").trim().toLowerCase();
  return withLock(file, async () => {
    const store = await readStore(file);
    const matchKey = Object.keys(store.sellers).find(
      (k) => k === raw || k.endsWith(`:${raw}`) || store.sellers[k].username?.toLowerCase() === raw,
    );
    if (!matchKey) return { removed: false, id: raw };
    delete store.sellers[matchKey];
    await writeStore(file, store);
    return { removed: true, id: matchKey };
  });
}
