import defaultProducts from "../config/products.json";
import { recommendFeed, productDetails, freightQuote } from "./services/aliexpress.js";
import { makeAuthorizeUrl, hashState, exchangeCodeAndStore, getStoredTokenStatus } from "./services/aliexpress-auth.js";
import { connectCjAndStore, getCjStatus, getStoredCjAccessToken } from "./services/cj-auth.js";

/**
 * GenZ Dropship Engine
 * Product landing pages + token-protected admin API.
 *
 * Required Cloudflare bindings:
 * - DB: Cloudflare D1 database binding used to persist the editable catalogue.
 * - ADMIN_TOKEN: Worker secret used by the admin API.
 *
 * AliExpress API operations remain disabled until exact current API docs,
 * app scopes, authorization and signing requirements are confirmed.
 */


export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return html(homePage());
    }

    if (request.method === "GET" && url.pathname === "/admin") {
      return html(adminPage());
    }

    if (request.method === "GET" && url.pathname.startsWith("/p/")) {
      const slug = decodeURIComponent(url.pathname.slice(3));
      const products = await loadProducts(env);
      const product = products.find((item) => item.slug === slug && item.active);
      return product ? html(productPage(product)) : html(notFoundPage(), 404);
    }

    if (url.pathname === "/api/catalog" && request.method === "GET") {
      const products = await loadProducts(env);
      return json({ ok: true, products: products.filter((item) => item.active) });
    }

    if (url.pathname === "/api/admin/products") {
      if (!authorized(request, env)) {
        return json({ ok: false, error: "Unauthorized" }, 401);
      }
      if (!env.DB) {
        return json({
          ok: false,
          error: "Product database is not configured. Create a Cloudflare D1 database and bind it to this Worker as DB."
        }, 503);
      }

      if (request.method === "GET") {
        return json({ ok: true, products: await loadProducts(env) });
      }

      if (request.method === "PUT") {
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false, error: "Request body must be valid JSON." }, 400);
        }
        const validation = validateProducts(body?.products);
        if (!validation.ok) return json(validation, 400);
        await saveProducts(env.DB, validation.products);
        return json({ ok: true, count: validation.products.length, products: validation.products });
      }

      return json({ ok: false, error: "Method not allowed" }, 405);
    }

    if (url.pathname.startsWith("/api/admin/cj/")) {
      if (!authorized(request, env)) return json({ ok: false, error: "Unauthorized" }, 401);
      if (request.method === "GET" && url.pathname === "/api/admin/cj/status") {
        const status = await getCjStatus(env);
        return json({ ok: true, ...status, credentials: { apiKey: Boolean(env.CJ_API_KEY), encryptionKey: Boolean(env.CJ_TOKEN_ENCRYPTION_KEY) } });
      }
      if (request.method === "POST" && url.pathname === "/api/admin/cj/products/search") {
        let body;
        try { body = await request.json(); } catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }
        const keyword = String(body.keyword || "").trim().slice(0, 200);
        if (!keyword) return json({ ok: false, error: "Enter a product search keyword." }, 400);
        const page = Math.max(1, Math.min(1000, Number.parseInt(body.page, 10) || 1));
        const size = Math.max(1, Math.min(30, Number.parseInt(body.size, 10) || 10));
        const requestedCountry = String(body.countryCode || "").trim().toUpperCase();
        const countryCode = /^[A-Z]{2}$/.test(requestedCountry) ? requestedCountry : "";
        try {
          const accessToken = await getStoredCjAccessToken(env);
          const query = new URLSearchParams({ keyWord: keyword, page: String(page), size: String(size), features: "enable_category" });
          if (countryCode) query.set("countryCode", countryCode);
          const upstream = await fetch("https://developers.cjdropshipping.com/api2.0/v1/product/listV2?" + query.toString(), {
            method: "GET",
            headers: { "CJ-Access-Token": accessToken, "accept": "application/json" }
          });
          const raw = await upstream.text();
          let payload;
          try { payload = JSON.parse(raw); } catch { throw new Error("CJ product search returned non-JSON (HTTP " + upstream.status + ")."); }
          if (!upstream.ok || Number(payload.code) !== 200 || payload.result !== true) {
            throw new Error("CJ product search failed: " + String(payload.message || "Unknown CJ error") + " (code " + String(payload.code ?? "unknown") + ", request " + String(payload.requestId || "n/a") + ").");
          }
          const groups = Array.isArray(payload.data?.content) ? payload.data.content : [];
          const products = groups.flatMap(group => Array.isArray(group.productList) ? group.productList : []);
          return json({ ok: true, keyword, countryCode, page, size, totalRecords: Number(payload.data?.totalRecords || 0), totalPages: Number(payload.data?.totalPages || 0), products, requestId: String(payload.requestId || "") });
        } catch (error) {
          return json({ ok: false, error: String(error?.message || "CJ product search failed").slice(0, 350) }, 502);
        }
      }
      if (request.method === "POST" && url.pathname === "/api/admin/cj/connect") {
        try {
          const result = await connectCjAndStore(env);
          return json({ ok: true, ...result });
        } catch (error) {
          return json({ ok: false, error: String(error?.message || "CJ authentication failed").slice(0, 300) }, 502);
        }
      }
      return json({ ok: false, error: "CJ endpoint not found" }, 404);
    }

    if (url.pathname.startsWith("/api/admin/aliexpress/")) {
      if (!authorized(request, env)) return json({ ok: false, error: "Unauthorized" }, 401);
      if (request.method === "GET" && url.pathname === "/api/admin/aliexpress/status") {
        const tokenStatus = await getStoredTokenStatus(env);
        return json({
          ok: true,
          configured: tokenStatus.connected,
          connected: tokenStatus.connected,
          credentials: {
            appKey: Boolean(env.ALIEXPRESS_APP_KEY),
            appSecret: Boolean(env.ALIEXPRESS_APP_SECRET),
            encryptionKey: Boolean(env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY)
          },
          token: tokenStatus,
          requiredSecrets: ["ALIEXPRESS_APP_KEY", "ALIEXPRESS_APP_SECRET", "ALIEXPRESS_TOKEN_ENCRYPTION_KEY"]
        });
      }
      if (request.method === "GET" && url.pathname === "/api/admin/aliexpress/connect") {
        if (!env.DB) return json({ ok: false, error: "D1 binding DB is not configured." }, 503);
        if (!env.ALIEXPRESS_APP_KEY || !env.ALIEXPRESS_APP_SECRET || !env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY) {
          return json({ ok: false, error: "Configure ALIEXPRESS_APP_KEY, ALIEXPRESS_APP_SECRET and ALIEXPRESS_TOKEN_ENCRYPTION_KEY Worker secrets first." }, 503);
        }
        const stateBytes = crypto.getRandomValues(new Uint8Array(32));
        const state = btoa(String.fromCharCode(...stateBytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
        const stateHash = await hashState(state);
        const now = Math.floor(Date.now() / 1000);
        await env.DB.prepare("DELETE FROM aliexpress_oauth_states WHERE expires_at <= ?").bind(now).run();
        await env.DB.prepare("INSERT INTO aliexpress_oauth_states (state_hash, expires_at, created_at) VALUES (?, ?, ?)").bind(stateHash, now + 600, new Date().toISOString()).run();
        const redirectUri = new URL("/aliexpress/callback", url.origin).toString();
        return json({ ok: true, authorizeUrl: makeAuthorizeUrl(env.ALIEXPRESS_APP_KEY, redirectUri, state) });
      }
      if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
      let body;
      try { body = await request.json(); }
      catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }
      try {
        if (url.pathname === "/api/admin/aliexpress/feed") {
          const result = await recommendFeed(env, body);
          return json({ ok: true, ...result });
        }
        if (url.pathname === "/api/admin/aliexpress/product") {
          const result = await productDetails(env, body.productId, body);
          return json({ ok: true, ...result });
        }
        if (url.pathname === "/api/admin/aliexpress/freight") {
          const result = await freightQuote(env, body);
          return json({ ok: true, ...result });
        }
        if (url.pathname === "/api/admin/aliexpress/save") {
          if (!env.DB) return json({ ok: false, error: "D1 database binding DB is not configured." }, 503);
          const p = body.product;
          if (!p || !/^\\d{5,25}$/.test(String(p.productId || "")) || !String(p.title || "").trim()) {
            return json({ ok: false, error: "A valid AliExpress product ID and title are required." }, 400);
          }
          await env.DB.prepare(
            "INSERT INTO supplier_products (product_id,title,product_url,main_image_url,supplier_shop_url,supplier_id,sale_price,sale_currency,evaluation_rate,latest_volume,ship_to_days,category,source_json,retrieved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET title=excluded.title,product_url=excluded.product_url,main_image_url=excluded.main_image_url,supplier_shop_url=excluded.supplier_shop_url,supplier_id=excluded.supplier_id,sale_price=excluded.sale_price,sale_currency=excluded.sale_currency,evaluation_rate=excluded.evaluation_rate,latest_volume=excluded.latest_volume,ship_to_days=excluded.ship_to_days,category=excluded.category,source_json=excluded.source_json,retrieved_at=excluded.retrieved_at"
          ).bind(
            String(p.productId), String(p.title).slice(0,500), String(p.productUrl || ""),
            String(p.mainImage || ""), String(p.shopUrl || ""), String(p.sellerId || ""),
            String(p.salePrice || ""), String(p.saleCurrency || ""), String(p.evaluationRate || ""),
            Number.isFinite(Number(p.latestVolume)) ? Number(p.latestVolume) : null,
            String(p.shipToDays || ""), String(p.category || ""), JSON.stringify(p), new Date().toISOString()
          ).run();
          return json({ ok: true, saved: true, productId: String(p.productId) });
        }

        return json({ ok: false, error: "AliExpress endpoint not found" }, 404);
      } catch (error) {
        return json({ ok: false, error: String(error?.message || "AliExpress request failed") }, 502);
      }
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        ok: true,
        service: "genz-dropship-engine",
        version: "0.3.0",
        productStorage: env.DB ? "d1_configured" : "not_configured",
        adminToken: env.ADMIN_TOKEN ? "configured" : "not_configured",
        callbackPath: "/aliexpress/callback"
      });
    }

    if (request.method === "GET" && url.pathname === "/aliexpress/callback") {
      const providerError = url.searchParams.get("error_description") || url.searchParams.get("error");
      if (providerError) return html(callbackPage({ error: "AliExpress authorization was not completed: " + providerError.slice(0, 240) }), 400);
      const code = url.searchParams.get("code") || url.searchParams.get("auth_code") || url.searchParams.get("authorization_code");
      const state = url.searchParams.get("state");
      if (!code || !state) return html(callbackPage({ error: "Callback is missing the authorization code or state. Start again from the admin dashboard." }), 400);
      if (!env.DB) return html(callbackPage({ error: "D1 database binding DB is not configured." }), 503);
      try {
        const stateHash = await hashState(state);
        const now = Math.floor(Date.now() / 1000);
        const saved = await env.DB.prepare("SELECT state_hash FROM aliexpress_oauth_states WHERE state_hash = ? AND expires_at > ?").bind(stateHash, now).first();
        if (!saved) return html(callbackPage({ error: "Authorization state is invalid, expired or already used. Return to Admin and connect again." }), 400);
        await env.DB.prepare("DELETE FROM aliexpress_oauth_states WHERE state_hash = ?").bind(stateHash).run();
        const result = await exchangeCodeAndStore(env, code);
        return html(callbackPage({ success: true, account: result.account, sellerId: result.sellerId, expiresIn: result.accessExpiresIn }));
      } catch (error) {
        return html(callbackPage({ error: String(error?.message || "AliExpress token exchange failed").slice(0, 320) }), 502);
      }
    }

    return json({ ok: false, error: "Not found" }, 404);
  }
};

