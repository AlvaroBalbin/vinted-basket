import { addWatch, getGrailFeed, listWatches, pollWatch, removeWatch } from "./watchlist.js";

async function sendMessage(token, chatId, text, { fetcher = fetch } = {}) {
  await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: String(text).slice(0, 4000),
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10000),
  });
}

export async function handleTelegramUpdate(
  update,
  {
    token = process.env.SCOUT_TELEGRAM_BOT_TOKEN,
    allowedChatId = process.env.SCOUT_TELEGRAM_CHAT_ID,
    file,
    fetcher = fetch,
  } = {},
) {
  const msg = update?.message;
  const text = String(msg?.text ?? "").trim();
  const chatId = msg?.chat?.id != null ? String(msg.chat.id) : null;
  if (!token || !chatId || !text.startsWith("/")) return { handled: false };
  if (allowedChatId && String(allowedChatId) !== chatId) {
    return { handled: false, ignored: "unauthorized_chat" };
  }

  const [rawCmd, ...rest] = text.split(/\s+/);
  const cmd = rawCmd.toLowerCase().split("@")[0];
  let reply = "";

  try {
    if (cmd === "/start" || cmd === "/help") {
      reply = [
        "Vinted Buying Desk commands:",
        "/watches - list all active 24/7 watches",
        "/hot - show top live vision-verified drops",
        "/poll [name] - poll all watches (or one by name) right now",
        "/add <name> <brand> <kind> <maxGBP> - quick-add a watch (e.g. /add barbour Barbour jackets 90)",
        "/remove <name> - delete a watch",
      ].join("\n");
    } else if (cmd === "/watches") {
      const watches = await listWatches({ file });
      reply = watches.length
        ? watches
            .map(
              (w) =>
                `- ${w.name}: ${w.seenCount} seen, ask median £${w.marketMedian ?? "?"}` +
                (w.soldCount ? `, sold median £${w.soldMedian ?? "?"} (${w.soldCount})` : ""),
            )
            .join("\n")
        : "No watches configured yet. Use /add <name> <brand> <kind> <maxGBP>.";
    } else if (cmd === "/hot") {
      const feed = await getGrailFeed({ file });
      const top = feed.slice(0, 5);
      reply = top.length
        ? top
            .map(
              (item) =>
                `${item.isHot ? "[HOT] " : ""}£${item.price} (est £${item.estimatedDelivered?.toFixed(2)} del) ${item.brand} ${item.title} (${item.size || "?"})\n${item.vision?.styleSummary ? `Vision: ${item.vision.styleSummary}\n` : ""}${item.url}`,
            )
            .join("\n\n")
        : "Grail feed is empty. Run /poll to fetch live drops.";
    } else if (cmd === "/poll") {
      const target = rest[0]?.toLowerCase();
      const targets = target ? [target] : (await listWatches({ file })).map((w) => w.name);
      if (!targets.length) {
        reply = "No watches to poll.";
      } else {
        const lines = [];
        for (const name of targets) {
          const res = await pollWatch(name, { file, notify: true, fetcher });
          const count = res.baseline ? res.baselineTop.length : res.newDrops.length + res.priceDrops.length;
          lines.push(
            `${name}: scanned ${res.scanned}, ${res.baseline ? `${count} baseline deals` : `${res.newDrops.length} new, ${res.priceDrops.length} price drops`}, ask median £${res.marketMedian ?? "?"}`,
          );
        }
        reply = lines.join("\n");
      }
    } else if (cmd === "/add") {
      const [name, brand, kind = "items", maxStr = "60"] = rest;
      if (!name || !brand) {
        reply = "Usage: /add <name> <brand> <kind> <maxGBP> (e.g. /add pampeano Pampeano belts 55)";
      } else {
        const max = Math.max(15, Number(maxStr) || 60);
        await addWatch(
          name,
          {
            wants: { [kind]: 1 },
            brands: brand,
            department: "men",
            strictFit: false,
            minCondition: "very_good",
            minSellerStars: 4.5,
            budget: max + 15,
            vision: true,
          },
          { maxAlertPrice: max, file },
        );
        reply = `Added watch "${name}" (${brand} ${kind}, hot alert <= £${max}). Send /poll ${name} to run baseline.`;
      }
    } else if (cmd === "/remove") {
      if (!rest[0]) reply = "Usage: /remove <name>";
      else {
        const res = await removeWatch(rest[0], { file });
        reply = res.removed ? `Removed watch "${res.name}".` : `Watch "${res.name}" not found.`;
      }
    } else {
      reply = "Unknown command. Send /help for commands.";
    }
  } catch (err) {
    reply = `Error: ${err.message}`;
  }

  await sendMessage(token, chatId, reply, { fetcher });
  return { handled: true, command: cmd };
}

export function startTelegramPoller({
  token = process.env.SCOUT_TELEGRAM_BOT_TOKEN,
  allowedChatId = process.env.SCOUT_TELEGRAM_CHAT_ID,
  file,
  fetcher = fetch,
} = {}) {
  if (!token) return null;
  let offset = 0;
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      try {
        const res = await fetcher(
          `https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${offset}`,
          { signal: AbortSignal.timeout(35000) },
        );
        if (res.ok) {
          const data = await res.json();
          for (const update of data.result ?? []) {
            offset = Math.max(offset, Number(update.update_id) + 1);
            await handleTelegramUpdate(update, { token, allowedChatId, file, fetcher });
          }
        }
      } catch {
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  loop();
  return () => {
    stopped = true;
  };
}
