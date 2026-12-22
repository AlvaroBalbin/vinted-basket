export function dashboardHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>Vinted Buying Desk</title>
<style>
  :root {
    --bg: #0b0c10; --panel: #14161d; --panel2: #1b1e27; --border: #262a36;
    --text: #f4f4f6; --muted: #9aa0ae; --accent: #10b981; --accent2: #38bdf8;
    --hot: #f59e0b; --danger: #ef4444; --radius: 14px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  header {
    position: sticky; top: 0; z-index: 20;
    background: rgba(11, 12, 16, 0.88); backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border); padding: 14px 16px;
  }
  .head-row { max-width: 1120px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 17px; letter-spacing: -0.02em; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 10px var(--accent); }
  .pills { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .pill { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: var(--panel2); border: 1px solid var(--border); color: var(--muted); }
  .pill.ok { color: #6ee7b7; border-color: rgba(16,185,129,0.4); }
  .tabs { max-width: 1120px; margin: 14px auto 0; padding: 0 16px; display: flex; gap: 8px; }
  .tab {
    flex: 1; max-width: 180px; padding: 10px 14px; border-radius: 10px;
    background: var(--panel); border: 1px solid var(--border); color: var(--muted);
    font-weight: 600; font-size: 14px; cursor: pointer; text-align: center;
  }
  .tab.active { background: var(--text); color: var(--bg); border-color: var(--text); }
  main { max-width: 1120px; margin: 16px auto 64px; padding: 0 16px; }
  .toolbar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; align-items: center; }
  .chip {
    padding: 6px 12px; border-radius: 999px; font-size: 13px; cursor: pointer;
    background: var(--panel); border: 1px solid var(--border); color: var(--muted);
  }
  .chip.active { background: rgba(16,185,129,0.16); color: #6ee7b7; border-color: var(--accent); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
  .card {
    background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius);
    overflow: hidden; display: flex; flex-direction: column;
  }
  .gallery {
    display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: 2px;
    background: #090a0d; height: 240px;
  }
  .gallery img {
    height: 100%; min-width: 220px; object-fit: cover; scroll-snap-align: start; cursor: pointer;
  }
  .body { padding: 14px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
  .badges { display: flex; flex-wrap: wrap; gap: 6px; }
  .badge { font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 6px; background: var(--panel2); color: var(--muted); border: 1px solid var(--border); }
  .badge.hot { background: rgba(245,158,11,0.18); color: #fcd34d; border-color: rgba(245,158,11,0.45); }
  .badge.vision { background: rgba(56,189,248,0.15); color: #7dd3fc; border-color: rgba(56,189,248,0.4); }
  .badge.cond { background: rgba(16,185,129,0.14); color: #6ee7b7; border-color: rgba(16,185,129,0.35); }
  .title { font-size: 15px; font-weight: 650; line-height: 1.3; }
  .sub { font-size: 13px; color: var(--muted); }
  .vision-box {
    font-size: 12.5px; line-height: 1.4; padding: 9px 10px; border-radius: 9px;
    background: rgba(56,189,248,0.08); border: 1px solid rgba(56,189,248,0.22); color: #dbeafe;
  }
  .price-row { display: flex; align-items: baseline; justify-content: space-between; margin-top: auto; padding-top: 6px; }
  .price { font-size: 20px; font-weight: 750; }
  .deliv { font-size: 12.5px; color: var(--muted); }
  .save-note { font-size: 12px; color: #6ee7b7; font-weight: 600; }
  .actions { display: flex; gap: 8px; margin-top: 8px; }
  .btn {
    flex: 1; padding: 9px 12px; border-radius: 9px; font-size: 13px; font-weight: 600;
    border: 1px solid var(--border); background: var(--panel2); color: var(--text);
    cursor: pointer; text-decoration: none; text-align: center;
  }
  .btn.primary { background: var(--accent); color: #052e1e; border-color: var(--accent); }
  .btn.saved { background: rgba(245,158,11,0.18); color: #fcd34d; border-color: rgba(245,158,11,0.45); }
  .btn.danger { color: #fca5a5; border-color: rgba(239,68,68,0.35); }
  .btn:disabled { opacity: 0.5; cursor: wait; }
  .panel { background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; margin-bottom: 16px; }
  .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
  input, select {
    padding: 9px 10px; border-radius: 8px; border: 1px solid var(--border);
    background: var(--panel2); color: var(--text); font-size: 14px;
  }
  .watch-row {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    padding: 12px 0; border-bottom: 1px solid var(--border);
  }
  .watch-row:last-child { border-bottom: 0; }
  .empty { text-align: center; padding: 48px 16px; color: var(--muted); }
  .hidden { display: none !important; }
  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
    background: var(--panel2); border: 1px solid var(--accent); color: var(--text);
    padding: 10px 16px; border-radius: 999px; font-size: 13px; z-index: 50;
  }
</style>
</head>
<body>
<header>
  <div class="head-row">
    <div class="brand"><span class="dot"></span> Vinted Buying Desk</div>
    <div class="pills">
      <span id="pill-vision" class="pill">Vision: checking</span>
      <span id="pill-watches" class="pill">0 watches</span>
      <span id="pill-tg" class="pill">Telegram: off</span>
      <button id="btn-token" class="pill" style="cursor:pointer">API Token</button>
    </div>
  </div>
</header>

<div class="tabs">
  <button class="tab active" data-tab="feed">Grail Feed</button>
  <button class="tab" data-tab="sellers">Solid Profiles</button>
  <button class="tab" data-tab="watches">Watches</button>
  <button class="tab" data-tab="search">Live Search</button>
</div>

<main>
  <section id="tab-feed">
    <div id="feed-filters" class="toolbar"></div>
    <div id="feed-grid" class="grid"></div>
  </section>

  <section id="tab-sellers" class="hidden">
    <div class="panel">
      <strong style="display:block;margin-bottom:10px;">Saved Solid Profiles (Single-Parcel Bundling)</strong>
      <div id="sellers-saved"></div>
      <form id="form-save-seller" class="form-grid" style="margin-top:12px;">
        <label style="grid-column:span 2;">Paste Vinted Profile URL or ID<input name="url" placeholder="https://www.vinted.co.uk/member/57198604-mrsringo36" required></label>
        <label>Note<input name="note" placeholder="Curated vintage / tweed / pro seller"></label>
        <div style="display:flex;align-items:flex-end;">
          <button type="submit" class="btn primary">Save Profile</button>
        </div>
      </form>
    </div>

    <div class="panel">
      <strong style="display:block;margin-bottom:10px;">Discover New Solid UK/EU Profiles</strong>
      <form id="form-discover-sellers" class="form-grid">
        <label>Item Type
          <select name="kind">
            <option value="shirts">shirts (16.5" / 41 cm)</option>
            <option value="jackets">jackets (L / 40-42)</option>
            <option value="trousers">trousers (W33 L33)</option>
            <option value="jumpers">jumpers (M / L)</option>
            <option value="belts">belts (85-95 cm)</option>
            <option value="shoes">shoes</option>
          </select>
        </label>
        <label>Brands (comma separated)<input name="brands" value="Ralph Lauren, Hackett, Barbour"></label>
        <label>Measurement / Size<input name="measurement" value="collar=41" placeholder="collar=41 or waist=33,inseam=33 or L"></label>
        <label>Max Item Budget GBP<input name="budget" type="number" value="65"></label>
        <label>Min Reviews<input name="minReviews" type="number" value="30"></label>
        <label>Min Stars<input name="minStars" type="number" step="0.1" value="4.8"></label>
        <div style="grid-column:1/-1;display:flex;justify-content:flex-end;">
          <button type="submit" class="btn primary" style="flex:0 0 auto;min-width:190px;">Find Solid Profiles</button>
        </div>
      </form>
      <div id="sellers-discovered" style="margin-top:14px;"></div>
    </div>

    <div id="seller-mine-box" class="panel hidden">
      <div id="seller-mine-header" style="margin-bottom:12px;"></div>
      <div id="seller-mine-grid" class="grid"></div>
    </div>
  </section>

  <section id="tab-watches" class="hidden">
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong>Active 24/7 Watches</strong>
        <button id="btn-poll-all" class="btn primary" style="flex:0 0 auto;padding:7px 14px;">Poll All Now</button>
      </div>
      <div id="watches-list"></div>
    </div>
    <div class="panel">
      <strong style="display:block;margin-bottom:12px;">Add Watch</strong>
      <form id="form-watch" class="form-grid">
        <label>Watch Name<input name="name" placeholder="pampeano-belts" required></label>
        <label>Item Type
          <select name="kind">
            <option value="belts">belts</option>
            <option value="shirts">shirts</option>
            <option value="trousers">trousers</option>
            <option value="jackets">jackets</option>
            <option value="jumpers">jumpers</option>
            <option value="gilets">gilets</option>
            <option value="shoes">shoes</option>
            <option value="shorts">shorts</option>
            <option value="bags">bags</option>
            <option value="watches">watches</option>
            <option value="items">items (open-world)</option>
          </select>
        </label>
        <label>Brands (comma separated)<input name="brands" placeholder="Pampeano"></label>
        <label>Style / Search Phrase<input name="styleSearch" placeholder="polo belt"></label>
        <label>Sizes (or blank)<input name="sizes" placeholder="L or 90 cm"></label>
        <label>Measurement (e.g. collar=41 or waist=33,inseam=33 or length=85-95)<input name="measurement" placeholder="length=85-95"></label>
        <label>Budget GBP<input name="budget" type="number" value="80" min="10" max="5000"></label>
        <label>Hot Alert Price GBP<input name="maxAlertPrice" type="number" placeholder="45"></label>
        <label>Min Condition
          <select name="minCondition">
            <option value="very_good">Very good+</option>
            <option value="new_without_tags">New without tags+</option>
            <option value="new_with_tags">New with tags</option>
            <option value="good">Good+</option>
          </select>
        </label>
        <label>Min Seller Stars<input name="minSellerStars" type="number" step="0.1" value="4.5" min="0" max="5"></label>
        <label>Markets (comma separated)<input name="countries" value="uk" placeholder="uk, es, fr"></label>
        <label>Vision AI Triage
          <select name="vision"><option value="true">Enabled</option><option value="false">Off</option></select>
        </label>
        <div style="grid-column:1/-1;display:flex;justify-content:flex-end;margin-top:4px;">
          <button type="submit" class="btn primary" style="flex:0 0 auto;min-width:160px;">Save Watch</button>
        </div>
      </form>
    </div>
  </section>

  <section id="tab-search" class="hidden">
    <div class="panel">
      <strong style="display:block;margin-bottom:12px;">On-Demand Live Search</strong>
      <form id="form-search" class="form-grid">
        <label>Item Type
          <select name="kind">
            <option value="belts">belts</option>
            <option value="shirts">shirts</option>
            <option value="trousers">trousers</option>
            <option value="jackets">jackets</option>
            <option value="jumpers">jumpers</option>
            <option value="shoes">shoes</option>
            <option value="items">items (open-world)</option>
          </select>
        </label>
        <label>Brands<input name="brands" placeholder="Pampeano"></label>
        <label>Style Phrase<input name="styleSearch" placeholder="polo belt"></label>
        <label>Measurement / Sizes<input name="measurement" placeholder="length=85-95 or collar=41"></label>
        <label>Budget GBP<input name="budget" type="number" value="80"></label>
        <label>Markets<input name="countries" value="uk"></label>
        <label>Vision AI
          <select name="vision"><option value="true">Enabled</option><option value="false">Off</option></select>
        </label>
        <div style="grid-column:1/-1;display:flex;justify-content:flex-end;">
          <button type="submit" class="btn primary" style="flex:0 0 auto;min-width:160px;">Search Vinted Live</button>
        </div>
      </form>
    </div>
    <div id="search-results" class="grid"></div>
  </section>
</main>
<div id="toast" class="toast hidden"></div>

<script>
const state = { feed: [], watches: [], sellers: [], filter: "all", token: localStorage.getItem("scout_token") || "" };
const esc = (s) => String(s ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg; el.classList.remove("hidden");
  clearTimeout(window._t); window._t = setTimeout(() => el.classList.add("hidden"), 3200);
}
async function apiCall(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers.Authorization = "Bearer " + state.token;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    toast("API token required - click API Token at top right");
    throw new Error("Unauthorized");
  }
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function buildProfileFromForm(fd) {
  const kind = fd.get("kind");
  const brands = String(fd.get("brands") || "").trim();
  const sizes = String(fd.get("sizes") || "").trim();
  const meas = String(fd.get("measurement") || "").trim();
  const styleSearch = String(fd.get("styleSearch") || "").trim();
  const countries = String(fd.get("countries") || "uk").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  const profile = {
    wants: { [kind]: 1 },
    department: "men",
    budget: Number(fd.get("budget") || 80),
    minCondition: fd.get("minCondition") || "very_good",
    minSellerStars: Number(fd.get("minSellerStars") ?? 4.5),
    countries,
    vision: fd.get("vision") === "true",
  };
  if (brands) profile.brands = brands;
  if (styleSearch) profile.styleByKind = { [kind]: { search: styleSearch } };
  const fit = {};
  if (meas) {
    for (const part of meas.split(",")) {
      const [k, v] = part.split("=").map(s => s.trim().toLowerCase());
      if (!v) continue;
      const range = v.includes("-") ? v.split("-").map(Number) : Number(v);
      if (k === "collar") fit.collarCm = Array.isArray(range) ? range[0] : range;
      else if (k === "waist") fit.waistIn = range;
      else if (k === "inseam") fit.inseamIn = range;
      else if (k === "length") fit.lengthCm = range;
      else if (k === "p2p" || k === "pit") fit.pitToPitCm = range;
    }
  }
  if (sizes) fit.sizes = sizes;
  if (Object.keys(fit).length) profile.fitByKind = { [kind]: fit };
  else if (!["bags","scarves","watches","accessories","items"].includes(kind)) profile.strictFit = false;
  return profile;
}

function renderCard(item, allowActions = true) {
  const photos = (item.photoUrls && item.photoUrls.length ? item.photoUrls : item.photoUrl ? [item.photoUrl] : []);
  const v = item.vision;
  const vBadge = v && v.status === "passed" ? '<span class="badge vision">Vision Verified</span>'
    : v && v.status === "flagged" ? '<span class="badge hot">Vision Note</span>' : "";
  const hotBadge = item.isHot ? '<span class="badge hot">HOT DEAL</span>' : "";
  const dropBadge = item.priceDropAmount ? '<span class="badge hot">-' + esc("£" + item.priceDropAmount) + ' DROP</span>' : "";
  const visionText = v && v.status !== "skipped" && v.styleSummary
    ? '<div class="vision-box"><strong>Vision AI:</strong> ' + esc(v.styleSummary) +
      (v.visibleLabelSize ? ' &middot; Label: <strong>' + esc(v.visibleLabelSize) + '</strong>' : '') +
      (v.hasMonogramOrInitials ? ' &middot; Monogram detected' : '') + '</div>'
    : "";
  const saving = item.belowMedian > 0
    ? '<div class="save-note">£' + Number(item.belowMedian).toFixed(2) + ' below ' + (item.soldCount >= 3 ? 'sold' : 'ask') + ' median</div>'
    : "";
  const actions = allowActions && item.watch
    ? '<button class="btn ' + (item.saved ? 'saved' : '') + '" onclick="feedAct(\\'' + esc(item.watch) + '\\',\\'' + esc(item.id) + '\\',\\'' + (item.saved ? 'unsave' : 'save') + '\\')">' + (item.saved ? 'Saved' : 'Save') + '</button>' +
      '<button class="btn danger" onclick="feedAct(\\'' + esc(item.watch) + '\\',\\'' + esc(item.id) + '\\',\\'dismiss\\')">Dismiss</button>'
    : "";
  return '<article class="card">' +
    '<div class="gallery">' + (photos.length ? photos.map(u => '<img src="' + esc(u) + '" loading="lazy" onclick="window.open(\\'' + esc(u) + '\\',\\'_blank\\')">').join("") : '<div class="empty" style="width:100%">No photos</div>') + '</div>' +
    '<div class="body">' +
      '<div class="badges">' + hotBadge + dropBadge + vBadge +
        '<span class="badge cond">' + esc(item.condition || "Listed") + '</span>' +
        (item.size ? '<span class="badge">' + esc(item.size) + '</span>' : '') +
        (item.watch ? '<span class="badge">' + esc(item.watch) + '</span>' : '') +
      '</div>' +
      '<div class="title">' + esc((item.brand ? item.brand + " · " : "") + item.title) + '</div>' +
      '<div class="sub">Seller: ' + esc(item.sellerName || "verified") + ' (' + esc(item.sellerStars ?? "?") + '★ / ' + esc(item.sellerReviews ?? "?") + ')' +
        (item.favouriteCount ? ' &middot; ' + esc(item.favouriteCount) + ' favs' : '') + '</div>' +
      visionText +
      '<div class="price-row"><div><span class="price">£' + Number(item.price).toFixed(2) + '</span> <span class="deliv">est £' + Number(item.estimatedDelivered || item.price).toFixed(2) + ' del</span></div>' + saving + '</div>' +
      '<div class="actions"><a class="btn primary" href="' + esc(item.url) + '" target="_blank" rel="noopener">Open Vinted</a>' + actions + '</div>' +
    '</div></article>';
}

function renderFeed() {
  const filters = document.getElementById("feed-filters");
  const names = [...new Set(state.watches.map(w => w.name))];
  const chips = [
    ["all", "All (" + state.feed.length + ")"],
    ["hot", "Hot Only (" + state.feed.filter(i => i.isHot).length + ")"],
    ["saved", "Saved (" + state.feed.filter(i => i.saved).length + ")"],
    ...names.map(n => ["w:" + n, n]),
  ];
  filters.innerHTML = chips.map(([id, label]) =>
    '<button class="chip ' + (state.filter === id ? 'active' : '') + '" onclick="setFilter(\\'' + esc(id) + '\\')">' + esc(label) + '</button>'
  ).join("");
  const shown = state.feed.filter(i => {
    if (state.filter === "hot") return i.isHot;
    if (state.filter === "saved") return i.saved;
    if (state.filter.startsWith("w:")) return i.watch === state.filter.slice(2);
    return true;
  });
  const grid = document.getElementById("feed-grid");
  grid.innerHTML = shown.length
    ? shown.map(i => renderCard(i, true)).join("")
    : '<div class="empty" style="grid-column:1/-1">No drops yet for this filter. Go to Watches and tap Poll All Now.</div>';
}

function renderWatches() {
  const el = document.getElementById("watches-list");
  el.innerHTML = state.watches.length ? state.watches.map(w =>
    '<div class="watch-row">' +
      '<div><strong>' + esc(w.name) + '</strong>' +
      '<div class="sub">Seen ' + esc(w.seenCount) + ' &middot; Ask median £' + esc(w.marketMedian ?? "?") +
        (w.soldCount ? ' &middot; Sold median £' + esc(w.soldMedian ?? "?") + ' (' + esc(w.soldCount) + ' sold)' : '') +
        (w.maxAlertPrice ? ' &middot; Hot <= £' + esc(w.maxAlertPrice) : '') +
        ' &middot; Last polled: ' + esc(w.lastPolledAt ? new Date(w.lastPolledAt).toLocaleString() : "never") + '</div></div>' +
      '<div style="display:flex;gap:8px;">' +
        '<button class="btn primary" style="flex:0 0 auto" onclick="pollOne(\\'' + esc(w.name) + '\\', this)">Poll Now</button>' +
        '<button class="btn danger" style="flex:0 0 auto" onclick="delWatch(\\'' + esc(w.name) + '\\')">Delete</button>' +
      '</div></div>'
  ).join("") : '<div class="empty">No watches configured yet. Add one below.</div>';
}

function renderSellers() {
  const el = document.getElementById("sellers-saved");
  el.innerHTML = state.sellers.length ? state.sellers.map(s =>
    '<div class="watch-row">' +
      '<div><strong>' + esc(s.username || s.id) + '</strong> ' +
        (s.isPro ? '<span class="badge vision">Pro</span> ' : '') +
        (s.canBundle ? '<span class="badge cond">Bundles</span> ' : '') +
        (s.bundleDiscount ? '<span class="badge hot">Bundle % Off</span>' : '') +
      '<div class="sub">' + esc(s.stars ?? "?") + '★ (' + esc(s.reviews) + ' reviews) &middot; ' + esc(s.itemCount) + ' active items' +
        (s.note ? ' &middot; ' + esc(s.note) : '') + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
        '<button class="btn primary" style="flex:0 0 auto" onclick="mineSeller(\\'' + esc(s.id) + '\\', \\'' + esc(s.username || s.id) + '\\', this)">Mine My Sizes</button>' +
        '<a class="btn" style="flex:0 0 auto" href="' + esc(s.profileUrl) + '" target="_blank" rel="noopener">Open</a>' +
        '<button class="btn danger" style="flex:0 0 auto" onclick="delSeller(\\'' + esc(s.id) + '\\')">Remove</button>' +
      '</div></div>'
  ).join("") : '<div class="empty" style="padding:18px 0">No saved profiles yet. Paste a Vinted member URL below or run Discover.</div>';
}

async function refresh() {
  try {
    const [data, sellerData] = await Promise.all([apiCall("/v1/feed"), apiCall("/v1/sellers").catch(() => ({ sellers: [] }))]);
    state.feed = data.items || [];
    state.watches = data.watches || [];
    state.sellers = sellerData.sellers || [];
    const pv = document.getElementById("pill-vision");
    pv.textContent = data.visionEnabled ? "Vision AI: " + data.visionProvider : "Vision AI: off";
    pv.className = "pill" + (data.visionEnabled ? " ok" : "");
    document.getElementById("pill-watches").textContent = state.watches.length + " watches · " + state.sellers.length + " profiles";
    const pt = document.getElementById("pill-tg");
    pt.textContent = data.telegramEnabled ? "Telegram: live" : "Telegram: off";
    pt.className = "pill" + (data.telegramEnabled ? " ok" : "");
    renderFeed();
    renderSellers();
    renderWatches();
  } catch (e) {
    console.error(e);
  }
}

window.setFilter = (f) => { state.filter = f; renderFeed(); };
window.feedAct = async (watch, id, action) => {
  try {
    await apiCall("/v1/feed/feedback", { method: "POST", body: JSON.stringify({ watch, id, action }) });
    toast(action === "dismiss" ? "Dismissed" : action === "save" ? "Saved" : "Removed from saved");
    await refresh();
  } catch (e) { toast(e.message); }
};
window.pollOne = async (name, btn) => {
  if (btn) btn.disabled = true;
  toast("Polling " + name + " live...");
  try {
    const res = await apiCall("/v1/watches/" + encodeURIComponent(name) + "/poll", { method: "POST", body: "{}" });
    toast(name + ": scanned " + res.scanned + ", " + (res.baseline ? res.baselineTop.length + " baseline deals" : res.newDrops.length + " new drops"));
    await refresh();
  } catch (e) { toast(e.message); }
  finally { if (btn) btn.disabled = false; }
};
window.delWatch = async (name) => {
  try {
    await apiCall("/v1/watches/" + encodeURIComponent(name), { method: "DELETE" });
    toast("Removed " + name);
    await refresh();
  } catch (e) { toast(e.message); }
};

window.delSeller = async (id) => {
  try {
    await apiCall("/v1/sellers/" + encodeURIComponent(id), { method: "DELETE" });
    toast("Removed profile");
    await refresh();
  } catch (e) { toast(e.message); }
};
window.saveProfileQuick = async (url, note) => {
  try {
    await apiCall("/v1/sellers", { method: "POST", body: JSON.stringify({ url, note }) });
    toast("Saved solid profile");
    await refresh();
  } catch (e) { toast(e.message); }
};
window.mineSeller = async (id, label, btn) => {
  if (btn) btn.disabled = true;
  toast("Mining " + label + " wardrobe for your sizes (16.5\\", W33 L33, L)...");
  try {
    const myProfile = {
      wants: { jackets: 2, shirts: 2, trousers: 1 },
      department: "men",
      fitByKind: {
        jackets: { sizes: ["L", "M"] },
        shirts: { collarCm: 41 },
        trousers: { waistIn: 33, inseamIn: [32, 34] },
      },
      minCondition: "good",
      budget: 180,
      strictFit: false,
      vision: false,
    };
    const res = await apiCall("/v1/sellers/" + encodeURIComponent(id) + "/mine", {
      method: "POST",
      body: JSON.stringify({ profile: myProfile, maxPages: 3 }),
    });
    const box = document.getElementById("seller-mine-box");
    box.classList.remove("hidden");
    const b = res.bundle;
    document.getElementById("seller-mine-header").innerHTML =
      '<strong>' + esc(res.seller.username) + ' Single-Parcel Bundle</strong>' +
      '<div class="sub">Scanned ' + esc(res.scannedItems) + ' items &middot; ' + esc(res.matchedStubs) + ' size matches &middot; ' +
      esc(b.items.length) + ' basket picks for <strong>£' + Number(b.estimatedTotal).toFixed(2) + '</strong> est. delivered ' +
      '(saves <strong style="color:#6ee7b7">£' + Number(b.totalSaved).toFixed(2) + '</strong> in postage/discounts vs separate sellers)</div>';
    document.getElementById("seller-mine-grid").innerHTML = res.items.length
      ? res.items.map(i => renderCard(i, false)).join("")
      : '<div class="empty" style="grid-column:1/-1">No items matched your exact sizes in the newest ' + esc(res.scannedItems) + ' listings.</div>';
    box.scrollIntoView({ behavior: "smooth" });
  } catch (e) { toast(e.message); }
  finally { if (btn) btn.disabled = false; }
};

document.querySelectorAll(".tab").forEach(btn => btn.onclick = () => {
  document.querySelectorAll(".tab").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  ["feed","sellers","watches","search"].forEach(t => document.getElementById("tab-" + t).classList.toggle("hidden", t !== btn.dataset.tab));
});
document.getElementById("form-save-seller").onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  await window.saveProfileQuick(fd.get("url"), fd.get("note"));
  e.target.reset();
};
document.getElementById("form-discover-sellers").onsubmit = async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true; toast("Scanning Vinted UK for high-trust multi-item profiles...");
  try {
    const fd = new FormData(e.target);
    const profile = buildProfileFromForm(fd);
    const res = await apiCall("/v1/sellers/discover", {
      method: "POST",
      body: JSON.stringify({
        profile,
        minReviews: Number(fd.get("minReviews") || 30),
        minStars: Number(fd.get("minStars") || 4.8),
      }),
    });
    const out = document.getElementById("sellers-discovered");
    out.innerHTML = res.sellers.length ? res.sellers.map(s =>
      '<div class="watch-row">' +
        '<div><strong>' + esc(s.username) + '</strong> ' +
          (s.isPro ? '<span class="badge vision">Pro</span> ' : '') +
          '<span class="badge cond">' + esc(s.matchingItems) + ' matching items</span> ' +
          (s.estimatedBundlePostageSaved > 0 ? '<span class="badge hot">Save £' + Number(s.estimatedBundlePostageSaved).toFixed(2) + ' postage</span>' : '') +
        '<div class="sub">' + esc(s.stars) + '★ (' + esc(s.reviews) + ' reviews) &middot; ' + esc(s.itemCount) + ' total items &middot; Avg £' + esc(s.avgMatchPrice) + ' &middot; Brands: ' + esc(s.matchingBrands.join(", ")) + '</div></div>' +
        '<div style="display:flex;gap:8px;">' +
          '<button class="btn primary" style="flex:0 0 auto" onclick="saveProfileQuick(\\'' + esc(s.profileUrl) + '\\', \\'' + esc(s.matchingBrands.slice(0,2).join(", ")) + '\\')">Save</button>' +
          '<button class="btn" style="flex:0 0 auto" onclick="mineSeller(\\'' + esc(s.id) + '\\', \\'' + esc(s.username) + '\\', this)">Mine</button>' +
          '<a class="btn" style="flex:0 0 auto" href="' + esc(s.profileUrl) + '" target="_blank" rel="noopener">Open</a>' +
        '</div></div>'
    ).join("") : '<div class="empty">No matching 4.8★+ profiles found for that query. Try broader brands or lower min reviews.</div>';
    toast("Found " + res.sellers.length + " solid profile(s) from " + res.scannedListings + " listings");
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; }
};
document.getElementById("btn-token").onclick = () => {
  const t = prompt("Enter API bearer token (leave blank to clear):", state.token);
  if (t !== null) { state.token = t.trim(); localStorage.setItem("scout_token", state.token); refresh(); }
};
document.getElementById("btn-poll-all").onclick = async (e) => {
  e.target.disabled = true;
  for (const w of state.watches) await window.pollOne(w.name);
  e.target.disabled = false;
};
document.getElementById("form-watch").onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const name = String(fd.get("name")).trim().toLowerCase();
  const maxAlertPrice = fd.get("maxAlertPrice") ? Number(fd.get("maxAlertPrice")) : null;
  try {
    await apiCall("/v1/watches", { method: "POST", body: JSON.stringify({ name, profile: buildProfileFromForm(fd), maxAlertPrice }) });
    toast("Saved watch " + name);
    e.target.reset();
    await refresh();
  } catch (err) { toast(err.message); }
};
document.getElementById("form-search").onsubmit = async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true; toast("Searching Vinted live...");
  try {
    const res = await apiCall("/v1/search", { method: "POST", body: JSON.stringify({ profile: buildProfileFromForm(new FormData(e.target)) }) });
    const items = res.items && res.items.length ? res.items : (res.basket?.items || []);
    document.getElementById("search-results").innerHTML = items.length
      ? items.map(i => renderCard(i, false)).join("")
      : '<div class="empty" style="grid-column:1/-1">No matching listings found within your filters.</div>';
    toast("Found " + items.length + " verified listing(s)");
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; }
};
refresh();
</script>
</body></html>`;
}
