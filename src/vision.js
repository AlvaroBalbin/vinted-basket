import { visualChecklistFor } from "./photos.js";

const VALID_IMAGE_HOST = /^images\d*\.vinted\.net$/;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function isSafeImage(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && VALID_IMAGE_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

export function detectVisionProvider(env = process.env) {
  if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY) {
    return {
      provider: "gemini",
      apiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY,
      model: env.SCOUT_VISION_MODEL || "gemini-2.5-flash",
    };
  }
  if (env.OPENAI_API_KEY) {
    return {
      provider: "openai",
      apiKey: env.OPENAI_API_KEY,
      model: env.SCOUT_VISION_MODEL || "gpt-4o-mini",
    };
  }
  if (env.ANTHROPIC_API_KEY) {
    return {
      provider: "anthropic",
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.SCOUT_VISION_MODEL || "claude-3-5-haiku-latest",
    };
  }
  return { provider: "none", apiKey: null, model: null };
}

function buildPrompt(item, profile) {
  const checklist = visualChecklistFor(item.kind);
  const style = profile?.styleByKind?.[item.kind];
  const wantedStyle = [
    style?.search,
    ...(style?.require ?? []),
    ...(style?.prefer ?? []),
    profile?.brief,
  ]
    .filter(Boolean)
    .join(", ");
  const avoidStyle = (style?.avoid ?? []).join(", ");
  return `You are a strict secondhand menswear and accessories inspector auditing a Vinted listing from its seller photographs.
Listing metadata:
- Kind: ${item.kind}
- Brand claimed: ${item.brand || "unspecified"}
- Title: ${item.title}
- Listed size: ${item.size || "unspecified"}
- Listed condition: ${item.listedCondition ?? item.condition ?? "unspecified"}
- Description: ${(item.description || "").slice(0, 600)}
- Shopper requested style/brief: ${wantedStyle || "classic quality item"}
- Shopper avoid list: ${avoidStyle || "none"}

Inspect ALL provided photos carefully for:
${checklist.map((line, i) => `${i + 1}. ${line}`).join("\n")}

Rules:
- Only report what is ACTUALLY visible in the photos. Do not guess hidden labels.
- Flag "hasMonogramOrInitials": true if personal initials/monogram (e.g. "TMM", "J.S.") are embossed/embroidered on the item.
- Flag "sizeContradictsListing": true ONLY if a clearly readable size stamp/tag in the photos contradicts the listed size.
- Flag "matchesRequestedStyle": false if the item clearly violates the requested style or avoid list (for example, plain solid leather belt when woven/polo pattern was requested, or skinny belt when avoided).
- Return ONLY a valid JSON object matching this exact schema:
{
  "authenticBrandStampVisible": boolean | null,
  "visibleLabelSize": string | null,
  "sizeContradictsListing": boolean,
  "hasMonogramOrInitials": boolean,
  "monogramText": string | null,
  "visibleDefects": string[],
  "styleSummary": string,
  "matchesRequestedStyle": boolean,
  "excludeReason": string | null,
  "confidence": "high" | "medium" | "low"
}`;
}

async function fetchImages(item, { maxPhotos = 4, fetcher = fetch } = {}) {
  const urls = (item.photoUrls?.length ? item.photoUrls : item.photoUrl ? [item.photoUrl] : [])
    .filter(isSafeImage)
    .slice(0, maxPhotos);
  const loaded = [];
  for (const url of urls) {
    try {
      const res = await fetcher(url, {
        headers: { Accept: "image/*" },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > MAX_IMAGE_BYTES) continue;
      const ct = (res.headers.get("content-type") || "image/webp").split(";")[0].trim();
      loaded.push({ mimeType: ct, base64: buf.toString("base64"), url });
    } catch {
      // Skip individual failed image fetch.
    }
  }
  return loaded;
}

function parseJsonResponse(text) {
  const cleaned = String(text ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned);
  return {
    authenticBrandStampVisible:
      typeof parsed.authenticBrandStampVisible === "boolean" ? parsed.authenticBrandStampVisible : null,
    visibleLabelSize: typeof parsed.visibleLabelSize === "string" ? parsed.visibleLabelSize.slice(0, 60) : null,
    sizeContradictsListing: Boolean(parsed.sizeContradictsListing),
    hasMonogramOrInitials: Boolean(parsed.hasMonogramOrInitials),
    monogramText: typeof parsed.monogramText === "string" ? parsed.monogramText.slice(0, 30) : null,
    visibleDefects: Array.isArray(parsed.visibleDefects)
      ? parsed.visibleDefects.map((d) => String(d).slice(0, 120)).filter(Boolean).slice(0, 6)
      : [],
    styleSummary: typeof parsed.styleSummary === "string" ? parsed.styleSummary.slice(0, 240) : "",
    matchesRequestedStyle: parsed.matchesRequestedStyle !== false,
    excludeReason: typeof parsed.excludeReason === "string" && parsed.excludeReason.trim()
      ? parsed.excludeReason.trim().slice(0, 180)
      : null,
    confidence: ["high", "medium", "low"].includes(parsed.confidence) ? parsed.confidence : "medium",
  };
}

async function callGemini(prompt, images, { apiKey, model, fetcher }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const parts = [
    { text: prompt },
    ...images.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.base64 } })),
  ];
  const res = await fetcher(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`Gemini vision HTTP ${res.status}`);
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  return parseJsonResponse(text);
}

