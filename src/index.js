/**
 * GenZ Dropship Engine
 * Cloudflare Worker entry point.
 *
 * Landing page + health check + AliExpress callback route.
 * AliExpress API calls are intentionally not enabled until the current
 * app authorization flow, API scopes, signing and test-mode permissions
 * have been confirmed from the developer console.
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(landingPage(), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "strict-origin-when-cross-origin"
        }
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        ok: true,
        service: "genz-dropship-engine",
        version: "0.2.0",
        callbackPath: "/aliexpress/callback"
      });
    }

    if (request.method === "GET" && url.pathname === "/aliexpress/callback") {
      // Do not log or echo authorization codes, state values, or tokens.
      const hasCode = ["code", "auth_code", "authorization_code"]
        .some((key) => url.searchParams.has(key));
      const hasState = url.searchParams.has("state");

      return new Response(callbackPage({ hasCode, hasState }), {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff"
        }
      });
    }

    return json({ ok: false, error: "Not found" }, 404);
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

function landingPage() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="theme-color" content="#10162a">
  <title>GenZ Dropship Engine</title>
  <style>
    :root{color-scheme:dark;--bg:#0b1020;--panel:#141d33;--line:#263451;--muted:#9eabc2;--text:#f5f7ff;--accent:#a78bfa;--green:#4ade80}
    *{box-sizing:border-box}
    body{margin:0;background:radial-gradient(ellipse at 80% 0%,#292052 0,transparent 38%),var(--bg);color:var(--text);font:15px/1.6 Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif}
    .wrap{max-width:1080px;margin:auto;padding:28px 22px 64px}
    header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0 54px}
    .brand{display:flex;align-items:center;gap:12px;font-weight:750;letter-spacing:-.03em;font-size:18px}
    .mark{width:42px;height:42px;border-radius:14px;display:grid;place-items:center;background:linear-gradient(135deg,#8b5cf6,#ec4899);font-size:21px}
    .pill{border:1px solid #285c48;color:#86efac;background:#123324;padding:6px 11px;border-radius:999px;font-size:12px;font-weight:700}
    .hero{max-width:760px;padding-bottom:36px}
    .eyebrow{color:#c4b5fd;text-transform:uppercase;letter-spacing:.15em;font-size:11px;font-weight:800}
    h1{font-size:clamp(38px,7vw,66px);line-height:1.04;letter-spacing:-.055em;margin:14px 0 18px}
    .gradient{background:linear-gradient(90deg,#c4b5fd,#f9a8d4);-webkit-background-clip:text;background-clip:text;color:transparent}
    .intro{font-size:18px;color:#bdc8dc;max-width:660px}
    .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:26px}
    .card{background:linear-gradient(160deg,rgba(25,36,61,.96),rgba(17,25,43,.96));border:1px solid var(--line);border-radius:18px;padding:21px;min-height:172px}
    .icon{font-size:22px}.card h2{font-size:16px;margin:12px 0 5px}.card p{margin:0;color:var(--muted);font-size:13px}
    .status{display:inline-flex;align-items:center;gap:7px;color:#86efac;font-size:12px;font-weight:700;margin-top:16px}
    .dot{width:7px;height:7px;border-radius:50%;background:var(--green)}
    .notice{margin-top:18px;border:1px solid #51427a;background:#211b3a;border-radius:16px;padding:17px 19px;color:#d9d2f5;font-size:13px}
    footer{border-top:1px solid var(--line);margin-top:42px;padding-top:18px;color:#7f8ca5;font-size:12px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
    a{color:#c4b5fd;text-decoration:none}a:hover{text-decoration:underline}
    @media(max-width:720px){header{padding-bottom:36px}.grid{grid-template-columns:1fr}.card{min-height:0}.intro{font-size:16px}}
  </style>
</head>
<body>
  <main class="wrap">
    <header>
      <div class="brand"><div class="mark">✦</div><span>GenZ Dropship Engine</span></div>
      <span class="pill">WORKER ONLINE</span>
    </header>
    <section class="hero">
      <div class="eyebrow">Product testing workspace</div>
      <h1>Discover products.<br><span class="gradient">Test ideas faster.</span></h1>
      <p class="intro">A lightweight dropshipping engine built to test focused product concepts through configurable landing pages and a supplier-connected backend.</p>
    </section>
    <section class="grid" aria-label="Platform modules">
      <article class="card">
        <div class="icon">🧭</div><h2>Product research</h2>
        <p>Prepare and compare product opportunities before publishing a campaign.</p>
        <div class="status"><span class="dot"></span>Workspace scaffold ready</div>
      </article>
      <article class="card">
        <div class="icon">🛍️</div><h2>Supplier integration</h2>
        <p>AliExpress connector is planned; live product and shipping data are not connected yet.</p>
        <div class="status"><span class="dot"></span>Integration pending</div>
      </article>
      <article class="card">
        <div class="icon">🧪</div><h2>Campaign experiments</h2>
        <p>Designed for reusable, JSON-driven product pages and quick concept changes.</p>
        <div class="status"><span class="dot"></span>Foundation ready</div>
      </article>
    </section>
    <aside class="notice"><strong>Development preview:</strong> This is the first published project page. It does not accept orders, collect customer details, display live supplier inventory, or process payments.</aside>
    <footer>
      <span>© 2026 GenZ Dropship Engine</span>
      <span><a href="/health">Worker health</a> · <a href="/aliexpress/callback">OAuth callback</a></span>
    </footer>
  </main>
</body>
</html>`;
}

function callbackPage({ hasCode, hasState }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>GenZ Dropship Engine</title>
  <style>
    body{font:16px system-ui,sans-serif;max-width:640px;margin:12vh auto;padding:24px;color:#172033}
    main{border:1px solid #dbe1ea;border-radius:16px;padding:28px}
    .status{color:#16794b;font-weight:700}
    p{line-height:1.55;color:#526071}
  </style>
</head>
<body><main>
  <h1>GenZ Dropship Engine</h1>
  <p class="status">Callback endpoint reached.</p>
  <p>Authorization code parameter detected: <strong>${hasCode ? "Yes" : "No"}</strong></p>
  <p>State parameter detected: <strong>${hasState ? "Yes" : "No"}</strong></p>
  <p>This is a callback route check only. OAuth token exchange will be added after the approved AliExpress app's exact authorization flow is verified.</p>
</main></body></html>`;
}
