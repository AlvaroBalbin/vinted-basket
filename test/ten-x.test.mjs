import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  eligible,
  isKnockoffOrPackaging,
  makeResult,
  validateProfile,
} from "../src/engine.js";
import { discover } from "../src/provider.js";
import { downloadListingPhotos, visualChecklistFor } from "../src/photos.js";
import { addWatch, getGrailFeed, listWatches, pollWatch, recordFeedAction, removeWatch } from "../src/watchlist.js";
import { resolveSizeIds } from "../src/vinted-filters.js";
import { triageListingPhotos, visionRejectReason } from "../src/vision.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { dashboardHtml } from "../src/dashboard.js";

test("open-world kinds work without clothing sizes and enforce knockoff, packaging, condition and seller gates", () => {
  const open = validateProfile({
    wants: { items: 1 },
    brands: "Pampeano",
    styleByKind: { items: { search: "polo belt" } },
    minCondition: "very_good",
    minSellerStars: 4.5,
    budget: 80,
  });
  assert.deepEqual(open.fitByKind.items.sizes, []);

  const base = {
    id: "ok",
    kind: "items",
    brand: "Pampeano",
    title: "Pampeano polo belt 90cm",
    price: 45,
    fee: 2.95,
    currency: "GBP",
    condition: "New without tags",
    sellerId: "s1",
    sellerStars: 4.9,
    sellerReviews: 40,
    favouriteCount: 12,
  };
  assert.equal(eligible(base, open), true);
  assert.equal(isKnockoffOrPackaging({ ...base, title: "Rainbow pampeano style belt" }, open), true);
  assert.equal(isKnockoffOrPackaging({ ...base, title: "Estribos/ Pampeano leather belt" }, open), true);
  assert.equal(isKnockoffOrPackaging({ ...base, title: "Pampeano Packaging gift box" }, open), true);
  assert.equal(eligible({ ...base, title: "Pampeano style belt" }, open), false);
  assert.equal(eligible({ ...base, condition: "Good" }, open), false);
  assert.equal(eligible({ ...base, sellerStars: 2.9, sellerReviews: 47 }, open), false);
  // Brand-new seller (< 5 reviews) is not blocked by default star gate unless minSellerReviews is set.
  assert.equal(eligible({ ...base, sellerStars: 5, sellerReviews: 1 }, open), true);
  const result = makeResult([base, { ...base, id: "new-seller", sellerReviews: 1, price: 46 }], open);
  assert.ok(result.items[0].reasons.some((r) => /12 favourites/.test(r)));
  assert.ok(result.items[1].reasons.some((r) => /New seller/.test(r)));
});

