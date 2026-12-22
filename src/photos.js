import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { getSeller } from "../vendor/vinted-client/endpoints.js";
import { PublicVintedTransport, readListing } from "./provider.js";
import { disclosedDefects, listingPriceNotes } from "./engine.js";
import { triageListingPhotos } from "./vision.js";

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const VALID_HOST = /^images\d*\.vinted\.net$/;

export function visualChecklistFor(kind) {
  const checklists = {
    belts: [
      "Stamped cm/inch size on back of leather near buckle",
      "Brand & origin stamp (e.g. pampeano / Handmade in Argentina)",
      "Pattern & style (woven pampa diamonds vs plain stitched leather; classic 3.5 cm vs skinny 2.5 cm width)",
      "Hidden monogramming / initials on keeper loop or tip",
      "Hole stretch, extra punched holes, leather cracking, and buckle wear",
    ],
    shirts: [
      "Neck label collar size (inches & cm) and fit cut (Classic / Regular / Slim)",
      "Fibre composition & care tag",
      "Collar fold, cuffs, and underarm discoloration or wear",
      "Visible tape measurements (pit-to-pit, sleeve)",
    ],
    trousers: [
      "Waistband W/L size tag and model/cut label",
      "Fibre composition label",
      "Visible tape measurements (flat waist, inside leg, hem width)",
      "Crotch wear, knee fading, hem alterations, or small marks",
    ],
    shorts: [
      "Waistband size tag and model label",
      "Fibre composition label and flat waist measurement",
      "Front/pocket marks and hem condition",
    ],
    jackets: [
      "Neck size tag, model name, and fabric/wax care label",
      "Pit-to-pit and sleeve tape measurements",
      "Zips, snaps/poppers, cuff edges, lining, and any repairs or wax wear",
    ],
    jumpers: [
      "Neck size tag and fibre label (merino / lambswool / cashmere / cotton)",
      "Pit-to-pit measurement and pilling/bobbling",
      "Moth holes, pulled threads, or collar/cuff stretch",
    ],
    gilets: [
      "Size tag, fill/shell fibre label, and zip/snap condition",
      "Pit-to-pit measurement and any marks or loose stitching",
    ],
    shoes: [
      "Insole or tongue UK size stamp, width fitting, and last code",
      "Outsole and heel wear",
      "Upper creasing, suede marks, or toe scuffs",
    ],
  };
  return (
    checklists[kind] ?? [
      "Visible brand / maker stamp and size or dimension evidence",
      "Material, colourway, and authentic hardware details",
      "Undisclosed scuffs, marks, monograms, repairs, or missing parts",
    ]
  );
}

function isSafePhotoUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && VALID_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildContactSheet(manifestPath, sheetPath) {
  const py = `
import json, sys
from PIL import Image, ImageDraw

manifest = json.load(open(sys.argv[1], encoding="utf-8"))
rows = []
for entry in manifest:
    imgs = []
    for p in entry.get("files", [])[:5]:
        try:
            im = Image.open(p).convert("RGB")
            im.thumbnail((420, 420))
            imgs.append(im)
        except Exception:
            pass
    if imgs:
        rows.append((entry, imgs))
if not rows:
    sys.exit(2)
w = max(sum(im.width + 10 for im in imgs) + 20 for _, imgs in rows)
h = sum(max(im.height for im in imgs) + 48 for _, imgs in rows) + 20
sheet = Image.new("RGB", (w, h), (246, 246, 246))
draw = ImageDraw.Draw(sheet)
y = 10
for entry, imgs in rows:
    label = f"ID {entry['id']} | GBP {entry.get('price', '?')} | {entry.get('size', '')} | {entry.get('condition', '')} | {entry.get('title', '')[:70]}"
    draw.text((10, y), label, fill=(20, 20, 20))
    y += 24
    x = 10
    row_h = max(im.height for im in imgs)
    for im in imgs:
        sheet.paste(im, (x, y))
        x += im.width + 10
    y += row_h + 24
sheet.save(sys.argv[2], quality=88)
`;
  for (const bin of ["python", "python3"]) {
    const res = spawnSync(bin, ["-c", py, manifestPath, sheetPath], {
      encoding: "utf8",
      timeout: 20000,
    });
    if (res.status === 0) return sheetPath;
  }
  return null;
}

