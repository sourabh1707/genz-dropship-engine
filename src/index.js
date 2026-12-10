import defaultProducts from "../config/products.json";
import { aliexpressConfigured, recommendFeed, productDetails, freightQuote } from "./services/aliexpress.js";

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

    if (url.pathname.startsWith("/api/admin/aliexpress/")) {
      if (!authorized(request, env)) return json({ ok: false, error: "Unauthorized" }, 401);
      if (request.method === "GET" && url.pathname === "/api/admin/aliexpress/status") {
        return json({
          ok: true,
          configured: aliexpressConfigured(env),
          credentials: {
            appKey: Boolean(env.ALIEXPRESS_APP_KEY),
            appSecret: Boolean(env.ALIEXPRESS_APP_SECRET),
            session: Boolean(env.ALIEXPRESS_SESSION)
          },
          requiredSecrets: ["ALIEXPRESS_APP_KEY", "ALIEXPRESS_APP_SECRET", "ALIEXPRESS_SESSION"],
          note: "App Key and App Secret are already configured. A user-authorized AliExpress Session is also required for these documented Dropshipper methods."
        });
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
      const hasCode = ["code", "auth_code", "authorization_code"]
        .some((key) => url.searchParams.has(key));
      const hasState = url.searchParams.has("state");
      return html(callbackPage({ hasCode, hasState }));
    }

    return json({ ok: false, error: "Not found" }, 404);
  }
};