test("native Vinted filters, multi-page pagination and multi-country EUR to GBP search work together", async () => {
  const profile = validateProfile({
    wants: { belts: 1 },
    brands: "Pampeano",
    colors: ["navy"],
    countries: ["uk", "es"],
    fitByKind: { belts: { lengthCm: [85, 95] } },
    minCondition: "very_good",
    budget: 80,
  });
  const paths = [];
  const makeStub = (id, country, price, currency) => ({
    id,
    title: "Pampeano polo belt",
    url: `https://www.vinted.${country === "uk" ? "co.uk" : "es"}/items/${id}-pampeano-belt`,
    user: { id: id + 1000 },
    price: { amount: price, currencyCode: currency },
    itemBox: { firstLine: "Pampeano", secondLine: "36 in | 90 cm · New without tags" },
    favouriteCount: 8,
  });
  const client = {
    apiGet: async (_country, path) => {
      if (path.startsWith("/api/v2/brands")) return { brands: [{ id: 777, title: "Pampeano" }] };
      if (path.startsWith("/api/v2/colors")) return { colors: [{ id: 12, title: "Navy", code: "navy" }] };
      if (path.startsWith("/api/v2/users/")) {
        const uid = Number(path.split("/").pop());
        return {
          user: {
            id: uid,
            login: `seller-${uid}`,
            country_code: uid > 1500 ? "ES" : "UK",
            feedback_reputation: 0.98,
            feedback_count: 35,
          },
        };
      }
      return {};
    },
    pageGet: async (country, path) => {
      paths.push({ country, path });
      const page = Number(new URL(path, "https://www.vinted.co.uk").searchParams.get("page") || 1);
      if (country === "uk" && page === 1) {
        const rows = Array.from({ length: 96 }, (_, i) => makeStub(100 + i, "uk", 45 + (i % 5), "GBP"));
        return { items: rows, pagination: { currentPage: 1, totalPages: 2, totalEntries: 120, perPage: 96 } };
      }
      if (country === "uk" && page === 2) {
        return { items: [makeStub(300, "uk", 40, "GBP")], pagination: { currentPage: 2, totalPages: 2, totalEntries: 120, perPage: 96 } };
      }
      if (country === "es") {
        return { items: [makeStub(600, "es", 40, "EUR")], pagination: { currentPage: 1, totalPages: 1, totalEntries: 1, perPage: 96 } };
      }
      return { items: [], pagination: {} };
    },
    fetchHtml: async (url) => {
      const isEs = url.includes("vinted.es");
      const id = Number(url.match(/\/items\/(\d+)/)[1]);
      const product = {
        "@type": "Product",
        name: "Pampeano polo belt",
        brand: { name: "Pampeano" },
        description: "Stamped 90cm.",
        offers: {
          price: isEs ? 40 : 40,
          priceCurrency: isEs ? "EUR" : "GBP",
          availability: "https://schema.org/InStock",
        },
      };
      return {
        body: `<script type="application/ld+json">${JSON.stringify(product)}</script>
          <div itemprop="size"><span>36 in | 90 cm</span></div>
          <div itemprop="status"><span>New without tags</span></div>
          <a href="/member/${id + 1000}">Seller</a>`,
      };
    },
  };
  const found = await discover(profile, {
    client,
    extraSearches: false,
    expandWardrobes: false,
    resolveFilters: true,
  });
  // Verified native brand_ids[], color_ids[], page=2 pagination, and ES market conversion (40 EUR -> 34 GBP).
  assert.ok(paths.some((p) => p.country === "uk" && p.path.includes("brand_ids%5B%5D=777") && p.path.includes("color_ids%5B%5D=12")));
  assert.ok(paths.some((p) => p.country === "uk" && p.path.includes("page=2")));
  assert.ok(paths.some((p) => p.country === "es"));
  const esItem = found.items.find((i) => i.country === "es");
  assert.ok(esItem, "Expected ES listing to be verified and converted to GBP");
  assert.equal(esItem.price, 34);
  assert.equal(esItem.originalCurrency, "EUR");
});

