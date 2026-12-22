import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getSeller, searchItems } from "../vendor/vinted-client/endpoints.js";
import { SORT_VALUE } from "../vendor/vinted-client/types.js";
import {
  assessFit,
  calculateCosts,
  conditionScore,
  eligible,
  InputError,
  round,
  validateProfile,
} from "./engine.js";
import { PublicVintedTransport, parseListingUrl, readListing } from "./provider.js";
import {
  catalogCategoryId,
  conditionFiltersFor,
  convertToGbp,
  getMarketplace,
  resolveBrandId,
  resolveColorIds,
  resolveSizeIds,
} from "./vinted-filters.js";
import { triageListingPhotos } from "./vision.js";

export const defaultWatchlistPath = () =>
  resolve(process.env.SCOUT_WATCHLIST_FILE || join(homedir(), ".secondhand-scout", "watchlist.json"));

const emptyStore = () => ({ version: 1, watches: {} });

function validName(name) {
  const clean = String(name ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(clean)) {
    throw new InputError("Watch name must be 1-48 lowercase letters, digits, hyphens or underscores.");
  }
  return clean;
}

async function readStore(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    if (parsed?.version !== 1 || !parsed.watches || typeof parsed.watches !== "object") {
      throw new Error("Invalid Scout watchlist file.");
    }
    return parsed;
  } catch (error) {
    if (error.code === "ENOENT") return emptyStore();
    throw error;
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
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("Another Scout watch command is using this watchlist file.");
    throw error;
  }
  try {
    return await fn();
  } finally {
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : round((sorted[mid - 1] + sorted[mid]) / 2);
}

function normalizeStub(row, kind, country) {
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
    sellerId: row.seller?.id ? String(row.seller.id) : null,
    sellerName: row.seller?.username || "",
    condition: String(row.condition || "Not specified"),
    available: true,
    observedAt: new Date().toISOString(),
  };
}

export async function addWatch(name, rawProfile, { maxAlertPrice = null, file = defaultWatchlistPath() } = {}) {
  const key = validName(name);
  const profile = validateProfile(rawProfile);
  if (maxAlertPrice !== null && (!Number.isFinite(Number(maxAlertPrice)) || Number(maxAlertPrice) <= 0)) {
    throw new InputError("maxAlertPrice must be a positive GBP amount.");
  }
  return withLock(file, async () => {
    const store = await readStore(file);
    const existing = store.watches[key];
    const now = new Date().toISOString();
    store.watches[key] = {
      name: key,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastPolledAt: existing?.lastPolledAt ?? null,
      profile: rawProfile,
      validatedProfile: profile,
      maxAlertPrice: maxAlertPrice !== null ? Number(maxAlertPrice) : existing?.maxAlertPrice ?? null,
      marketMedian: existing?.marketMedian ?? null,
      soldMedian: existing?.soldMedian ?? null,
      soldHistory: existing?.soldHistory ?? [],
      recentDrops: existing?.recentDrops ?? [],
      savedIds: existing?.savedIds ?? [],
      dismissedIds: existing?.dismissedIds ?? [],
      seen: existing?.seen ?? {},
    };
    await writeStore(file, store);
    return {
      name: key,
      created: !existing,
      profile,
      maxAlertPrice: store.watches[key].maxAlertPrice,
      seenCount: Object.keys(store.watches[key].seen).length,
    };
  });
}

export async function removeWatch(name, { file = defaultWatchlistPath() } = {}) {
  const key = validName(name);
  return withLock(file, async () => {
    const store = await readStore(file);
    const existed = Object.hasOwn(store.watches, key);
    delete store.watches[key];
    await writeStore(file, store);
    return { name: key, removed: existed };
  });
}

export async function listWatches({ file = defaultWatchlistPath() } = {}) {
  const store = await readStore(file);
  return Object.values(store.watches).map((w) => ({
    name: w.name,
    createdAt: w.createdAt,
    lastPolledAt: w.lastPolledAt,
    maxAlertPrice: w.maxAlertPrice,
    marketMedian: w.marketMedian,
    soldMedian: w.soldMedian ?? null,
    soldCount: (w.soldHistory ?? []).length,
    seenCount: Object.keys(w.seen ?? {}).length,
    recentCount: (w.recentDrops ?? []).length,
    profile: w.profile,
  }));
}