async function loadProducts(env) {
  if (!env.DB) return defaultProducts;
  const result = await env.DB.prepare(
    "SELECT slug, title, subtitle, description, price, currency, image, active, button_text AS buttonText, supplier_id AS supplierId, supplier_sku AS supplierSku, supplier_cost AS supplierCost, supplier_currency AS supplierCurrency, supplier_warehouse AS supplierWarehouse, supplier_stock AS supplierStock, supplier_product_url AS supplierProductUrl, updated_at AS updatedAt FROM products ORDER BY updated_at DESC"
  ).all();
  if (!result.success) throw new Error("Unable to read product catalogue from D1.");
  if (!result.results?.length) return defaultProducts;
  return result.results.map((row) => ({
    ...row,
    price: Number(row.price),
    active: Boolean(row.active)
  }));
}

async function saveProducts(db, products) {
  const statements = [
    db.prepare("DELETE FROM products")
  ];
  for (const p of products) {
    statements.push(db.prepare(
      "INSERT INTO products (slug, title, subtitle, description, price, currency, image, active, button_text, supplier_id, supplier_sku, supplier_cost, supplier_currency, supplier_warehouse, supplier_stock, supplier_product_url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      p.slug, p.title, p.subtitle, p.description, p.price, p.currency,
      p.image, p.active ? 1 : 0, p.buttonText, p.supplierId, p.supplierSku, p.supplierCost, p.supplierCurrency, p.supplierWarehouse, p.supplierStock, p.supplierProductUrl, p.updatedAt
    ));
  }
  const results = await db.batch(statements);
  if (results.some((result) => !result.success)) {
    throw new Error("Unable to save product catalogue to D1.");
  }
}

function authorized(request, env) {
  const expected = env.ADMIN_TOKEN;
  const supplied = request.headers.get("authorization") || "";
  if (!expected || !supplied.startsWith("Bearer ")) return false;
  const token = supplied.slice(7);
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  }
  return diff === 0;
}