export async function downloadListingPhotos(
  items,
  {
    outputDir = join(tmpdir(), "secondhand-scout-photos", `run-${Date.now()}`),
    maxPhotosPerItem = 5,
    fetcher = fetch,
    makeContactSheet = true,
  } = {},
) {
  const dir = resolve(outputDir);
  await mkdir(dir, { recursive: true });
  const manifest = [];
  for (const item of items) {
    const urls = (item.photoUrls?.length ? item.photoUrls : item.photoUrl ? [item.photoUrl] : [])
      .filter(isSafePhotoUrl)
      .slice(0, maxPhotosPerItem);
    const files = [];
    for (let i = 0; i < urls.length; i++) {
      try {
        const res = await fetcher(urls[i], {
          headers: { Accept: "image/*" },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length || buf.length > MAX_PHOTO_BYTES) continue;
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        const ext = ct.includes("png") ? "png" : ct.includes("jpeg") || ct.includes("jpg") ? "jpg" : "webp";
        const file = join(dir, `${String(item.id).replace(/[^a-zA-Z0-9_-]/g, "")}-${i + 1}.${ext}`);
        await writeFile(file, buf);
        files.push(file);
      } catch {
        // Skip individual failed image downloads gracefully.
      }
    }
    manifest.push({
      id: String(item.id),
      title: item.title || "",
      brand: item.brand || "",
      kind: item.kind || "items",
      price: item.price,
      fee: item.fee ?? null,
      size: item.size || "",
      condition: item.listedCondition ?? item.condition ?? "",
      sellerName: item.sellerName || "",
      sellerStars: item.sellerStars ?? null,
      sellerReviews: item.sellerReviews ?? null,
      url: item.url || "",
      files,
      checklist: visualChecklistFor(item.kind),
    });
  }
  const manifestPath = join(dir, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Vinted Basket Visual Evidence</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; background: #fafafa; color: #18181b; }
  .card { background: #fff; border: 1px solid #e4e4e7; border-radius: 10px; padding: 16px; margin-bottom: 20px; }
  .meta { color: #52525b; font-size: 14px; margin: 4px 0 12px; }
  .photos { display: flex; flex-wrap: wrap; gap: 10px; }
  .photos img { max-height: 320px; border-radius: 6px; border: 1px solid #e4e4e7; }
  ul { margin: 10px 0 0; padding-left: 20px; font-size: 13px; color: #3f3f46; }
</style></head>
<body>
<h1>Visual Verification Sheet</h1>
${manifest
  .map(
    (m) => `<div class="card">
  <h2>${escapeHtml(m.title)} (${escapeHtml(m.brand)})</h2>
  <div class="meta">ID ${escapeHtml(m.id)} &middot; &pound;${escapeHtml(m.price)} &middot; ${escapeHtml(m.size || "Size unspecified")} &middot; ${escapeHtml(m.condition)} &middot; Seller: ${escapeHtml(m.sellerName || "unknown")} (${escapeHtml(m.sellerStars ?? "?")}★ / ${escapeHtml(m.sellerReviews ?? "?")})${m.url ? ` &middot; <a href="${escapeHtml(m.url)}" target="_blank">Open Vinted</a>` : ""}</div>
  <div class="photos">${m.files.map((f) => `<img src="${escapeHtml(f.split(/[\\/]/).pop())}" alt="Listing photo">`).join("")}</div>
  <ul>${m.checklist.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>
</div>`,
  )
  .join("\n")}
</body></html>`;
  const htmlPath = join(dir, "gallery.html");
  await writeFile(htmlPath, html);

  const contactSheetPath = makeContactSheet
    ? buildContactSheet(manifestPath, join(dir, "contact-sheet.jpg"))
    : null;

  return {
    outputDir: dir,
    htmlPath,
    contactSheetPath,
    items: manifest,
  };
}

export async function inspectLiveListings(
  links,
  {
    kind = "items",
    outputDir,
    maxPhotosPerItem = 5,
    makeContactSheet = true,
    vision = false,
    visionAnalyze,
    client = new PublicVintedTransport(),
    fetcher = fetch,
  } = {},
) {
  if (!Array.isArray(links) || links.length < 1 || links.length > 8) {
    throw new Error("Provide between 1 and 8 Vinted listing URLs to inspect.");
  }
  const items = [];
  const sellerCache = new Map();
  for (const link of [...new Set(links)]) {
    const item = await readListing(client, link, kind, { allowAllCountries: true });
    const country = item.country ?? "uk";
    if (item.sellerId) {
      const key = `${country}:${item.sellerId}`;
      if (!sellerCache.has(key)) {
        try {
          const s = await getSeller(client, Number(item.sellerId), country);
          sellerCache.set(key, {
            name: s.username,
            country: s.countryCode,
            stars: s.feedbackReputation ? Math.round(s.feedbackReputation * 50) / 10 : null,
            reviews: s.feedbackCount,
          });
        } catch {
          sellerCache.set(key, null);
        }
      }
      const seller = sellerCache.get(key);
      if (seller) {
        item.sellerName = seller.name;
        item.sellerCountry = seller.country;
        item.sellerStars = seller.stars;
        item.sellerReviews = seller.reviews;
      }
    }
    const notes = listingPriceNotes(item, { delivery: 4.5 });
    const visionVerdict = vision
      ? await triageListingPhotos(item, { clean: true }, { fetcher, analyze: visionAnalyze })
      : null;
    items.push({
      ...item,
      estimatedDelivered: notes.estimatedDelivered,
      disclosures: notes.disclosures,
      defect: disclosedDefects(`${item.title} ${item.description || ""}`),
      ...(visionVerdict ? { vision: visionVerdict } : {}),
    });
  }
  const photos = await downloadListingPhotos(items, {
    outputDir,
    maxPhotosPerItem,
    fetcher,
    makeContactSheet,
  });
  return {
    checkedAt: new Date().toISOString(),
    count: items.length,
    outputDir: photos.outputDir,
    htmlPath: photos.htmlPath,
    contactSheetPath: photos.contactSheetPath,
    items: items.map((item) => {
      const entry = photos.items.find((p) => p.id === item.id);
      return {
        ...item,
        localPhotos: entry?.files ?? [],
        visualChecklist: entry?.checklist ?? visualChecklistFor(item.kind),
      };
    }),
  };
}