export async function getGrailFeed({ file = defaultWatchlistPath() } = {}) {
  const store = await readStore(file);
  const items = [];
  for (const w of Object.values(store.watches)) {
    const dismissed = new Set(w.dismissedIds ?? []);
    const saved = new Set(w.savedIds ?? []);
    for (const drop of w.recentDrops ?? []) {
      if (dismissed.has(String(drop.id))) continue;
      items.push({
        ...drop,
        watch: w.name,
        saved: saved.has(String(drop.id)),
        askMedian: w.marketMedian ?? null,
        soldMedian: w.soldMedian ?? null,
        soldCount: (w.soldHistory ?? []).length,
      });
    }
  }
  items.sort(
    (a, b) =>
      Number(Boolean(b.isHot)) - Number(Boolean(a.isHot)) ||
      String(b.observedAt || "").localeCompare(String(a.observedAt || "")) ||
      Number(a.price) - Number(b.price),
  );
  return items;
}

export async function recordFeedAction(name, itemId, action, { file = defaultWatchlistPath() } = {}) {
  const key = validName(name);
  const id = String(itemId ?? "").trim();
  if (!id) throw new InputError("Provide a listing ID.");
  if (!["save", "unsave", "dismiss"].includes(action)) {
    throw new InputError("Action must be save, unsave or dismiss.");
  }
  return withLock(file, async () => {
    const store = await readStore(file);
    const watch = store.watches[key];
    if (!watch) throw new InputError(`Watch "${key}" does not exist.`);
    const saved = new Set(watch.savedIds ?? []);
    const dismissed = new Set(watch.dismissedIds ?? []);
    if (action === "save") {
      saved.add(id);
      dismissed.delete(id);
    } else if (action === "unsave") {
      saved.delete(id);
    } else if (action === "dismiss") {
      dismissed.add(id);
      saved.delete(id);
    }
    watch.savedIds = [...saved].slice(-200);
    watch.dismissedIds = [...dismissed].slice(-500);
    await writeStore(file, store);
    return { watch: key, id, action, savedCount: watch.savedIds.length, dismissedCount: watch.dismissedIds.length };
  });
}

async function sendAlerts(watchName, alerts, { fetcher = fetch } = {}) {
  if (!alerts.length) return [];
  const delivered = [];
  const webhookUrl = process.env.SCOUT_WEBHOOK_URL;
  const tgToken = process.env.SCOUT_TELEGRAM_BOT_TOKEN;
  const tgChat = process.env.SCOUT_TELEGRAM_CHAT_ID;
  const lines = alerts.map(
    (a) =>
      `[${a.alertType.toUpperCase()}] ${a.brand} ${a.title} - £${a.price.toFixed(2)} (est £${a.estimatedDelivered.toFixed(2)} del) | ${a.size || "size?"} | ${a.condition} | ${a.sellerName || "?"} (${a.sellerStars ?? "?"}★/${a.sellerReviews ?? "?"}) | ${a.url}`,
  );
  if (webhookUrl) {
    try {
      const res = await fetcher(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          watch: watchName,
          count: alerts.length,
          text: `Vinted Scout [${watchName}]: ${alerts.length} drop(s)\n${lines.join("\n")}`,
          alerts,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) delivered.push("webhook");
    } catch {
      // Never fail poll on notification network error.
    }
  }
  if (tgToken && tgChat) {
    let sentAny = false;
    for (const a of alerts.slice(0, 5)) {
      const tag = a.alertType === "price_drop"
        ? `PRICE DROP (-£${a.priceDropAmount})`
        : a.isHot ? "HOT DROP" : "NEW DROP";
      const visionLine = a.vision?.status === "passed" && a.vision.styleSummary
        ? `\nVision: ${a.vision.styleSummary}${a.vision.visibleLabelSize ? ` (tag: ${a.vision.visibleLabelSize})` : ""}`
        : "";
      const medianLine = a.belowMedian > 0 ? ` (£${a.belowMedian.toFixed(2)} below median)` : "";
      const caption =
        `[${tag}] ${a.brand} ${a.title}\n` +
        `£${a.price.toFixed(2)} (est £${a.estimatedDelivered.toFixed(2)} del)${medianLine}\n` +
        `Size: ${a.size || "?"} | ${a.condition}\n` +
        `Seller: ${a.sellerName || "?"} (${a.sellerStars ?? "?"}★ / ${a.sellerReviews ?? "?"})` +
        `${visionLine}\n${a.url}`;
      const photo = a.photoUrls?.[0] || a.photoUrl;
      try {
        const res = photo
          ? await fetcher(`https://api.telegram.org/bot${tgToken}/sendPhoto`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: tgChat, photo, caption: caption.slice(0, 1000) }),
              signal: AbortSignal.timeout(10000),
            })
          : await fetcher(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: tgChat, text: caption, disable_web_page_preview: false }),
              signal: AbortSignal.timeout(10000),
            });
        if (res.ok) sentAny = true;
      } catch {
        // Ignore individual Telegram delivery errors.
      }
    }
    if (sentAny) delivered.push("telegram");
  }
  return delivered;
}

