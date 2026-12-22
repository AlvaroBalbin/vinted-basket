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
import { addWatch, listWatches, pollWatch, removeWatch } from "../src/watchlist.js";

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
