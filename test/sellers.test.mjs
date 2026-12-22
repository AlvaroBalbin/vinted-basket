import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  applyBundleDiscount,
  discoverSolidSellers,
  listSavedSellers,
  mineSellerWardrobe,
  parseMemberUrl,
  removeSavedSeller,
  saveSeller,
} from "../src/sellers.js";

test("parseMemberUrl validates Vinted member URLs and numeric IDs safely", () => {
  assert.deepEqual(parseMemberUrl("https://www.vinted.co.uk/member/57198604-mrsringo36"), {
    id: "57198604",
    country: "uk",
    url: "https://www.vinted.co.uk/member/57198604-mrsringo36",
  });
  assert.deepEqual(parseMemberUrl("57198604"), {
    id: "57198604",
    country: "uk",
    url: "https://www.vinted.co.uk/member/57198604",
  });
  assert.throws(() => parseMemberUrl("https://evil.example/member/123"));
});

test("applyBundleDiscount picks the highest qualifying tier", () => {
  const tiers = [{ minItems: 2, percent: 10 }, { minItems: 3, percent: 20 }];
  assert.deepEqual(applyBundleDiscount(50, 1, tiers), { percent: 0, savings: 0, discountedItemTotal: 50 });
  assert.deepEqual(applyBundleDiscount(50, 2, tiers), { percent: 10, savings: 5, discountedItemTotal: 45 });
  assert.deepEqual(applyBundleDiscount(60, 3, tiers), { percent: 20, savings: 12, discountedItemTotal: 48 });
});

test("mineSellerWardrobe builds a single-parcel bundle with postage and discount savings", async () => {
  const rows = [
    { id: 101, title: "Harris Tweed Wool Blazer", brand: "Harris Tweed", size: "L", condition: "Very good", price: { amount: 30, currency_code: "GBP" }, url: "https://www.vinted.co.uk/items/101-blazer" },
    { id: 102, title: "Hackett Oxford Shirt 16.5", brand: "Hackett", size: "16.5 in | 41 cm", condition: "Very good", price: { amount: 12, currency_code: "GBP" }, url: "https://www.vinted.co.uk/items/102-shirt" },
    { id: 103, title: "Kids jumper", brand: "Hackett", size: "XS", condition: "Good", price: { amount: 5, currency_code: "GBP" }, url: "https://www.vinted.co.uk/items/103-kids" },
  ];
  const client = {
    apiGet: async (_country, path) => {
      if (path.includes("/users/")) {
        return {
          user: {
            id: 57198604,
            login: "mrsringo36",
            country_code: "UK",
            feedback_reputation: 1,
            feedback_count: 4395,
            item_count: 1489,
            can_bundle: true,
            business: true,
            bundle_discount: { enabled: true, discounts: [{ minimal_item_count: 2, fraction: 0.1 }] },
          },
        };
      }
      return { items: rows, pagination: { total_entries: 3 } };
    },
    fetchHtml: async (url) => {
      const id = Number(url.match(/\/items\/(\d+)/)[1]);
      const row = rows.find((r) => r.id === id);
      const product = {
        "@type": "Product",
        name: row.title,
        brand: { name: row.brand },
        offers: { price: row.price.amount, priceCurrency: "GBP", availability: "https://schema.org/InStock" },
      };
      return {
        body: `<script type="application/ld+json">${JSON.stringify(product)}</script>
          <div itemprop="size"><span>${row.size}</span></div>
          <div itemprop="status"><span>${row.condition}</span></div>
          <a href="/member/57198604">Seller</a>`,
      };
    },
  };
  const res = await mineSellerWardrobe(
    "https://www.vinted.co.uk/member/57198604-mrsringo36",
    {
      wants: { jackets: 1, shirts: 1 },
      fitByKind: { jackets: { sizes: ["L"] }, shirts: { collarCm: 41 } },
      budget: 80,
      delivery: 4.5,
    },
    { client, maxPages: 1 },
  );
  assert.equal(res.seller.username, "mrsringo36");
  assert.equal(res.seller.isPro, true);
  assert.equal(res.bundle.items.length, 2);
  assert.equal(res.bundle.postageSaved, 4.5);
  assert.equal(res.bundle.bundleDiscountPercent, 10);
  assert.equal(res.bundle.bundleDiscountSavings, 4.2);
  assert.equal(res.bundle.totalSaved, 8.7);
});

test("discoverSolidSellers ranks multi-item high-trust UK wardrobes and persists saved profiles", async (t) => {
  const dir = await mkdtemp(join(process.cwd(), "scout-sellers-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "sellers.json");

  const stub = (id, sellerId, price) => ({
    id,
    title: "Ralph Lauren Oxford shirt 16.5",
    url: `https://www.vinted.co.uk/items/${id}-shirt`,
    user: { id: sellerId },
    price: { amount: price, currencyCode: "GBP" },
    itemBox: { firstLine: "Ralph Lauren", secondLine: "16.5 in | 41 cm · Very good" },
  });
  const client = {
    pageGet: async () => ({
      items: [stub(1, 500, 12), stub(2, 500, 14), stub(3, 500, 15), stub(4, 600, 10), stub(5, 600, 11)],
      pagination: { totalEntries: 5 },
    }),
    apiGet: async (_country, path) => {
      const uid = Number(path.split("/").pop());
      if (uid === 500) {
        return {
          user: {
            id: 500, login: "solidmenswear", country_code: "UK",
            feedback_reputation: 0.99, feedback_count: 850, item_count: 420,
            can_bundle: true, business: true,
          },
        };
      }
      return {
        user: {
          id: 600, login: "lowrating", country_code: "UK",
          feedback_reputation: 0.6, feedback_count: 80, item_count: 15,
          can_bundle: true,
        },
      };
    },
  };

  const found = await discoverSolidSellers(
    { wants: { shirts: 2 }, brands: "Ralph Lauren", collar: 41, budget: 60 },
    { client, resolveFilters: false, minReviews: 30, minStars: 4.8 },
  );
  assert.equal(found.sellers.length, 1);
  assert.equal(found.sellers[0].username, "solidmenswear");
  assert.equal(found.sellers[0].matchingItems, 3);
  assert.equal(found.sellers[0].estimatedBundlePostageSaved, 9);

  await saveSeller("500", { note: "Top UK RL wardrobe", client, file });
  assert.equal((await listSavedSellers({ file })).length, 1);
  assert.equal((await removeSavedSeller("solidmenswear", { file })).removed, true);
  assert.equal((await listSavedSellers({ file })).length, 0);
});