export async function pollWatch(
  name,
  {
    file = defaultWatchlistPath(),
    client = new PublicVintedTransport(),
    notify = true,
    maxDetailChecks = 6,
    fetcher = fetch,
    resolveFilters,
    vision,
    visionAnalyze,
  } = {},
) {
  const key = validName(name);
  return withLock(file, async () => {
    const store = await readStore(file);
    const watch = store.watches[key];
    if (!watch) throw new InputError(`Watch "${key}" does not exist.`);
    const profile = validateProfile(watch.profile);
    const countries = profile.countries?.length ? profile.countries : ["uk"];
    const useNative = resolveFilters ?? (client instanceof PublicVintedTransport);
    const brands = profile.brands.length ? profile.brands : [""];
    const now = new Date().toISOString();
    const isBaseline = !watch.lastPolledAt;
    const seen = watch.seen ?? {};
    const observed = [];
    const observedKeys = new Set();

    for (const country of countries) {
      const market = getMarketplace(country);
      const localMax = profile.budget > profile.delivery
        ? Math.ceil((profile.budget - profile.delivery) / (market?.toGbp ?? 1))
        : undefined;
      const colorIds = useNative && profile.colors?.length
        ? await resolveColorIds(client, profile.colors, country)
        : [];
      for (const want of profile.wants) {
        const isGeneric = want.kind === "items" || want.kind === "accessories";
        const kindWord = want.kind === "trousers" || want.kind === "shoes" || want.kind === "shorts"
          ? want.kind
          : isGeneric
            ? ""
            : want.kind.replace(/s$/, "");
        const style = profile.styleByKind?.[want.kind]?.search || "";
        const sizeIds = useNative
          ? await resolveSizeIds(client, want.kind, profile.fitByKind[want.kind], profile.department, country)
          : [];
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
            colorIds: colorIds.length ? colorIds : undefined,
            priceMax: localMax,
            condition: conditionFiltersFor(profile.minCondition),
            perPage: 96,
            sortBy: SORT_VALUE.newest_first,
          });
          for (const row of res.items) {
            try {
              const stub = normalizeStub(row, want.kind, country);
              const k = `${country}:${stub.id}`;
              if (observedKeys.has(k)) continue;
              observedKeys.add(k);
              observed.push({ key: k, stub });
            } catch {
              // Skip unparseable rows.
            }
          }
        }
      }
    }

    const previewProfile = { ...profile, strictFit: false };
    const eligibleStubs = observed.filter(({ stub }) => eligible(stub, previewProfile, { preview: true }));
    const marketMedian = median(eligibleStubs.map(({ stub }) => stub.price)) ?? watch.marketMedian ?? null;
    const rawNewDrops = [];
    const rawPriceDrops = [];
    const currentEligibleKeys = new Set(eligibleStubs.map(({ key: k }) => k));
    const soldHistory = Array.isArray(watch.soldHistory) ? [...watch.soldHistory] : [];
    const newlySold = [];

    for (const { key: itemKey, stub } of eligibleStubs) {
      const prev = seen[itemKey];
      if (!prev) {
        seen[itemKey] = {
          firstSeenAt: now,
          lastSeenAt: now,
          price: stub.price,
          lowestPrice: stub.price,
          title: stub.title,
          brand: stub.brand,
          size: stub.size,
          url: stub.url,
          condition: stub.condition,
          sellerId: stub.sellerId,
          active: true,
          misses: 0,
        };
        if (!isBaseline) rawNewDrops.push(stub);
      } else {
        const dropped = prev.price - stub.price;
        prev.lastSeenAt = now;
        prev.active = true;
        prev.misses = 0;
        if (dropped >= 1) {
          rawPriceDrops.push({ ...stub, previousPrice: prev.price, priceDropAmount: round(dropped) });
        }
        prev.price = stub.price;
        prev.lowestPrice = Math.min(prev.lowestPrice ?? stub.price, stub.price);
      }
    }

    // Track completed sales / disappeared listings across polls to build sold-price comps.
    if (!isBaseline && observed.length > 0) {
      for (const [itemKey, record] of Object.entries(seen)) {
        if (record.active === false || currentEligibleKeys.has(itemKey) || observedKeys.has(itemKey)) continue;
        record.misses = (record.misses ?? 0) + 1;
        if (record.misses >= 2) {
          record.active = false;
          record.goneAt = now;
          const sale = {
            id: itemKey,
            title: record.title,
            brand: record.brand || "",
            size: record.size || "",
            condition: record.condition || "",
            price: record.price,
            lowestPrice: record.lowestPrice ?? record.price,
            firstSeenAt: record.firstSeenAt,
            goneAt: now,
          };
          soldHistory.push(sale);
          newlySold.push(sale);
        }
      }
    }
    const trimmedSold = soldHistory.slice(-500);
    const soldMedian = median(trimmedSold.map((s) => s.price));
    const referenceMedian =
      trimmedSold.length >= 3 && soldMedian !== null
        ? marketMedian !== null
          ? Math.min(marketMedian, soldMedian)
          : soldMedian
        : marketMedian;

    // Verify new/dropped candidates (or top baseline deals on first run).
    const toCheck = (isBaseline
      ? [...eligibleStubs]
          .map(({ stub }) => stub)
          .sort((a, b) => a.price - b.price)
      : [...rawNewDrops, ...rawPriceDrops].sort((a, b) => a.price - b.price)
    ).slice(0, maxDetailChecks);

    const verified = [];
    const sellerCache = new Map();
    const minStars = profile.minSellerStars ?? 4.0;
    const minReviews = profile.minSellerReviews ?? 0;

    for (const candidate of toCheck) {
      try {
        const country = candidate.country ?? "uk";
        const detail = await readListing(client, candidate.url, candidate.kind, {
          allowAllCountries: country !== "uk",
        });
        const merged = {
          ...candidate,
          ...detail,
          size: detail.size || candidate.size,
          sellerId: detail.sellerId || candidate.sellerId,
          condition: detail.listedCondition ?? candidate.condition,
        };
        if (!eligible(merged, profile)) continue;
        if (merged.sellerId) {
          const sk = `${country}:${merged.sellerId}`;
          if (!sellerCache.has(sk)) {
            const s = await getSeller(client, Number(merged.sellerId), country);
            sellerCache.set(sk, {
              name: s.username,
              country: s.countryCode,
              stars: s.feedbackReputation ? Math.round(s.feedbackReputation * 50) / 10 : null,
              reviews: s.feedbackCount,
            });
          }
          const seller = sellerCache.get(sk);
          const allowed = getMarketplace(country)?.sellerCountries ?? new Set(["UK", "GB"]);
          if (!seller || !allowed.has(seller.country)) continue;
          if (minStars > 0 && Number.isFinite(seller.stars) && Number(seller.reviews) >= 5 && seller.stars < minStars) continue;
          if (minReviews > 0 && Number.isFinite(seller.reviews) && seller.reviews < minReviews) continue;
          merged.sellerName = seller.name;
          merged.sellerStars = seller.stars;
          merged.sellerReviews = seller.reviews;
        }
        const cost = calculateCosts([merged], profile);
        const fit = assessFit(merged, profile);
        const runVision = vision ?? (profile.vision === true || process.env.SCOUT_VISION === "1");
        let visionVerdict = null;
        if (runVision) {
          visionVerdict = await triageListingPhotos(merged, profile, { fetcher, analyze: visionAnalyze });
          if (visionVerdict.status === "rejected") continue;
        }
        const belowMedian = referenceMedian !== null ? round(referenceMedian - merged.price) : null;
        const condRank = conditionScore(merged.condition) ?? 1;
        const isHot =
          (watch.maxAlertPrice !== null && merged.price <= watch.maxAlertPrice) ||
          (belowMedian !== null && belowMedian >= Math.max(5, referenceMedian * 0.15) && condRank >= 2);
        verified.push({
          ...merged,
          fit,
          ...(visionVerdict ? { vision: visionVerdict } : {}),
          estimatedDelivered: cost.total,
          belowMedian,
          isHot,
          alertType: candidate.priceDropAmount ? "price_drop" : isBaseline ? "baseline" : "new_drop",
        });
      } catch (e) {
        if (client.blocked) throw e;
      }
    }

    // Cap stored seen table to 2,000 most recent entries per watch.
    const entries = Object.entries(seen);
    if (entries.length > 2000) {
      entries.sort((a, b) => String(b[1].lastSeenAt).localeCompare(String(a[1].lastSeenAt)));
      watch.seen = Object.fromEntries(entries.slice(0, 2000));
    } else {
      watch.seen = seen;
    }
    watch.lastPolledAt = now;
    watch.marketMedian = marketMedian;
    watch.soldMedian = soldMedian;
    watch.soldHistory = trimmedSold;
    // Merge verified drops into recentDrops for the live Grail Feed (newest first, deduped by ID).
    const dropMap = new Map();
    for (const item of verified) {
      dropMap.set(String(item.id), {
        id: String(item.id),
        title: item.title,
        brand: item.brand,
        kind: item.kind,
        price: item.price,
        fee: item.fee ?? null,
        estimatedDelivered: item.estimatedDelivered,
        size: item.size || "",
        condition: item.listedCondition ?? item.condition ?? "",
        url: item.url,
        country: item.country ?? "uk",
        photoUrl: item.photoUrls?.[0] ?? item.photoUrl ?? null,
        photoUrls: (item.photoUrls ?? (item.photoUrl ? [item.photoUrl] : [])).slice(0, 5),
        favouriteCount: item.favouriteCount ?? null,
        sellerName: item.sellerName || "",
        sellerStars: item.sellerStars ?? null,
        sellerReviews: item.sellerReviews ?? null,
        belowMedian: item.belowMedian ?? null,
        isHot: Boolean(item.isHot),
        alertType: item.alertType,
        priceDropAmount: item.priceDropAmount ?? null,
        vision: item.vision ?? null,
        observedAt: item.observedAt ?? now,
      });
    }
    for (const prev of watch.recentDrops ?? []) {
      const pid = String(prev.id);
      if (!dropMap.has(pid)) dropMap.set(pid, prev);
    }
    watch.recentDrops = [...dropMap.values()].slice(0, 40);
    await writeStore(file, store);

    const alerts = isBaseline ? [] : verified;
    const deliveredVia = notify && alerts.length ? await sendAlerts(key, alerts, { fetcher }) : [];

    return {
      watch: key,
      polledAt: now,
      baseline: isBaseline,
      scanned: observed.length,
      eligibleStubs: eligibleStubs.length,
      seenTotal: Object.keys(watch.seen).length,
      marketMedian,
      soldMedian,
      soldCount: trimmedSold.length,
      newlySold,
      newDrops: isBaseline ? [] : verified.filter((v) => v.alertType === "new_drop"),
      priceDrops: verified.filter((v) => v.alertType === "price_drop"),
      hotDeals: verified.filter((v) => v.isHot),
      baselineTop: isBaseline ? verified : [],
      deliveredVia,
    };
  });
}