function validateProducts(products) {
  if (!Array.isArray(products) || products.length > 200) {
    return { ok: false, error: "Products must be an array containing no more than 200 items." };
  }
  const seen = new Set();
  const clean = [];
  for (const item of products) {
    if (!item || typeof item !== "object") return { ok: false, error: "Each product must be an object." };
    const slug = String(item.slug || "").trim().toLowerCase();
    const title = String(item.title || "").trim();
    const price = Number(item.price);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return { ok: false, error: "Each product needs a valid URL slug." };
    if (seen.has(slug)) return { ok: false, error: "Product slugs must be unique." };
    if (!title || title.length > 120) return { ok: false, error: "Product title is required (maximum 120 characters)." };
    if (!Number.isFinite(price) || price < 0 || price > 100000) return { ok: false, error: "Enter a valid non-negative price." };
    seen.add(slug);
    clean.push({
      slug,
      title,
      subtitle: String(item.subtitle || "").slice(0, 180),
      description: String(item.description || "").slice(0, 3000),
      price: Number(price.toFixed(2)),
      currency: String(item.currency || "GBP").slice(0, 3).toUpperCase(),
      image: safeImageUrl(item.image),
      active: Boolean(item.active),
      buttonText: String(item.buttonText || "Coming soon").slice(0, 40),
      supplierId: String(item.supplierId || "").slice(0, 100),
      supplierSku: String(item.supplierSku || "").slice(0, 100),
      supplierCost: String(item.supplierCost || "").slice(0, 40),
      supplierCurrency: String(item.supplierCurrency || "").slice(0, 8),
      supplierWarehouse: String(item.supplierWarehouse || "").slice(0, 100),
      supplierStock: String(item.supplierStock || "").slice(0, 40),
      supplierProductUrl: safeImageUrl(item.supplierProductUrl),
      updatedAt: new Date().toISOString()
    });
  }
  return { ok: true, products: clean };
}

function safeImageUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return ["https:", "http:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function html(content, status = 200) {
  return new Response(content, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin"
    }
  });
}

const baseStyles = `
:root{color-scheme:dark;--bg:#0b1020;--panel:#141d33;--line:#2a3855;--muted:#9eabc2;--text:#f5f7ff;--purple:#a78bfa;--green:#4ade80;--red:#fca5a5}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 85% 0%,#292052 0,transparent 38%),var(--bg);color:var(--text);font:15px/1.55 Inter,system-ui,sans-serif}
a{color:#c4b5fd;text-decoration:none}a:hover{text-decoration:underline}.wrap{max-width:1120px;margin:auto;padding:26px 22px 60px}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:42px}.brand{font-weight:800;font-size:18px}.brand span{color:#c4b5fd}
.panel{background:#141d33;border:1px solid var(--line);border-radius:16px;padding:20px;margin:16px 0}
h1{font-size:clamp(30px,5vw,48px);line-height:1.1;letter-spacing:-.04em;margin:8px 0 12px}h2{font-size:19px;margin:0 0 14px}
.muted{color:var(--muted)}.eyebrow{color:#c4b5fd;text-transform:uppercase;letter-spacing:.14em;font-size:11px;font-weight:800}
button,.button{background:linear-gradient(120deg,#8b5cf6,#c026d3);color:white;border:0;border-radius:10px;padding:10px 15px;font-weight:750;cursor:pointer;display:inline-block}
button.secondary,.button.secondary{background:#25324c;border:1px solid #3b4b6b}button.danger{background:#7f1d1d}button:disabled{opacity:.5;cursor:not-allowed}
input,textarea,select{width:100%;background:#0d1528;color:var(--text);border:1px solid #34425f;border-radius:9px;padding:10px 11px;font:inherit}
label{display:block;font-size:12px;color:#c5cee0;margin:10px 0 5px}.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.between{justify-content:space-between}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.product{display:flex;gap:15px;align-items:flex-start}.thumb{width:92px;height:92px;object-fit:cover;border-radius:12px;background:#263451}.badge{font-size:11px;padding:4px 8px;border-radius:99px;background:#123324;color:#86efac}.badge.off{background:#382a18;color:#fcd34d}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:11px 8px;border-bottom:1px solid #2b3852;font-size:13px}th{color:#aab6cb}
.notice{padding:12px 14px;border-radius:10px;background:#211b3a;border:1px solid #51427a;color:#d9d2f5;font-size:13px}.error{color:#fca5a5}.success{color:#86efac}
@media(max-width:700px){.grid{grid-template-columns:1fr}.product{flex-direction:column}.thumb{width:100%;height:160px}header{align-items:flex-start}}
`;