async function loadProducts(env) {
  if (!env.DB) return defaultProducts;
  const result = await env.DB.prepare(
    "SELECT slug, title, subtitle, description, price, currency, image, active, button_text AS buttonText, updated_at AS updatedAt FROM products ORDER BY updated_at DESC"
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
      "INSERT INTO products (slug, title, subtitle, description, price, currency, image, active, button_text, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      p.slug, p.title, p.subtitle, p.description, p.price, p.currency,
      p.image, p.active ? 1 : 0, p.buttonText, p.updatedAt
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
</style></head><body><main class="wrap"><header><div class="brand">✦ GenZ <span>Product Admin</span></div><a href="/">← Public site</a></header><section class="panel" id="login"><h1>Admin access</h1><p class="muted">Enter the admin token configured in Cloudflare Worker Secrets.</p><label for="token">Admin token</label><input id="token" type="password" autocomplete="current-password" placeholder="ADMIN_TOKEN"><div class="row" style="margin-top:14px"><button id="loginBtn">Connect dashboard</button><span id="loginMsg" class="muted"></span></div></section><section id="dashboard" class="hidden"><div class="row between"><div><div class="eyebrow">Catalogue manager</div><h1>Products</h1><p class="muted">Add, edit, activate or deactivate product landing pages.</p></div><div class="toolbar"><button class="secondary" id="refresh">Refresh</button><button id="new">＋ Add product</button></div></div><div id="notice" class="notice">Connect to load your catalogue.</div><section class="panel"><div class="row between"><h2>Product catalogue</h2><span id="count" class="muted"></span></div><div style="overflow:auto"><table><thead><tr><th>Product</th><th>Price</th><th>Status</th><th>Page</th><th>Actions</th></tr></thead><tbody id="rows"></tbody></table></div></section><section class="panel hidden" id="editor"><div class="row between"><h2 id="formTitle">Add product</h2><button class="secondary" id="cancel">Close</button></div><form id="productForm"><div class="formgrid"><div><label for="slug">URL slug (unique)</label><input id="slug" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="korean-college-backpack"></div><div><label for="title">Product title</label><input id="title" required maxlength="120" placeholder="Korean College Backpack"></div><div><label for="price">Selling price</label><input id="price" required type="number" min="0" step="0.01" value="19.99"></div><div><label for="currency">Currency</label><select id="currency"><option>GBP</option><option>INR</option><option>USD</option><option>EUR</option></select></div><div class="wide"><label for="subtitle">Short subtitle</label><input id="subtitle" maxlength="180" placeholder="A clean everyday backpack for campus and beyond"></div><div class="wide"><label for="image">Image URL (optional)</label><input id="image" type="url" placeholder="https://…"></div><div class="wide"><label for="description">Product description</label><textarea id="description" rows="4" maxlength="3000"></textarea></div><div><label for="buttonText">Call-to-action label</label><input id="buttonText" maxlength="40" value="Coming soon"></div><div><label for="active">Publication status</label><select id="active"><option value="false">Draft (not public)</option><option value="true">Active (publish page)</option></select></div></div><div class="actions" style="margin-top:18px"><button type="submit">Save product</button><button type="button" class="secondary" id="cancel2">Cancel</button></div></form></section></section></main><script>
let token='',products=[],editing=null;
const $=id=>document.getElementById(id);
function message(text,kind=''){const n=$('notice');n.textContent=text;n.className='notice '+kind;}
async function api(path,options={}){const response=await fetch(path,{...options,headers:{'content-type':'application/json','authorization':'Bearer '+token,...options.headers}});const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');return data;}
$('loginBtn').addEventListener('click',async()=>{token=$('token').value.trim();if(!token){$('loginMsg').textContent='Enter your token.';return;}try{await load();$('login').classList.add('hidden');$('dashboard').classList.remove('hidden');}catch(e){$('loginMsg').textContent=e.message;token='';}});
async function load(){const data=await api('/api/admin/products');products=data.products||[];render();message('Catalogue loaded. Changes are saved to Cloudflare D1.','success');}
function render(){ $('count').textContent=products.length+' products';const body=$('rows');body.innerHTML='';if(!products.length){const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=5;td.textContent='No products yet. Add your first product.';tr.append(td);body.append(tr);return;}for(const p of products){const tr=document.createElement('tr');const name=document.createElement('td');name.textContent=p.title+' · '+p.slug;const price=document.createElement('td');price.textContent=new Intl.NumberFormat(undefined,{style:'currency',currency:p.currency||'GBP'}).format(p.price);const status=document.createElement('td');status.textContent=p.active?'Active':'Draft';status.className=p.active?'success':'muted';const page=document.createElement('td');if(p.active){const a=document.createElement('a');a.href='/p/'+encodeURIComponent(p.slug);a.target='_blank';a.textContent='Open';page.append(a);}else page.textContent='—';const actions=document.createElement('td');const edit=document.createElement('button');edit.className='secondary';edit.textContent='Edit';edit.addEventListener('click',()=>editProduct(p.slug));const toggle=document.createElement('button');toggle.className='secondary';toggle.textContent=p.active?'Unpublish':'Publish';toggle.addEventListener('click',()=>toggleProduct(p.slug));actions.append(edit,toggle);tr.append(name,price,status,page,actions);body.append(tr);}}
function openEditor(p=null){editing=p?.slug||null;$('formTitle').textContent=p?'Edit product':'Add product';$('slug').value=p?.slug||'';$('slug').disabled=Boolean(p);$('title').value=p?.title||'';$('price').value=p?.price??19.99;$('currency').value=p?.currency||'GBP';$('subtitle').value=p?.subtitle||'';$('image').value=p?.image||'';$('description').value=p?.description||'';$('buttonText').value=p?.buttonText||'Coming soon';$('active').value=String(Boolean(p?.active));$('editor').classList.remove('hidden');$('editor').scrollIntoView({behavior:'smooth'});}
function editProduct(slug){openEditor(products.find(p=>p.slug===slug));}
async function save(){try{await api('/api/admin/products',{method:'PUT',body:JSON.stringify({products})});await load();message('Product catalogue saved to D1.','success');}catch(e){message(e.message,'error');}}
async function toggleProduct(slug){products=products.map(p=>p.slug===slug?{...p,active:!p.active}:p);await save();}
$('new').addEventListener('click',()=>openEditor());$('refresh').addEventListener('click',()=>load().catch(e=>message(e.message,'error')));
$('cancel').addEventListener('click',()=>$('editor').classList.add('hidden'));$('cancel2').addEventListener('click',()=>$('editor').classList.add('hidden'));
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

function callbackPage({ hasCode, hasState }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GenZ Dropship Engine</title><style>${baseStyles}</style></head><body><main class="wrap"><section class="panel"><h1>Callback endpoint reached.</h1><p>Authorization code detected: ${hasCode ? "Yes" : "No"}</p><p>State detected: ${hasState ? "Yes" : "No"}</p><p class="muted">Token exchange remains disabled until the exact approved AliExpress authorization flow is verified.</p></section></main></body></html>`;
}