async function callOpenAI(prompt, images, { apiKey, model, fetcher }) {
  const content = [
    { type: "text", text: prompt },
    ...images.map((img) => ({
      type: "image_url",
      image_url: { url: `data:${img.mimeType};base64,${img.base64}`, detail: "auto" },
    })),
  ];
  const res = await fetcher("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content }],
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`OpenAI vision HTTP ${res.status}`);
  const data = await res.json();
  return parseJsonResponse(data.choices?.[0]?.message?.content || "");
}

async function callAnthropic(prompt, images, { apiKey, model, fetcher }) {
  const content = [
    ...images.map((img) => ({
      type: "image",
      source: { type: "base64", media_type: img.mimeType, data: img.base64 },
    })),
    { type: "text", text: prompt },
  ];
  const res = await fetcher("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 512,
      temperature: 0.1,
      messages: [{ role: "user", content }],
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`Anthropic vision HTTP ${res.status}`);
  const data = await res.json();
  const text = (data.content || []).map((b) => b.text || "").join("");
  return parseJsonResponse(text);
}

export function visionRejectReason(verdict, profile = {}) {
  if (!verdict || verdict.status === "skipped") return null;
  if (verdict.hasMonogramOrInitials && !profile.allowMonogram) {
    return verdict.monogramText
      ? `Visible personal monogram (${verdict.monogramText}) in photos.`
      : "Visible personal monogram or initials in photos.";
  }
  if (verdict.sizeContradictsListing && verdict.confidence !== "low") {
    return verdict.visibleLabelSize
      ? `Photographed label (${verdict.visibleLabelSize}) contradicts listed size.`
      : "Photographed size label contradicts listing.";
  }
  if (profile.clean !== false && verdict.visibleDefects?.length && verdict.confidence === "high") {
    return `Visible defect in photos: ${verdict.visibleDefects[0]}.`;
  }
  if (verdict.matchesRequestedStyle === false && verdict.confidence === "high") {
    return verdict.excludeReason || "Photos do not match requested style.";
  }
  return null;
}

export async function triageListingPhotos(
  item,
  profile = {},
  { fetcher = fetch, env = process.env, maxPhotos = 4, analyze } = {},
) {
  if (typeof analyze === "function") {
    const raw = await analyze(item, profile);
    const verdict = { provider: "custom", photosReviewed: item.photoUrls?.length ?? 0, ...raw };
    const rejectReason = visionRejectReason(verdict, profile);
    return {
      ...verdict,
      status: rejectReason ? "rejected" : verdict.visibleDefects?.length ? "flagged" : "passed",
      rejectReason,
    };
  }
  const config = detectVisionProvider(env);
  if (!config.apiKey) {
    return {
      status: "skipped",
      provider: "none",
      photosReviewed: 0,
      reason: "Set GEMINI_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY to enable automatic vision triage.",
    };
  }
  const images = await fetchImages(item, { maxPhotos, fetcher });
  if (!images.length) {
    return {
      status: "skipped",
      provider: config.provider,
      photosReviewed: 0,
      reason: "No readable Vinted gallery photos were available.",
    };
  }
  const prompt = buildPrompt(item, profile);
  const caller =
    config.provider === "gemini"
      ? callGemini
      : config.provider === "openai"
        ? callOpenAI
        : callAnthropic;
  const raw = await caller(prompt, images, { apiKey: config.apiKey, model: config.model, fetcher });
  const verdict = {
    provider: config.provider,
    model: config.model,
    photosReviewed: images.length,
    ...raw,
  };
  const rejectReason = visionRejectReason(verdict, profile);
  return {
    ...verdict,
    status: rejectReason ? "rejected" : verdict.visibleDefects?.length ? "flagged" : "passed",
    rejectReason,
  };
}

export async function triageFinalists(
  items,
  profile,
  { limit = 8, fetcher = fetch, env = process.env, analyze } = {},
) {
  const candidates = items.slice(0, limit);
  const kept = [];
  const rejected = [];
  let reviewed = 0;
  let skipped = 0;
  for (const item of candidates) {
    try {
      const verdict = await triageListingPhotos(item, profile, { fetcher, env, analyze });
      if (verdict.status === "skipped") {
        skipped++;
        kept.push({ ...item, vision: verdict });
        continue;
      }
      reviewed++;
      if (verdict.status === "rejected") {
        rejected.push({ id: item.id, title: item.title, url: item.url, reason: verdict.rejectReason, vision: verdict });
      } else {
        kept.push({ ...item, vision: verdict });
      }
    } catch (err) {
      skipped++;
      kept.push({ ...item, vision: { status: "skipped", error: err.message } });
    }
  }
  // Keep any remaining items past the vision cap untouched.
  const rest = items.slice(limit);
  return {
    items: [...kept, ...rest],
    rejected,
    stats: { reviewed, rejected: rejected.length, skipped },
  };
}