test("visual verification downloads only safe Vinted images, builds HTML gallery and returns kind checklist", async (t) => {
  const dir = await mkdtemp(join(process.cwd(), "scout-photos-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.ok(visualChecklistFor("belts").some((c) => /monogram/i.test(c)));
  const fetched = [];
  const res = await downloadListingPhotos(
    [
      {
        id: "999",
        kind: "belts",
        brand: "Pampeano",
        title: "Pampeano polo belt 90cm",
        price: 45,
        size: "36 in | 90 cm",
        condition: "New without tags",
        photoUrls: [
          "https://images1.vinted.net/t/example/1.jpg",
          "https://evil.example.com/ssrf.jpg",
        ],
      },
    ],
    {
      outputDir: dir,
      makeContactSheet: false,
      fetcher: async (url) => {
        fetched.push(url);
        return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      },
    },
  );
  assert.deepEqual(fetched, ["https://images1.vinted.net/t/example/1.jpg"]);
  assert.equal(res.items[0].files.length, 1);
  const html = await readFile(res.htmlPath, "utf8");
  assert.match(html, /Pampeano polo belt 90cm/);
  assert.match(html, /999-1\.jpg/);
});

test("watchlist tracks baseline, detects new drops and price drops, and fires webhook alerts", async (t) => {
  const dir = await mkdtemp(join(process.cwd(), "scout-watch-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "watchlist.json");
  const brief = {
    wants: { belts: 1 },
    brands: "Pampeano",
    fitByKind: { belts: { lengthCm: [85, 95] } },
    minCondition: "very_good",
    budget: 80,
  };
  await addWatch("pampeano-belts", brief, { maxAlertPrice: 40, file });
  assert.equal((await listWatches({ file })).length, 1);

  let roundNum = 1;
  const stub = (id, price) => ({
    id,
    title: "Pampeano polo belt",
    url: `https://www.vinted.co.uk/items/${id}-pampeano-belt`,
    user: { id: 500 + id },
    price: { amount: price, currencyCode: "GBP" },
    itemBox: { firstLine: "Pampeano", secondLine: "36 in | 90 cm · New without tags" },
  });
  const client = {
    pageGet: async () => ({
      items: roundNum === 1
        ? [stub(1, 50), stub(2, 55)]
        : [stub(3, 35), stub(1, 38), stub(2, 55)],
      pagination: { currentPage: 1, totalPages: 1, totalEntries: 3, perPage: 96 },
    }),
    fetchHtml: async (url) => {
      const id = Number(url.match(/\/items\/(\d+)/)[1]);
      const price = id === 3 ? 35 : id === 1 ? (roundNum === 1 ? 50 : 38) : 55;
      const product = {
        "@type": "Product",
        name: "Pampeano polo belt",
        brand: { name: "Pampeano" },
        description: "Stamped 90cm.",
        offers: { price, priceCurrency: "GBP", availability: "https://schema.org/InStock" },
      };
      return {
        body: `<script type="application/ld+json">${JSON.stringify(product)}</script>
          <div itemprop="size"><span>36 in | 90 cm</span></div>
          <div itemprop="status"><span>New without tags</span></div>
          <a href="/member/${500 + id}">Seller</a>`,
      };
    },
    apiGet: async (_country, path) => {
      const uid = Number(path.split("/").pop());
      return { user: { id: uid, login: `seller-${uid}`, country_code: "UK", feedback_reputation: 0.99, feedback_count: 50 } };
    },
  };

  const first = await pollWatch("pampeano-belts", { file, client, notify: false, resolveFilters: false });
  assert.equal(first.baseline, true);
  assert.equal(first.seenTotal, 2);
  assert.equal(first.newDrops.length, 0);

  roundNum = 2;
  const webhooks = [];
  const oldWebhook = process.env.SCOUT_WEBHOOK_URL;
  process.env.SCOUT_WEBHOOK_URL = "https://hooks.example.test/vinted";
  t.after(() => {
    if (oldWebhook === undefined) delete process.env.SCOUT_WEBHOOK_URL;
    else process.env.SCOUT_WEBHOOK_URL = oldWebhook;
  });
  const second = await pollWatch("pampeano-belts", {
    file,
    client,
    resolveFilters: false,
    fetcher: async (url, opts) => {
      webhooks.push({ url, body: JSON.parse(opts.body) });
      return new Response("ok", { status: 200 });
    },
  });
  assert.equal(second.baseline, false);
  assert.deepEqual(second.newDrops.map((d) => d.id), ["3"]);
  assert.deepEqual(second.priceDrops.map((d) => d.id), ["1"]);
  assert.equal(second.priceDrops[0].priceDropAmount, 12);
  assert.equal(second.hotDeals.length, 2);
  assert.deepEqual(second.deliveredVia, ["webhook"]);
  assert.equal(webhooks.length, 1);
  assert.equal(webhooks[0].body.count, 2);

  assert.equal((await removeWatch("pampeano-belts", { file })).removed, true);
  assert.equal((await listWatches({ file })).length, 0);
});

test("server-side resolveSizeIds maps collars, letter sizes, waists, UK shoes and belt lengths", async () => {
  const mockClient = {
    apiGet: async () => ({
      size_groups: [
        { id: 14, caption: "Size", description: "Men's sizes", sizes: [{ id: 208, title: "M" }, { id: 209, title: "L" }] },
        { id: 74, caption: "Size", description: "Men's shirts", sizes: [{ id: 1532, title: "16 in | 40 cm" }, { id: 1533, title: "16.5 in | 41 cm" }] },
        { id: 77, caption: "Size", description: "Men's trousers", sizes: [{ id: 1641, title: "W33" }, { id: 1642, title: "W34" }] },
        { id: 38, caption: "Size", description: "Men's shoes", sizes: [{ id: 785, title: "8.5" }, { id: 786, title: "9" }] },
        { id: 63, caption: "Size", description: "Men's belts", sizes: [
          { id: 1437, title: "34 in | 85 cm" }, { id: 1438, title: "36 in | 90 cm" },
          { id: 1439, title: "38 in | 95 cm" }, { id: 1440, title: "40 in | 100 cm" }, { id: 1445, title: "Adjustable" },
        ] },
        { id: 64, caption: "Size", description: "Women's belts", sizes: [{ id: 1450, title: "34 inches" }, { id: 1451, title: "36 inches" }] },
      ],
    }),
  };
  assert.deepEqual(await resolveSizeIds(mockClient, "shirts", { collarCm: 41 }, "men", "uk"), [1533]);
  assert.deepEqual(await resolveSizeIds(mockClient, "jumpers", { sizes: ["L"] }, "men", "uk"), [209]);
  assert.deepEqual(await resolveSizeIds(mockClient, "trousers", { waistIn: [33, 34] }, "men", "uk"), [1641, 1642]);
  assert.deepEqual(await resolveSizeIds(mockClient, "shoes", { sizes: ["UK 9"] }, "men", "uk"), [786]);
  const beltIds = await resolveSizeIds(mockClient, "belts", { lengthCm: [85, 95] }, "men", "uk");
  assert.ok(beltIds.includes(1437) && beltIds.includes(1438) && beltIds.includes(1439) && beltIds.includes(1445));
  assert.ok(beltIds.includes(1450) && beltIds.includes(1451));
  assert.ok(!beltIds.includes(1440));
});

test("built-in vision triage rejects monogrammed and style-mismatched finalists and skips cleanly without an API key", async () => {
  const skipped = await triageListingPhotos({ id: "1", kind: "belts", title: "Pampeano belt" }, {}, { env: {} });
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.provider, "none");

  assert.match(
    visionRejectReason({ hasMonogramOrInitials: true, monogramText: "TMM", confidence: "high" }, {}),
    /TMM/,
  );
  assert.equal(
    visionRejectReason({ hasMonogramOrInitials: true, monogramText: "TMM", confidence: "high" }, { allowMonogram: true }),
    null,
  );

  const profile = validateProfile({
    wants: { belts: 1 },
    brands: "Pampeano",
    fitByKind: { belts: { lengthCm: [85, 95] } },
    budget: 80,
    vision: true,
  });
  const stub = (id, title, price) => ({
    id,
    title,
    url: `https://www.vinted.co.uk/items/${id}-pampeano-belt`,
    user: { id: 900 + id },
    price: { amount: price, currencyCode: "GBP" },
    itemBox: { firstLine: "Pampeano", secondLine: "36 in | 90 cm · New without tags" },
  });
  const client = {
    pageGet: async () => ({
      items: [stub(1, "Pampeano polo belt 90cm", 45), stub(2, "Pampeano polo belt 90cm", 48)],
      pagination: { currentPage: 1, totalPages: 1, totalEntries: 2, perPage: 96 },
    }),
    fetchHtml: async (url) => {
      const id = Number(url.match(/\/items\/(\d+)/)[1]);
      const product = {
        "@type": "Product",
        name: "Pampeano polo belt 90cm",
        brand: { name: "Pampeano" },
        offers: { price: id === 1 ? 45 : 48, priceCurrency: "GBP", availability: "https://schema.org/InStock" },
      };
      return {
        body: `<script type="application/ld+json">${JSON.stringify(product)}</script>
          <div itemprop="size"><span>36 in | 90 cm</span></div>
          <div itemprop="status"><span>New without tags</span></div>
          <a href="/member/${900 + id}">Seller</a>`,
      };
    },
    apiGet: async (_country, path) => {
      const uid = Number(path.split("/").pop());
      return { user: { id: uid, login: `seller-${uid}`, country_code: "UK", feedback_reputation: 0.99, feedback_count: 40 } };
    },
  };
  const found = await discover(profile, {
    client,
    extraSearches: false,
    expandWardrobes: false,
    resolveFilters: false,
    vision: true,
    visionAnalyze: async (item) =>
      item.id === "1"
        ? { hasMonogramOrInitials: true, monogramText: "TMM", visibleDefects: [], matchesRequestedStyle: true, confidence: "high" }
        : { hasMonogramOrInitials: false, visibleLabelSize: "90", visibleDefects: [], styleSummary: "Green/navy woven polo belt", matchesRequestedStyle: true, confidence: "high" },
  });
  assert.deepEqual(found.items.map((i) => i.id), ["2"]);
  assert.equal(found.meta.vision.rejected, 1);
  assert.equal(found.meta.vision.reviewed, 2);
  const result = makeResult(found.items, profile, found.meta, found.comparables);
  assert.ok(result.basket.items[0].reasons.some((r) => /Photos verified: Green\/navy/.test(r)));
});

test("watchlist tracks disappeared listings as completed sales and computes soldMedian", async (t) => {
  const dir = await mkdtemp(join(process.cwd(), "scout-sold-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "watchlist.json");
  await addWatch("belts-sold", {
    wants: { belts: 1 },
    brands: "Pampeano",
    fitByKind: { belts: { lengthCm: [85, 95] } },
    budget: 80,
  }, { file });

  let phase = 1;
  const stub = (id, price) => ({
    id,
    title: "Pampeano polo belt",
    url: `https://www.vinted.co.uk/items/${id}-pampeano-belt`,
    user: { id: 800 + id },
    price: { amount: price, currencyCode: "GBP" },
    itemBox: { firstLine: "Pampeano", secondLine: "36 in | 90 cm · New without tags" },
  });
  const client = {
    pageGet: async () => ({
      items: phase === 1 ? [stub(10, 38), stub(11, 52)] : [stub(11, 52)],
      pagination: { currentPage: 1, totalPages: 1, totalEntries: 2, perPage: 96 },
    }),
    fetchHtml: async (url) => {
      const id = Number(url.match(/\/items\/(\d+)/)[1]);
      const product = {
        "@type": "Product",
        name: "Pampeano polo belt",
        brand: { name: "Pampeano" },
        offers: { price: id === 10 ? 38 : 52, priceCurrency: "GBP", availability: "https://schema.org/InStock" },
      };
      return {
        body: `<script type="application/ld+json">${JSON.stringify(product)}</script>
          <div itemprop="size"><span>36 in | 90 cm</span></div>
          <a href="/member/${800 + id}">Seller</a>`,
      };
    },
    apiGet: async (_country, path) => {
      const uid = Number(path.split("/").pop());
      return { user: { id: uid, login: `seller-${uid}`, country_code: "UK", feedback_reputation: 0.99, feedback_count: 30 } };
    },
  };

  await pollWatch("belts-sold", { file, client, notify: false, resolveFilters: false });
  phase = 2;
  const miss1 = await pollWatch("belts-sold", { file, client, notify: false, resolveFilters: false });
  assert.equal(miss1.soldCount, 0);
  const miss2 = await pollWatch("belts-sold", { file, client, notify: false, resolveFilters: false });
  assert.equal(miss2.soldCount, 1);
  assert.equal(miss2.soldMedian, 38);
  assert.equal(miss2.newlySold[0].id, "uk:10");
});

test("Grail Feed persistence, Save/Dismiss actions, Telegram bot commands and dashboard HTML work end to end", async (t) => {
  const dir = await mkdtemp(join(process.cwd(), "scout-desk-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "watchlist.json");
  await addWatch("belts", {
    wants: { belts: 1 },
    brands: "Pampeano",
    fitByKind: { belts: { lengthCm: [85, 95] } },
    budget: 80,
  }, { maxAlertPrice: 45, file });

  const stub = {
    id: 777,
    title: "Pampeano polo belt 90cm",
    url: "https://www.vinted.co.uk/items/777-pampeano-belt",
    user: { id: 901 },
    price: { amount: 39, currencyCode: "GBP" },
    itemBox: { firstLine: "Pampeano", secondLine: "36 in | 90 cm · New without tags" },
  };
  const client = {
    pageGet: async () => ({ items: [stub], pagination: { currentPage: 1, totalPages: 1, totalEntries: 1, perPage: 96 } }),
    fetchHtml: async () => ({
      body: `<script type="application/ld+json">${JSON.stringify({
        "@type": "Product", name: stub.title, brand: { name: "Pampeano" },
        offers: { price: 39, priceCurrency: "GBP", availability: "https://schema.org/InStock" },
      })}</script><div itemprop="size"><span>36 in | 90 cm</span></div><a href="/member/901">Seller</a>`,
    }),
    apiGet: async () => ({ user: { id: 901, login: "topseller", country_code: "UK", feedback_reputation: 1, feedback_count: 50 } }),
  };

  await pollWatch("belts", { file, client, notify: false, resolveFilters: false });
  const feed1 = await getGrailFeed({ file });
  assert.equal(feed1.length, 1);
  assert.equal(feed1[0].id, "777");
  assert.equal(feed1[0].isHot, true);

  await recordFeedAction("belts", "777", "save", { file });
  assert.equal((await getGrailFeed({ file }))[0].saved, true);
  await recordFeedAction("belts", "777", "dismiss", { file });
  assert.equal((await getGrailFeed({ file })).length, 0);

  const sent = [];
  const fetcher = async (_url, opts) => {
    sent.push(JSON.parse(opts.body));
    return new Response("{}", { status: 200 });
  };
  const unauth = await handleTelegramUpdate(
    { message: { chat: { id: 999 }, text: "/watches" } },
    { token: "tok", allowedChatId: "123", file, fetcher },
  );
  assert.equal(unauth.ignored, "unauthorized_chat");
  await handleTelegramUpdate(
    { message: { chat: { id: 123 }, text: "/watches" } },
    { token: "tok", allowedChatId: "123", file, fetcher },
  );
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /belts:/);

  const html = dashboardHtml();
  assert.match(html, /Vinted Buying Desk/);
  assert.match(html, /\/v1\/feed/);
});
