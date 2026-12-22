#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { addWatch, listWatches, pollWatch, removeWatch } from "../src/watchlist.js";

const args = process.argv.slice(2);
const json = args.includes("--json");
const stdin = args.includes("--stdin");
const noNotify = args.includes("--no-notify");
const intervalIdx = args.indexOf("--interval");
const intervalSec = intervalIdx >= 0 ? Math.max(60, Number(args[intervalIdx + 1]) || 300) : 300;
const maxPriceIdx = args.indexOf("--max-alert-price");
const maxAlertPrice = maxPriceIdx >= 0 ? Number(args[maxPriceIdx + 1]) : null;

const positional = [];
for (let i = 0; i < args.length; i++) {
  if (["--json", "--stdin", "--no-notify"].includes(args[i])) continue;
  if (args[i] === "--interval" || args[i] === "--max-alert-price") {
    i++;
    continue;
  }
  positional.push(args[i]);
}
const [command = "list", name, profileFile] = positional;

function help() {
  console.log(`Vinted Basket Watchlist & Drop Sniper

node scripts/watch.mjs add <name> <profile.json> [--max-alert-price 45]
node scripts/watch.mjs add <name> --stdin [--json]
node scripts/watch.mjs list [--json]
node scripts/watch.mjs poll [name] [--json] [--no-notify]
node scripts/watch.mjs run [name] [--interval 300]
node scripts/watch.mjs remove <name>

Environment alerts (optional):
  SCOUT_WEBHOOK_URL             POST JSON payload on new/price drops
  SCOUT_TELEGRAM_BOT_TOKEN      Telegram bot token for instant alerts
  SCOUT_TELEGRAM_CHAT_ID        Telegram chat ID`);
}

function formatPoll(result) {
  const soldNote = result.soldCount ? ` | sold median £${result.soldMedian ?? "?"} (${result.soldCount} sold)` : "";
  const header = `[${result.watch}] scanned ${result.scanned} (${result.eligibleStubs} eligible) | seen ${result.seenTotal} | ask median £${result.marketMedian ?? "?"}${soldNote}`;
  console.log(header);
  if (result.baseline) {
    console.log(`Baseline recorded. Top ${result.baselineTop.length} verified deals right now:`);
    for (const item of result.baselineTop) {
      console.log(
        `  £${item.price.toFixed(2)} (est £${item.estimatedDelivered.toFixed(2)} del)${item.isHot ? " [HOT]" : ""}  ${item.brand} ${item.title} (${item.size || "?"}) · ${item.condition} · ${item.sellerName || "?"} (${item.sellerStars ?? "?"}★/${item.sellerReviews ?? "?"})\n    ${item.url}`,
      );
    }
    return;
  }
  const drops = [...result.newDrops, ...result.priceDrops];
  if (!drops.length) {
    console.log("  No new eligible drops or price reductions.");
    return;
  }
  for (const item of drops) {
    const tag = item.alertType === "price_drop"
      ? `PRICE DROP -£${item.priceDropAmount}`
      : item.isHot ? "HOT NEW DROP" : "NEW DROP";
    console.log(
      `  [${tag}] £${item.price.toFixed(2)} (est £${item.estimatedDelivered.toFixed(2)} del)  ${item.brand} ${item.title} (${item.size || "?"}) · ${item.condition} · ${item.sellerName || "?"} (${item.sellerStars ?? "?"}★/${item.sellerReviews ?? "?"})\n    ${item.url}`,
    );
  }
}

try {
  if (["help", "--help", "-h"].includes(command)) {
    help();
  } else if (command === "add") {
    if (!name) throw new Error("Provide a watch name, e.g. pampeano-belts.");
    let body;
    if (stdin) body = JSON.parse(await text(process.stdin));
    else if (profileFile) body = JSON.parse(await readFile(profileFile, "utf8"));
    else throw new Error("Provide a profile JSON file or pass --stdin.");
    const profile = body.profile ?? body;
    const saved = await addWatch(name, profile, {
      maxAlertPrice: maxAlertPrice ?? body.maxAlertPrice ?? null,
    });
    if (json) console.log(JSON.stringify(saved, null, 2));
    else console.log(`Saved watch "${saved.name}" (${saved.created ? "new" : "updated"}).`);
  } else if (command === "list") {
    const watches = await listWatches();
    if (json) console.log(JSON.stringify(watches, null, 2));
    else if (!watches.length) console.log("No watches configured. Add one with: node scripts/watch.mjs add <name> <profile.json>");
    else {
      for (const w of watches) {
        const soldPart = w.soldCount ? ` · sold median £${w.soldMedian ?? "?"} (${w.soldCount})` : "";
        console.log(`${w.name} · seen ${w.seenCount} · ask median £${w.marketMedian ?? "?"}${soldPart} · last polled ${w.lastPolledAt ?? "never"}`);
      }
    }
  } else if (command === "remove") {
    if (!name) throw new Error("Provide the watch name to remove.");
    const res = await removeWatch(name);
    if (json) console.log(JSON.stringify(res, null, 2));
    else console.log(res.removed ? `Removed watch "${res.name}".` : `Watch "${res.name}" was not found.`);
  } else if (command === "poll" || command === "run") {
    const targets = async () => (name ? [name] : (await listWatches()).map((w) => w.name));
    const runOnce = async () => {
      const names = await targets();
      if (!names.length) throw new Error("No watches configured to poll.");
      const results = [];
      for (const target of names) {
        const res = await pollWatch(target, { notify: !noNotify });
        results.push(res);
        if (!json) formatPoll(res);
      }
      if (json) console.log(JSON.stringify(names.length === 1 ? results[0] : results, null, 2));
    };
    if (command === "poll") {
      await runOnce();
    } else {
      let stopped = false;
      process.on("SIGINT", () => { stopped = true; });
      process.on("SIGTERM", () => { stopped = true; });
      console.error(`Watching every ~${intervalSec}s. Press Ctrl+C to stop.`);
      while (!stopped) {
        try {
          await runOnce();
        } catch (err) {
          console.error(`Poll error: ${err.message}`);
        }
        if (stopped) break;
        const jitter = Math.floor(Math.random() * Math.min(30, intervalSec * 0.1));
        await new Promise((r) => setTimeout(r, (intervalSec + jitter) * 1000));
      }
    }
  } else {
    throw new Error(`Unknown watch command "${command}". Run: node scripts/watch.mjs help`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
