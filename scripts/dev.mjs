import { createServer } from "node:http";
import { api } from "../src/app.js";
import { hostedContract } from "../src/hosted-contract.js";
import { dashboardHtml } from "../src/dashboard.js";
import { detectVisionProvider } from "../src/vision.js";
import { handleTelegramUpdate, startTelegramPoller } from "../src/telegram.js";
import { addWatch, getGrailFeed, listWatches, pollWatch, recordFeedAction, removeWatch } from "../src/watchlist.js";
import { discoverSolidSellers, listSavedSellers, mineSellerWardrobe, removeSavedSeller, saveSeller } from "../src/sellers.js";

const hosted = process.argv.includes("--hosted");
const host = process.env.SCOUT_HOST ?? (hosted ? "0.0.0.0" : "127.0.0.1");
const port = Number(process.env.PORT ?? 4317);
if (hosted && !process.env.SCOUT_FEED_FILE && process.env.SCOUT_HOSTED_LIVE !== "1") {
  console.error("Hosted search requires SCOUT_FEED_FILE or SCOUT_HOSTED_LIVE=1.");
  process.exit(1);
}
const reply = (outgoing, status, error) => {
  outgoing.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  outgoing.end(JSON.stringify({ error }));
};
const sendJson = (outgoing, status, data) => {
  outgoing.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  outgoing.end(JSON.stringify(data));
};
async function readBody(incoming, limit = 32_768) {
  const chunks = [];
  let length = 0;
  for await (const chunk of incoming) {
    length += chunk.length;
    if (length > limit) {
      const err = new Error("Request exceeds 32 KB.");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const quickstart = `Secondhand Scout for Vinted UK

Ask the shopper for any missing items, quantities, sizes and total budget including delivery. Ask together in one message. If they explicitly accept unverified fit, send strictFit:false in profile and omit unknown sizes or measurements. Show their fit as unverified. Then call Scout yourself using your HTTP or terminal tool. No installation or account is required.

POST /v1/search on the same HTTPS origin as this guide. Send Content-Type: application/json and allow up to 120 seconds.
GET /v1/schema on this origin for the JSON contract and all action examples. Use the examples directly. For exclusions use styleByKind.<garment>.avoid. Send a 41 cm collar as collar:41 without adding a letter or inch size. Vinted UK labels 16.5 in as its 41 cm category. Show the seller's actual wording and any uncertainty about measured fit.
Example body: {"profile":{"wants":{"jumpers":1},"brands":"Hackett","sizes":"L","department":"men","budget":50}}

Use the shopper's actual brief. Supported keys in wants are shirts, jumpers, gilets, jackets, trousers, shoes, belts, shorts, bags, scarves, watches, accessories and items (open-world). Supply sizes as a comma-separated string, budget in GBP and collar in centimetres for shirts if given. Include department, brands, countries (e.g. ["uk","es"]), colors, minCondition and minSellerStars when provided. Put garment measurements in fitByKind, for example {"trousers":{"waistIn":34,"inseamIn":30},"jackets":{"pitToPitCm":[56,58]},"belts":{"lengthCm":[85,95]}}. Put style filters in styleByKind, for example {"shoes":{"search":"suede loafers","require":["suede","loafers"]}}.

Show the numbered picks from the basket using the API's pick numbers. For each, show the Vinted link, estimated delivered price, fit evidence and any disclosures about alterations or damage together. Individual estimates include their own postage. Use basket.cost.total for the combined total with bundle postage. Show nearMatches separately with the measurement difference or seller question.

Keep the latest session value in this chat. For follow-ups, POST /v1/follow-up on this same origin. For "keep #2, swap #3 for cheaper only if it bundles", send {"session":"SESSION_FROM_SEARCH","keep":[2],"swap":{"number":3,"bundleOnly":true}}. For a keep-only reply, omit swap. Only send numbers the shopper chose. Use the returned session for the next reply and preserve its pick numbers. Show the previous and new basket.cost.total. If outcome is no_replacement, explain that the original is still in the basket and show leaveOpenTotal as the option if they drop it. Live requests can wait in a queue. If the API returns queue_full, wait for its Retry-After value and retry once. Report other errors rather than inventing listings.

For "recheck #2", send {"session":"SESSION","verify":[2]}. Show current availability, price, fit, disclosures and any seller question. Download and visually open every returned photos.urls image using your terminal and image viewer. Look for readable size and fit labels, alterations and visible damage across the gallery. Report how many photos you actually opened and what you could read or see for each pick. If photos.source is listing_metadata, report that only fallback photos were available. Mark unreadable labels and inaccessible photos as unverified. Do not infer authenticity.

For "look further", send {"session":"SESSION","explore":true}. Show alternatives while keeping the current basket and its numbers. For "I bought #2 and it fits at the chest", record fit using {"session":"SESSION","fit":{"number":2,"outcome":"fits","area":"chest"}}. For "save this for later", send {"session":"SESSION","remember":true}. Give the shopper the private resume code only if requested. Resume a basket using {"resume":"CODE"} on /v1/follow-up and show its recheck before recommending old picks. To use saved fit feedback for a new search, send the code as resume alongside profile.
`;
const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, `http://${host}:${server.address().port}`);
    if (hosted) {
      if (url.pathname === "/" && (incoming.method === "GET" || incoming.method === "HEAD")) {
        outgoing.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return outgoing.end(incoming.method === "GET" ? dashboardHtml() : undefined);
      }
      if (url.pathname === "/v1/schema") {
        if (incoming.method !== "GET") return reply(outgoing, 405, "Use GET.");
        return sendJson(outgoing, 200, hostedContract);
      }
      if (url.pathname === "/start") {
        if (incoming.method !== "GET" && incoming.method !== "HEAD")
          return reply(outgoing, 405, "Use GET.");
        outgoing.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return outgoing.end(incoming.method === "GET" ? quickstart : undefined);
      }
      if (url.pathname === "/v1/telegram/webhook") {
        if (incoming.method !== "POST") return reply(outgoing, 405, "Use POST.");
        const secret = process.env.SCOUT_TELEGRAM_WEBHOOK_SECRET;
        if (secret && incoming.headers["x-telegram-bot-api-secret-token"] !== secret)
          return reply(outgoing, 401, "Invalid Telegram webhook secret.");
        const body = JSON.parse((await readBody(incoming)).toString("utf8") || "{}");
        const outcome = await handleTelegramUpdate(body);
        return sendJson(outgoing, 200, { ok: true, ...outcome });
      }
      const watchMatch = url.pathname.match(/^\/v1\/watches\/([a-z0-9_-]+)(\/poll)?$/i);
      const sellerMatch = url.pathname.match(/^\/v1\/sellers\/([a-z0-9:_-]+)(\/mine)?$/i);
      const isKnownHosted =
        ["/v1/search", "/v1/health", "/v1/follow-up", "/v1/feed", "/v1/feed/feedback", "/v1/watches", "/v1/sellers", "/v1/sellers/discover"].includes(url.pathname) ||
        Boolean(watchMatch) ||
        Boolean(sellerMatch);
      if (!isKnownHosted) return reply(outgoing, 404, "Not found.");
      const token = process.env.SCOUT_SEARCH_TOKEN;
      const isPublic = url.pathname === "/v1/health";
      if (!isPublic && token && incoming.headers.authorization !== `Bearer ${token}`)
        return reply(outgoing, 401, "Search token required.");

      if (url.pathname === "/v1/feed") {
        if (incoming.method !== "GET") return reply(outgoing, 405, "Use GET.");
        const [items, watches] = await Promise.all([getGrailFeed(), listWatches()]);
        const vp = detectVisionProvider();
        return sendJson(outgoing, 200, {
          items,
          watches,
          visionEnabled: vp.provider !== "none",
          visionProvider: vp.provider,
          telegramEnabled: Boolean(process.env.SCOUT_TELEGRAM_BOT_TOKEN && process.env.SCOUT_TELEGRAM_CHAT_ID),
          watchIntervalSec: Number(process.env.SCOUT_WATCH_INTERVAL_SECONDS || 0),
        });
      }
      if (url.pathname === "/v1/feed/feedback") {
        if (incoming.method !== "POST") return reply(outgoing, 405, "Use POST.");
        try {
          const body = JSON.parse((await readBody(incoming)).toString("utf8") || "{}");
          return sendJson(outgoing, 200, await recordFeedAction(body.watch, body.id, body.action));
        } catch (err) {
          return reply(outgoing, err.status || 400, err.message);
        }
      }
      if (url.pathname === "/v1/watches") {
        if (incoming.method === "GET") return sendJson(outgoing, 200, { watches: await listWatches() });
        if (incoming.method === "POST") {
          try {
            const body = JSON.parse((await readBody(incoming)).toString("utf8") || "{}");
            return sendJson(outgoing, 200, await addWatch(body.name, body.profile, { maxAlertPrice: body.maxAlertPrice ?? null }));
          } catch (err) {
            return reply(outgoing, err.status || 400, err.message);
          }
        }
        return reply(outgoing, 405, "Use GET or POST.");
      }
      if (watchMatch) {
        const [, watchName, isPoll] = watchMatch;
        if (isPoll) {
          if (incoming.method !== "POST") return reply(outgoing, 405, "Use POST.");
          try {
            return sendJson(outgoing, 200, await pollWatch(watchName));
          } catch (err) {
            return reply(outgoing, err.status || 400, err.message);
          }
        }
        if (incoming.method === "DELETE") {
          try {
            return sendJson(outgoing, 200, await removeWatch(watchName));
          } catch (err) {
            return reply(outgoing, err.status || 400, err.message);
          }
        }
        return reply(outgoing, 405, "Use DELETE or POST /poll.");
      }
      if (url.pathname === "/v1/sellers") {
        if (incoming.method === "GET") return sendJson(outgoing, 200, { sellers: await listSavedSellers() });
        if (incoming.method === "POST") {
          try {
            const body = JSON.parse((await readBody(incoming)).toString("utf8") || "{}");
            return sendJson(outgoing, 200, await saveSeller(body.url ?? body.id, { note: body.note || "", country: body.country || "uk" }));
          } catch (err) {
            return reply(outgoing, err.status || 400, err.message);
          }
        }
        return reply(outgoing, 405, "Use GET or POST.");
      }
      if (url.pathname === "/v1/sellers/discover") {
        if (incoming.method !== "POST") return reply(outgoing, 405, "Use POST.");
        try {
          const body = JSON.parse((await readBody(incoming)).toString("utf8") || "{}");
          return sendJson(
            outgoing,
            200,
            await discoverSolidSellers(body.profile, {
              minReviews: body.minReviews ?? 30,
              minStars: body.minStars ?? 4.8,
              maxSellers: Math.min(16, Number(body.maxSellers ?? 10) || 10),
            }),
          );
        } catch (err) {
          return reply(outgoing, err.status || 400, err.message);
        }
      }
      if (sellerMatch) {
        const [, sellerId, isMine] = sellerMatch;
        if (isMine) {
          if (incoming.method !== "POST") return reply(outgoing, 405, "Use POST.");
          try {
            const body = JSON.parse((await readBody(incoming)).toString("utf8") || "{}");
            return sendJson(
              outgoing,
              200,
              await mineSellerWardrobe(sellerId, body.profile, {
                country: body.country || "uk",
                maxPages: Math.min(4, Number(body.maxPages ?? 3) || 3),
                vision: body.vision,
              }),
            );
          } catch (err) {
            return reply(outgoing, err.status || 400, err.message);
          }
        }
        if (incoming.method === "DELETE") {
          try {
            return sendJson(outgoing, 200, await removeSavedSeller(sellerId));
          } catch (err) {
            return reply(outgoing, err.status || 400, err.message);
          }
        }
        return reply(outgoing, 405, "Use DELETE or POST /mine.");
      }
      if (!["/v1/search", "/v1/health", "/v1/follow-up"].includes(url.pathname))
        return reply(outgoing, 404, "Not found.");
      url.pathname = url.pathname.replace("/v1/", "/api/");
    }
    let bodyBuf;
    try {
      bodyBuf = incoming.method === "POST" ? await readBody(incoming) : null;
    } catch (err) {
      return reply(outgoing, err.status || 413, err.message);
    }
    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers,
      ...(bodyBuf ? { body: bodyBuf } : {}),
    });
    const response = await api(request, {}, hosted);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    reply(outgoing, 500, "Unable to process request.");
  }
});
server.listen(port, host, () =>
  console.log(`Secondhand Scout API listening at http://${host}:${server.address().port}`),
);

const watchIntervalSec = Number(process.env.SCOUT_WATCH_INTERVAL_SECONDS || 0);
if (hosted && Number.isFinite(watchIntervalSec) && watchIntervalSec >= 60) {
  let polling = false;
  const runHostedWatch = async () => {
    if (polling) return;
    polling = true;
    try {
      const watches = await listWatches();
      for (const w of watches) {
        try {
          await pollWatch(w.name);
        } catch (err) {
          console.error(`Watch poll error (${w.name}): ${err.message}`);
        }
      }
    } finally {
      polling = false;
    }
  };
  const timer = setInterval(runHostedWatch, watchIntervalSec * 1000);
  timer.unref?.();
}
if (hosted && process.env.SCOUT_TELEGRAM_BOT_TOKEN && process.env.SCOUT_TELEGRAM_POLLING === "1") {
  startTelegramPoller();
}
