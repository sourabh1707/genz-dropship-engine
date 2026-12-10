/**
 * GenZ Dropship Engine
 * Cloudflare Worker entry point.
 *
 * This initial version only provides health and callback-route verification.
 * It intentionally does not exchange/store AliExpress tokens or place orders.
 * Implement those only after confirming the approved app's exact OAuth,
 * signing, permission and callback requirements.
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        ok: true,
        service: "genz-dropship-engine",
        version: "0.1.0",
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