function homePage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GenZ Dropship Engine</title><style>${baseStyles}
.hero{padding:26px 0 36px;max-width:760px}.gradient{background:linear-gradient(90deg,#c4b5fd,#f9a8d4);color:transparent;background-clip:text}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.card{padding:20px;background:#141d33;border:1px solid var(--line);border-radius:16px}.card p{color:var(--muted);font-size:13px}@media(max-width:700px){.cards{grid-template-columns:1fr}}
</style></head><body><main class="wrap"><header><div class="brand">✦ GenZ <span>Dropship Engine</span></div><nav><a href="/admin">Admin</a></nav></header><section class="hero"><div class="eyebrow">Product testing workspace</div><h1>Discover products.<br><span class="gradient">Test ideas faster.</span></h1><p class="muted">Manage product experiments, publish focused landing pages and prepare supplier integrations from one workspace.</p></section><section class="cards"><article class="card"><h2>🧭 Product research</h2><p>Compare product concepts before launching a campaign.</p></article><article class="card"><h2>🛍️ Supplier integration</h2><p>AliExpress integration is being prepared; live supplier data is not connected yet.</p></article><article class="card"><h2>🧪 Campaign experiments</h2><p>Manage multiple product pages from the admin dashboard.</p></article></section><section class="panel"><div class="row between"><h2>Active product pages</h2><a href="/admin">Manage products →</a></div><div id="products" class="grid"><p class="muted">Loading products…</p></div></section><footer class="muted">© 2026 GenZ Dropship Engine · <a href="/health">Worker health</a></footer></main><script>
fetch('/api/catalog').then(r=>r.json()).then(data=>{const root=document.getElementById('products');root.innerHTML='';if(!data.products?.length){root.innerHTML='<p class="muted">No active products published yet.</p>';return;}for(const p of data.products){const card=document.createElement('article');card.className='card';const title=document.createElement('h2');title.textContent=p.title;const desc=document.createElement('p');desc.textContent=p.subtitle||p.description||'';const price=document.createElement('strong');price.textContent=new Intl.NumberFormat(undefined,{style:'currency',currency:p.currency||'GBP'}).format(p.price);const link=document.createElement('a');link.href='/p/'+encodeURIComponent(p.slug);link.textContent='View product →';card.append(title,desc,price,document.createElement('br'),link);root.append(card);}}).catch(()=>{document.getElementById('products').textContent='Unable to load products.';});
</script></body></html>`;
}

function adminPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Product Admin · GenZ Dropship Engine</title><style>${baseStyles}
.toolbar{display:flex;gap:10px;flex-wrap:wrap}.toolbar button{white-space:nowrap}.formgrid{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.wide{grid-column:1/-1}.actions{display:flex;gap:8px;flex-wrap:wrap}.hidden{display:none!important}
@media(max-width:700px){.formgrid{grid-template-columns:1fr}.wide{grid-column:auto}}
</style></head><body><main class="wrap"><header><div class="brand">✦ GenZ <span>Product Admin</span></div><a href="/">← Public site</a></header><section class="panel" id="login"><h1>Admin access</h1><p class="muted">Enter the admin token configured in Cloudflare Worker Secrets.</p><label for="token">Admin token</label><input id="token" type="password" autocomplete="current-password" placeholder="ADMIN_TOKEN"><div class="row" style="margin-top:14px"><button id="loginBtn">Connect dashboard</button><span id="loginMsg" class="muted"></span></div></section><section id="dashboard" class="hidden"><div class="row between"><div><div class="eyebrow">Catalogue manager</div><h1>Products</h1><p class="muted">Add, edit, activate or deactivate product landing pages.</p></div><div class="toolbar"><button class="secondary" id="refresh">Refresh</button><button id="new">＋ Add product</button></div></div><div id="notice" class="notice">Connect to load your catalogue.</div><section class="panel" id="research"><div class="row between"><div><div class="eyebrow">Supplier discovery</div><h2>AliExpress product research</h2><p class="muted">Search the authorized dropshipper bestseller feed and save supplier candidates.</p></div><span id="aeStatus" class="badge off">Checking API access…</span></div><div class="formgrid"><div><label for="aeCountry">Destination country</label><select id="aeCountry"><option value="GB">United Kingdom</option></select></div><div><label for="aeCurrency">Target currency</label><select id="aeCurrency"><option>GBP</option></select></div><div><label for="aeFeed">Feed name</label><input id="aeFeed" value="DS bestseller"></div><div><label for="aeSort">Sort</label><select id="aeSort"><option value="volumeDesc">Best selling</option><option value="priceAsc">Price: low to high</option><option value="priceDesc">Price: high to low</option><option value="discountDesc">Discount</option><option value="DSRratingDesc">Seller rating</option></select></div><div class="wide"><label for="aeCategory">Category ID (optional)</label><input id="aeCategory" placeholder="Leave blank for general feed"></div></div><div class="row" style="margin-top:14px"><button id="aeConnect" class="secondary">Connect AliExpress</button><button id="aeSearch">Search AliExpress feed</button><span id="aeMessage" class="muted"></span></div><div class="row" style="margin-top:12px"><input id="aeTestProductId" inputmode="numeric" placeholder="Test product ID: 1005012148409995" style="max-width:340px"><button type="button" class="secondary" id="aeTestProduct">Test product details</button></div><div id="aeResults" class="grid" style="margin-top:16px"></div><pre id="aeDetail" class="notice hidden" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto"></pre></section><section class="panel" id="cjConnection"><div class="row between"><div><div class="eyebrow">Supplier connection</div><h2>CJdropshipping</h2><p class="muted">Connect your CJ API account and securely store its access token.</p></div><span id="cjStatus" class="badge off">Checking CJ…</span></div><div class="row"><button type="button" id="cjConnect">Test CJ API connection</button><span id="cjMessage" class="muted">API key configured. Authentication not yet tested.</span></div><pre id="cjDetail" class="notice hidden" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto"></pre></section><section class="panel" id="cjSearch"><div class="eyebrow">Product discovery</div><h2>Search CJ products</h2><p class="muted">Search CJ's catalogue and filter for products with UK inventory.</p><div class="row"><input id="cjKeyword" value="backpack" placeholder="e.g. polka dot backpack" style="max-width:360px"><select id="cjCountry" style="max-width:220px"><option value="GB">UK warehouse only</option><option value="">All warehouses</option></select><button type="button" id="cjSearchButton">Search CJ</button></div><div id="cjSearchMessage" class="muted" style="margin-top:10px"></div><div id="cjProducts" class="grid" style="margin-top:14px"></div></section><section class="panel"><div class="row between"><h2>Product catalogue</h2><span id="count" class="muted"></span></div><div style="overflow:auto"><table><thead><tr><th>Product</th><th>Price</th><th>Status</th><th>Page</th><th>Actions</th></tr></thead><tbody id="rows"></tbody></table></div></section><section class="panel hidden" id="editor"><div class="row between"><h2 id="formTitle">Add product</h2><button class="secondary" id="cancel">Close</button></div><form id="productForm"><div class="formgrid"><div><label for="slug">URL slug (unique)</label><input id="slug" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="korean-college-backpack"></div><div><label for="title">Product title</label><input id="title" required maxlength="120" placeholder="Korean College Backpack"></div><div><label for="price">Selling price</label><input id="price" required type="number" min="0" step="0.01" value="19.99"></div><div><label for="currency">Currency</label><select id="currency"><option>GBP</option><option>INR</option><option>USD</option><option>EUR</option></select></div><div class="wide"><label for="subtitle">Short subtitle</label><input id="subtitle" maxlength="180" placeholder="A clean everyday backpack for campus and beyond"></div><div class="wide"><label for="image">Image URL (optional)</label><input id="image" type="url" placeholder="https://…"></div><div class="wide"><label for="description">Product description</label><textarea id="description" rows="4" maxlength="3000"></textarea></div><div><label for="supplierId">CJ product ID</label><input id="supplierId" readonly></div><div><label for="supplierSku">CJ SKU</label><input id="supplierSku" readonly></div><div><label for="supplierCost">Supplier cost (USD)</label><input id="supplierCost" readonly></div><div><label for="supplierWarehouse">Warehouse filter</label><input id="supplierWarehouse" readonly></div><div><label for="supplierStock">Reported stock</label><input id="supplierStock" readonly></div><div class="wide"><label for="supplierProductUrl">CJ product URL</label><input id="supplierProductUrl" readonly></div><div><label for="buttonText">Call-to-action label</label><input id="buttonText" maxlength="40" value="Coming soon"></div><div><label for="active">Publication status</label><select id="active"><option value="false">Draft (not public)</option><option value="true">Active (publish page)</option></select></div></div><div class="actions" style="margin-top:18px"><button type="submit">Save product</button><button type="button" class="secondary" id="cancel2">Cancel</button></div></form></section></section></main><script>
let token='',products=[],editing=null;
const $=id=>document.getElementById(id);
function message(text,kind=''){const n=$('notice');n.textContent=text;n.className='notice '+kind;}
async function api(path,options={}){const response=await fetch(path,{...options,headers:{'content-type':'application/json','authorization':'Bearer '+token,...options.headers},cache:'no-store'});const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{throw new Error('Server returned a non-JSON response (HTTP '+response.status+'). Check the latest Worker deployment.');}if(!response.ok)throw new Error(data.error||('Request failed (HTTP '+response.status+').'));return data;}
async function connectDashboard(){const btn=$('loginBtn');const msg=$('loginMsg');token=$('token').value.trim();if(!token){msg.textContent='Enter your ADMIN_TOKEN.';return;}btn.disabled=true;btn.textContent='Connecting…';msg.textContent='Checking admin access and loading products from D1…';msg.className='muted';try{await load();$('login').classList.add('hidden');$('dashboard').classList.remove('hidden');checkAeStatus();checkCjStatus();}catch(e){console.error('GenZ admin login failed:',e);msg.textContent='Unable to open dashboard: '+String(e?.message||e);msg.className='error';token='';}finally{btn.disabled=false;btn.textContent='Connect dashboard';}}
$('loginBtn').addEventListener('click',connectDashboard);
$('token').addEventListener('keydown',e=>{if(e.key==='Enter')connectDashboard();});
async function load(){const data=await api('/api/admin/products');products=data.products||[];render();message('Catalogue loaded. Changes are saved to Cloudflare D1.','success');}
function render(){ $('count').textContent=products.length+' products';const body=$('rows');body.innerHTML='';if(!products.length){const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=5;td.textContent='No products yet. Add your first product.';tr.append(td);body.append(tr);return;}for(const p of products){const tr=document.createElement('tr');const name=document.createElement('td');name.textContent=p.title+' · '+p.slug;const price=document.createElement('td');price.textContent=new Intl.NumberFormat(undefined,{style:'currency',currency:p.currency||'GBP'}).format(p.price);const status=document.createElement('td');status.textContent=p.active?'Active':'Draft';status.className=p.active?'success':'muted';const page=document.createElement('td');if(p.active){const a=document.createElement('a');a.href='/p/'+encodeURIComponent(p.slug);a.target='_blank';a.textContent='Open';page.append(a);}else page.textContent='—';const actions=document.createElement('td');const edit=document.createElement('button');edit.className='secondary';edit.textContent='Edit';edit.addEventListener('click',()=>editProduct(p.slug));const toggle=document.createElement('button');toggle.className='secondary';toggle.textContent=p.active?'Unpublish':'Publish';toggle.addEventListener('click',()=>toggleProduct(p.slug));actions.append(edit,toggle);tr.append(name,price,status,page,actions);body.append(tr);}}
function openEditor(p=null){editing=p?.slug||null;$('formTitle').textContent=p?'Edit product':'Add product';$('slug').value=p?.slug||'';$('slug').disabled=Boolean(p);$('title').value=p?.title||'';$('price').value=p?.price??19.99;$('currency').value=p?.currency||'GBP';$('subtitle').value=p?.subtitle||'';$('image').value=p?.image||'';$('description').value=p?.description||'';$('buttonText').value=p?.buttonText||'Coming soon';$('supplierId').value=p?.supplierId||'';$('supplierSku').value=p?.supplierSku||'';$('supplierCost').value=p?.supplierCost||'';$('supplierWarehouse').value=p?.supplierWarehouse||'';$('supplierStock').value=p?.supplierStock||'';$('supplierProductUrl').value=p?.supplierProductUrl||'';$('active').value=String(Boolean(p?.active));$('editor').classList.remove('hidden');$('editor').scrollIntoView({behavior:'smooth'});}
function editProduct(slug){openEditor(products.find(p=>p.slug===slug));}
async function save(){try{await api('/api/admin/products',{method:'PUT',body:JSON.stringify({products})});await load();message('Product catalogue saved to D1.','success');}catch(e){message(e.message,'error');}}
async function toggleProduct(slug){products=products.map(p=>p.slug===slug?{...p,active:!p.active}:p);await save();}
$('new').addEventListener('click',()=>openEditor());$('refresh').addEventListener('click',()=>load().catch(e=>message(e.message,'error')));
$('cancel').addEventListener('click',()=>$('editor').classList.add('hidden'));$('cancel2').addEventListener('click',()=>$('editor').classList.add('hidden'));

// AliExpress research tools: all requests stay server-side; credentials never enter the browser.
// AliExpress OAuth connection. The browser receives only the authorization URL, never tokens.
$('aeConnect').addEventListener('click',async()=>{const btn=$('aeConnect');btn.disabled=true;btn.textContent='Preparing authorization…';$('aeMessage').textContent='Creating a secure one-time authorization request…';try{const data=await api('/api/admin/aliexpress/connect');if(!data.authorizeUrl)throw new Error('AliExpress did not return an authorization URL.');window.location.assign(data.authorizeUrl);}catch(e){$('aeMessage').textContent=e.message;btn.disabled=false;btn.textContent='Connect AliExpress';}});
async function aeRequest(path,body){return api(path,{method:'POST',body:JSON.stringify(body)});}
$('aeTestProduct').addEventListener('click',async()=>{const id=$('aeTestProductId').value.trim();if(!/^\\d{5,25}$/.test(id)){$('aeMessage').textContent='Enter a valid numeric AliExpress product ID.';return;}const btn=$('aeTestProduct');btn.disabled=true;$('aeMessage').textContent='Testing product details…';$('aeDetail').classList.add('hidden');try{const data=await aeRequest('/api/admin/aliexpress/product',{productId:id,country:'GB',currency:'GBP',language:'en_GB'});showAeDetail(data);$('aeMessage').textContent='Product detail API responded. Inspect the response below.';}catch(e){$('aeMessage').textContent=e.message;}finally{btn.disabled=false;}});
function renderCjProducts(products){const root=$('cjProducts');root.innerHTML='';if(!products.length){root.textContent='No matching CJ products found for this keyword and country filter.';return;}for(const p of products){const card=document.createElement('article');card.className='card';if(p.bigImage){const img=document.createElement('img');img.src=p.bigImage;img.alt=p.nameEn||'CJ product';img.loading='lazy';img.style.cssText='width:100%;height:180px;object-fit:contain;border-radius:10px;background:#fff';card.append(img);}const title=document.createElement('strong');title.textContent=p.nameEn||'Unnamed CJ product';const meta=document.createElement('p');meta.className='muted';meta.textContent='SKU: '+(p.sku||'—')+' · CJ ID: '+(p.id||'—');const price=document.createElement('p');price.textContent='CJ price: 
$('cjSearchButton').addEventListener('click',async()=>{const keyword=$('cjKeyword').value.trim();if(!keyword){$('cjSearchMessage').textContent='Enter a keyword first.';return;}const btn=$('cjSearchButton');btn.disabled=true;$('cjSearchMessage').textContent='Searching CJ catalogue…';$('cjProducts').innerHTML='';try{const data=await api('/api/admin/cj/products/search',{method:'POST',body:JSON.stringify({keyword,countryCode:$('cjCountry').value,page:1,size:12})});if(!data.ok)throw new Error(data.error||'CJ search failed');renderCjProducts(data.products||[]);$('cjSearchMessage').textContent=(data.products||[]).length+' products returned · '+data.totalRecords+' total matching records · '+(data.countryCode||'all warehouses')+'.';}catch(e){$('cjSearchMessage').textContent=e.message;}finally{btn.disabled=false;}});
async function checkCjStatus(){try{const s=await api('/api/admin/cj/status');$('cjStatus').textContent=s.connected?'CJ connected':'CJ not connected';$('cjStatus').className=s.connected?'badge':'badge off';$('cjMessage').textContent=s.connected?'CJ access token stored securely. Expires: '+new Date(s.accessTokenExpiresAt*1000).toLocaleString():(s.reason||'Click Test CJ API connection to authenticate.');}catch(e){$('cjStatus').textContent='Not checked';$('cjMessage').textContent=e.message;}}
$('cjConnect').addEventListener('click',async()=>{const btn=$('cjConnect');btn.disabled=true;btn.textContent='Connecting…';$('cjMessage').textContent='Requesting a CJ access token securely…';$('cjDetail').classList.add('hidden');try{const data=await api('/api/admin/cj/connect',{method:'POST',body:'{}'});if(!data.ok)throw new Error(data.error||'CJ authentication failed');$('cjStatus').textContent='CJ connected';$('cjStatus').className='badge';$('cjMessage').textContent='CJ access token encrypted and saved. Expires: '+new Date(data.accessTokenExpiresAt*1000).toLocaleString();$('cjDetail').textContent=JSON.stringify({ok:data.ok,connected:data.connected,openId:data.openId,accessTokenExpiresAt:data.accessTokenExpiresAt?new Date(data.accessTokenExpiresAt*1000).toISOString():null,refreshTokenExpiresAt:data.refreshTokenExpiresAt?new Date(data.refreshTokenExpiresAt*1000).toISOString():null,requestId:data.requestId},null,2);$('cjDetail').classList.remove('hidden');}catch(e){$('cjMessage').textContent=e.message;}finally{btn.disabled=false;btn.textContent='Test CJ API connection';}});
async function checkAeStatus(){try{const s=await api('/api/admin/aliexpress/status');$('aeStatus').textContent=s.connected?'AliExpress connected':'Authorization required';$('aeStatus').className=s.connected?'badge':'badge off';$('aeMessage').textContent=s.connected?'Seller authorization stored securely. Access token expiry: '+new Date(s.token.accessExpiresAt*1000).toLocaleString():(s.token?.reason||'Connect your AliExpress account to enable product research.');}catch(e){$('aeStatus').textContent='Not checked';$('aeMessage').textContent=e.message;}}
function showAeDetail(data){const box=$('aeDetail');box.textContent=JSON.stringify(data,null,2);box.classList.remove('hidden');}
$('aeSearch').addEventListener('click',async()=>{const btn=$('aeSearch');btn.disabled=true;$('aeMessage').textContent='Requesting AliExpress recommendation feed…';$('aeResults').innerHTML='';$('aeDetail').classList.add('hidden');try{const data=await aeRequest('/api/admin/aliexpress/feed',{country:$('aeCountry').value,currency:$('aeCurrency').value,feedName:$('aeFeed').value.trim(),sort:$('aeSort').value,categoryId:$('aeCategory').value.trim(),pageSize:20,pageNo:1});const results=data.products||[];$('aeMessage').textContent=results.length+' products returned · '+(data.totalRecords||0)+' total records';if(!results.length){$('aeResults').textContent='No products returned. Raw AliExpress response is shown below for diagnosis.';showAeDetail(data.raw||data);}for(const p of results){const card=document.createElement('article');card.className='card';const img=document.createElement('img');img.className='thumb';img.alt='';img.src=p.mainImage||'';const title=document.createElement('h3');title.textContent=p.title||('Product '+p.productId);const price=document.createElement('p');price.textContent=(p.salePrice||'Price unavailable')+' '+(p.saleCurrency||'');const meta=document.createElement('p');meta.className='muted';meta.textContent='Sales: '+(p.latestVolume??'—')+' · Rating: '+(p.evaluationRate||'—')+' · Ship-to days: '+(p.shipToDays||'—');const actions=document.createElement('div');actions.className='actions';const details=document.createElement('button');details.className='secondary';details.textContent='Get details';details.addEventListener('click',async()=>{try{const d=await aeRequest('/api/admin/aliexpress/product',{productId:p.productId,country:'GB',currency:'GBP'});showAeDetail(d);}catch(e){$('aeMessage').textContent=e.message;}});const freight=document.createElement('button');freight.className='secondary';freight.textContent='Check UK shipping';freight.addEventListener('click',async()=>{try{const d=await aeRequest('/api/admin/aliexpress/freight',{productId:p.productId,country:'GB',shipFrom:'CN',quantity:1,price:p.salePrice,priceCurrency:p.saleCurrency});showAeDetail(d);}catch(e){$('aeMessage').textContent=e.message;}});const save=document.createElement('button');save.textContent='Save research';save.addEventListener('click',async()=>{try{await aeRequest('/api/admin/aliexpress/save',{product:p});save.textContent='Saved';save.disabled=true;}catch(e){$('aeMessage').textContent=e.message;}});actions.append(details,freight,save);card.append(img,title,price,meta,actions);$('aeResults').append(card);}}catch(e){$('aeMessage').textContent=e.message;}finally{btn.disabled=false;}});

$('productForm').addEventListener('submit',async e=>{e.preventDefault();const item={slug:$('slug').value.trim().toLowerCase(),title:$('title').value.trim(),price:Number($('price').value),currency:$('currency').value,subtitle:$('subtitle').value.trim(),image:$('image').value.trim(),description:$('description').value.trim(),buttonText:$('buttonText').value.trim(),active:$('active').value==='true'};if(editing){products=products.map(p=>p.slug===editing?{...p,...item}:p);}else{if(products.some(p=>p.slug===item.slug)){message('That slug already exists.','error');return;}products.push(item);}await save();$('editor').classList.add('hidden');});
</script></body></html>`;
}

function productPage(product) {
  const title = escapeHtml(product.title);
  const subtitle = escapeHtml(product.subtitle || "");
  const description = escapeHtml(product.description || "");
  const image = safeImageUrl(product.image);
  const price = new Intl.NumberFormat("en-GB", { style: "currency", currency: product.currency || "GBP" }).format(product.price);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · GenZ</title><style>${baseStyles}.product-wrap{max-width:900px;margin:35px auto;display:grid;grid-template-columns:1fr 1fr;gap:28px;align-items:center}.heroimg{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:20px;background:#1b2740}.price{font-size:32px;font-weight:850;margin:18px 0}@media(max-width:700px){.product-wrap{grid-template-columns:1fr}}</style></head><body><main class="wrap"><header><div class="brand">✦ GenZ <span>Dropship Engine</span></div><a href="/">← All products</a></header><section class="product-wrap">${image ? `<img class="heroimg" src="${escapeHtml(image)}" alt="${title}">` : '<div class="heroimg"></div>'}<div><div class="eyebrow">Featured product</div><h1>${title}</h1><p class="muted">${subtitle}</p><div class="price">${price}</div><p>${description}</p><div class="notice">${escapeHtml(product.buttonText || "Coming soon")}. Checkout and supplier fulfilment are not enabled yet.</div></div></section></main></body></html>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function notFoundPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Product unavailable</title><style>${baseStyles}</style></head><body><main class="wrap"><h1>Product unavailable</h1><p class="muted">This product is not published or does not exist.</p><a href="/">Return home</a></main></body></html>`;
}

function callbackPage({ success = false, error = "", account = "", sellerId = "", expiresIn = 0 } = {}) {
  const heading = success ? "AliExpress connected successfully" : "AliExpress connection needs attention";
  const detail = success
    ? "<p>Your authorization token has been encrypted and saved. You can close this tab and return to the GenZ admin dashboard.</p><p>Seller ID: " + escapeHtml(sellerId || "Not provided") + "</p><p>Account: " + escapeHtml(account || "Not provided") + "</p><p>Access token lifetime: " + Math.floor(Number(expiresIn) / 86400) + " days (as returned by AliExpress).</p>"
    : "<p class='error'>" + escapeHtml(error || "Authorization could not be completed.") + "</p><p><a href='/admin'>Return to Admin</a> and try Connect AliExpress again.</p>";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AliExpress authorization · GenZ</title><style>${baseStyles}</style></head><body><main class="wrap"><section class="panel"><h1>${heading}</h1>${detail}<p><a href="/admin">Return to GenZ Admin</a></p></section></main></body></html>`;
}

function renderCjProducts(products){const root=$('cjProducts');root.innerHTML='';if(!products.length){root.textContent='No matching CJ products found for this keyword and country filter.';return;}for(const p of products){const card=document.createElement('article');card.className='card';if(p.bigImage){const img=document.createElement('img');img.src=p.bigImage;img.alt=p.nameEn||'CJ product';img.loading='lazy';img.style.cssText='width:100%;height:180px;object-fit:contain;border-radius:10px;background:#fff';card.append(img);}const title=document.createElement('strong');title.textContent=p.nameEn||'Unnamed CJ product';const meta=document.createElement('p');meta.className='muted';meta.textContent='SKU: '+(p.sku||'—')+' · CJ ID: '+(p.id||'—');const price=document.createElement('p');price.textContent='CJ price: $'+(p.nowPrice||p.sellPrice||'—')+' USD';const stock=document.createElement('p');stock.className='muted';stock.textContent='Reported stock: '+(p.warehouseInventoryNum??'not provided');const category=document.createElement('p');category.className='muted';category.textContent=p.threeCategoryName||'';const select=document.createElement('button');select.textContent='Select product';select.addEventListener('click',()=>selectCjProduct(p));card.append(title,meta,price,stock,category,select);root.append(card);}}
function makeSlug(value){return String(value||'cj-product').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'cj-product';}
function selectCjProduct(p){const base=makeSlug(p.nameEn||'cj-product');let slug=base,n=2;while(products.some(x=>x.slug===slug)){slug=base+'-'+n++;}editing=null;$('formTitle').textContent='New product from CJ';$('slug').disabled=false;$('slug').value=slug;$('title').value=String(p.nameEn||'CJ product').slice(0,120);$('price').value='19.99';$('currency').value='GBP';$('subtitle').value='';$('image').value=p.bigImage||'';$('description').value='';$('buttonText').value='Shop now';$('supplierId').value=p.id||'';$('supplierSku').value=p.sku||'';$('supplierCost').value=p.nowPrice||p.sellPrice||'';$('supplierWarehouse').value=$('cjCountry').value||'All warehouses';$('supplierStock').value=p.warehouseInventoryNum??'';$('supplierProductUrl').value=p.productImage||p.productUrl||'';$('active').value='false';$('editor').classList.remove('hidden');$('editor').scrollIntoView({behavior:'smooth'});message('CJ product selected. Review the details, set your selling price and save as a draft.','success');}
$('cjSearchButton').addEventListener('click',async()=>{const keyword=$('cjKeyword').value.trim();if(!keyword){$('cjSearchMessage').textContent='Enter a keyword first.';return;}const btn=$('cjSearchButton');btn.disabled=true;$('cjSearchMessage').textContent='Searching CJ catalogue…';$('cjProducts').innerHTML='';try{const data=await api('/api/admin/cj/products/search',{method:'POST',body:JSON.stringify({keyword,countryCode:$('cjCountry').value,page:1,size:12})});if(!data.ok)throw new Error(data.error||'CJ search failed');renderCjProducts(data.products||[]);$('cjSearchMessage').textContent=(data.products||[]).length+' products returned · '+data.totalRecords+' total matching records · '+(data.countryCode||'all warehouses')+'.';}catch(e){$('cjSearchMessage').textContent=e.message;}finally{btn.disabled=false;}});
async function checkCjStatus(){try{const s=await api('/api/admin/cj/status');$('cjStatus').textContent=s.connected?'CJ connected':'CJ not connected';$('cjStatus').className=s.connected?'badge':'badge off';$('cjMessage').textContent=s.connected?'CJ access token stored securely. Expires: '+new Date(s.accessTokenExpiresAt*1000).toLocaleString():(s.reason||'Click Test CJ API connection to authenticate.');}catch(e){$('cjStatus').textContent='Not checked';$('cjMessage').textContent=e.message;}}
$('cjConnect').addEventListener('click',async()=>{const btn=$('cjConnect');btn.disabled=true;btn.textContent='Connecting…';$('cjMessage').textContent='Requesting a CJ access token securely…';$('cjDetail').classList.add('hidden');try{const data=await api('/api/admin/cj/connect',{method:'POST',body:'{}'});if(!data.ok)throw new Error(data.error||'CJ authentication failed');$('cjStatus').textContent='CJ connected';$('cjStatus').className='badge';$('cjMessage').textContent='CJ access token encrypted and saved. Expires: '+new Date(data.accessTokenExpiresAt*1000).toLocaleString();$('cjDetail').textContent=JSON.stringify({ok:data.ok,connected:data.connected,openId:data.openId,accessTokenExpiresAt:data.accessTokenExpiresAt?new Date(data.accessTokenExpiresAt*1000).toISOString():null,refreshTokenExpiresAt:data.refreshTokenExpiresAt?new Date(data.refreshTokenExpiresAt*1000).toISOString():null,requestId:data.requestId},null,2);$('cjDetail').classList.remove('hidden');}catch(e){$('cjMessage').textContent=e.message;}finally{btn.disabled=false;btn.textContent='Test CJ API connection';}});
async function checkAeStatus(){try{const s=await api('/api/admin/aliexpress/status');$('aeStatus').textContent=s.connected?'AliExpress connected':'Authorization required';$('aeStatus').className=s.connected?'badge':'badge off';$('aeMessage').textContent=s.connected?'Seller authorization stored securely. Access token expiry: '+new Date(s.token.accessExpiresAt*1000).toLocaleString():(s.token?.reason||'Connect your AliExpress account to enable product research.');}catch(e){$('aeStatus').textContent='Not checked';$('aeMessage').textContent=e.message;}}
function showAeDetail(data){const box=$('aeDetail');box.textContent=JSON.stringify(data,null,2);box.classList.remove('hidden');}
$('aeSearch').addEventListener('click',async()=>{const btn=$('aeSearch');btn.disabled=true;$('aeMessage').textContent='Requesting AliExpress recommendation feed…';$('aeResults').innerHTML='';$('aeDetail').classList.add('hidden');try{const data=await aeRequest('/api/admin/aliexpress/feed',{country:$('aeCountry').value,currency:$('aeCurrency').value,feedName:$('aeFeed').value.trim(),sort:$('aeSort').value,categoryId:$('aeCategory').value.trim(),pageSize:20,pageNo:1});const results=data.products||[];$('aeMessage').textContent=results.length+' products returned · '+(data.totalRecords||0)+' total records';if(!results.length){$('aeResults').textContent='No products returned. Raw AliExpress response is shown below for diagnosis.';showAeDetail(data.raw||data);}for(const p of results){const card=document.createElement('article');card.className='card';const img=document.createElement('img');img.className='thumb';img.alt='';img.src=p.mainImage||'';const title=document.createElement('h3');title.textContent=p.title||('Product '+p.productId);const price=document.createElement('p');price.textContent=(p.salePrice||'Price unavailable')+' '+(p.saleCurrency||'');const meta=document.createElement('p');meta.className='muted';meta.textContent='Sales: '+(p.latestVolume??'—')+' · Rating: '+(p.evaluationRate||'—')+' · Ship-to days: '+(p.shipToDays||'—');const actions=document.createElement('div');actions.className='actions';const details=document.createElement('button');details.className='secondary';details.textContent='Get details';details.addEventListener('click',async()=>{try{const d=await aeRequest('/api/admin/aliexpress/product',{productId:p.productId,country:'GB',currency:'GBP'});showAeDetail(d);}catch(e){$('aeMessage').textContent=e.message;}});const freight=document.createElement('button');freight.className='secondary';freight.textContent='Check UK shipping';freight.addEventListener('click',async()=>{try{const d=await aeRequest('/api/admin/aliexpress/freight',{productId:p.productId,country:'GB',shipFrom:'CN',quantity:1,price:p.salePrice,priceCurrency:p.saleCurrency});showAeDetail(d);}catch(e){$('aeMessage').textContent=e.message;}});const save=document.createElement('button');save.textContent='Save research';save.addEventListener('click',async()=>{try{await aeRequest('/api/admin/aliexpress/save',{product:p});save.textContent='Saved';save.disabled=true;}catch(e){$('aeMessage').textContent=e.message;}});actions.append(details,freight,save);card.append(img,title,price,meta,actions);$('aeResults').append(card);}}catch(e){$('aeMessage').textContent=e.message;}finally{btn.disabled=false;}});

$('productForm').addEventListener('submit',async e=>{e.preventDefault();const item={slug:$('slug').value.trim().toLowerCase(),title:$('title').value.trim(),price:Number($('price').value),currency:$('currency').value,subtitle:$('subtitle').value.trim(),image:$('image').value.trim(),description:$('description').value.trim(),buttonText:$('buttonText').value.trim(),active:$('active').value==='true',supplierId:$('supplierId').value,supplierSku:$('supplierSku').value,supplierCost:$('supplierCost').value,supplierCurrency:'USD',supplierWarehouse:$('supplierWarehouse').value,supplierStock:$('supplierStock').value,supplierProductUrl:$('supplierProductUrl').value};if(editing){products=products.map(p=>p.slug===editing?{...p,...item}:p);}else{if(products.some(p=>p.slug===item.slug)){message('That slug already exists.','error');return;}products.push(item);}await save();$('editor').classList.add('hidden');});
</script></body></html>`;
}

function productPage(product) {
  const title = escapeHtml(product.title);
  const subtitle = escapeHtml(product.subtitle || "");
  const description = escapeHtml(product.description || "");
  const image = safeImageUrl(product.image);
  const price = new Intl.NumberFormat("en-GB", { style: "currency", currency: product.currency || "GBP" }).format(product.price);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · GenZ</title><style>${baseStyles}.product-wrap{max-width:900px;margin:35px auto;display:grid;grid-template-columns:1fr 1fr;gap:28px;align-items:center}.heroimg{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:20px;background:#1b2740}.price{font-size:32px;font-weight:850;margin:18px 0}@media(max-width:700px){.product-wrap{grid-template-columns:1fr}}</style></head><body><main class="wrap"><header><div class="brand">✦ GenZ <span>Dropship Engine</span></div><a href="/">← All products</a></header><section class="product-wrap">${image ? `<img class="heroimg" src="${escapeHtml(image)}" alt="${title}">` : '<div class="heroimg"></div>'}<div><div class="eyebrow">Featured product</div><h1>${title}</h1><p class="muted">${subtitle}</p><div class="price">${price}</div><p>${description}</p><div class="notice">${escapeHtml(product.buttonText || "Coming soon")}. Checkout and supplier fulfilment are not enabled yet.</div></div></section></main></body></html>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function notFoundPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Product unavailable</title><style>${baseStyles}</style></head><body><main class="wrap"><h1>Product unavailable</h1><p class="muted">This product is not published or does not exist.</p><a href="/">Return home</a></main></body></html>`;
}

function callbackPage({ success = false, error = "", account = "", sellerId = "", expiresIn = 0 } = {}) {
  const heading = success ? "AliExpress connected successfully" : "AliExpress connection needs attention";
  const detail = success
    ? "<p>Your authorization token has been encrypted and saved. You can close this tab and return to the GenZ admin dashboard.</p><p>Seller ID: " + escapeHtml(sellerId || "Not provided") + "</p><p>Account: " + escapeHtml(account || "Not provided") + "</p><p>Access token lifetime: " + Math.floor(Number(expiresIn) / 86400) + " days (as returned by AliExpress).</p>"
    : "<p class='error'>" + escapeHtml(error || "Authorization could not be completed.") + "</p><p><a href='/admin'>Return to Admin</a> and try Connect AliExpress again.</p>";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AliExpress authorization · GenZ</title><style>${baseStyles}</style></head><body><main class="wrap"><section class="panel"><h1>${heading}</h1>${detail}<p><a href="/admin">Return to GenZ Admin</a></p></section></main></body></html>`;
}

