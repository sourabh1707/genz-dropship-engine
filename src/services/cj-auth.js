const CJ_AUTH_URL = "https://developers.cjdropshipping.com/api2.0/v1/authentication/getAccessToken";

export async function connectCjAndStore(env) {
  if (!env.DB) throw new Error("D1 binding DB is not configured.");
  if (!env.CJ_API_KEY) throw new Error("Add CJ_API_KEY as a Cloudflare Worker Secret.");
  if (!env.CJ_TOKEN_ENCRYPTION_KEY) throw new Error("Add CJ_TOKEN_ENCRYPTION_KEY as a Cloudflare Worker Secret.");

  const response = await fetch(CJ_AUTH_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    body: JSON.stringify({ apiKey: env.CJ_API_KEY })
  });

  const raw = await response.text();
  let payload;
  try { payload = JSON.parse(raw); }
  catch { throw new Error("CJ authentication returned a non-JSON response (HTTP " + response.status + ")."); }

  if (!response.ok) throw new Error("CJ authentication HTTP " + response.status + ".");
  if (Number(payload.code) !== 200 || payload.result !== true || payload.success !== true || !payload.data?.accessToken) {
    const detail = String(payload.message || payload.msg || "CJ did not return a successful access token.");
    throw new Error("CJ authentication failed: " + detail.slice(0, 220) + " (code " + String(payload.code ?? "unknown") + ").");
  }

  const data = payload.data;
  const accessExpiry = parseExpiry(data.accessTokenExpiryDate);
  const refreshExpiry = parseExpiry(data.refreshTokenExpiryDate);
  if (!accessExpiry) throw new Error("CJ returned an access token without a valid accessTokenExpiryDate; token was not stored.");
  const accessCipher = await encrypt(env.CJ_TOKEN_ENCRYPTION_KEY, data.accessToken);
  const refreshCipher = data.refreshToken ? await encrypt(env.CJ_TOKEN_ENCRYPTION_KEY, data.refreshToken) : "";
  const now = new Date().toISOString();

  await env.DB.prepare(
    "INSERT INTO cj_api_tokens (id, open_id, access_token_ciphertext, refresh_token_ciphertext, access_expires_at, refresh_expires_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET open_id=excluded.open_id, access_token_ciphertext=excluded.access_token_ciphertext, refresh_token_ciphertext=excluded.refresh_token_ciphertext, access_expires_at=excluded.access_expires_at, refresh_expires_at=excluded.refresh_expires_at, updated_at=excluded.updated_at"
  ).bind(String(data.openId || ""), accessCipher, refreshCipher, accessExpiry, refreshExpiry, now).run();

  return {
    connected: true,
    openId: String(data.openId || ""),
    accessTokenExpiresAt: accessExpiry,
    refreshTokenExpiresAt: refreshExpiry,
    requestId: String(payload.requestId || "")
  };
}

export async function getStoredCjAccessToken(env) {
  if (!env.DB) throw new Error("D1 binding DB is not configured.");
  if (!env.CJ_TOKEN_ENCRYPTION_KEY) throw new Error("CJ_TOKEN_ENCRYPTION_KEY is not configured.");
  const row = await env.DB.prepare("SELECT access_token_ciphertext, access_expires_at FROM cj_api_tokens WHERE id = 1").first();
  if (!row) throw new Error("CJ is not connected. Test the CJ API connection first.");
  if (Number(row.access_expires_at) <= Math.floor(Date.now() / 1000)) throw new Error("CJ access token has expired. Reconnect CJ before searching products.");
  return decrypt(env.CJ_TOKEN_ENCRYPTION_KEY, row.access_token_ciphertext);
}

export async function getCjStatus(env) {
  if (!env.DB) return { connected: false, reason: "D1 binding DB is not configured." };
  if (!env.CJ_API_KEY) return { connected: false, reason: "CJ_API_KEY is not configured." };
  if (!env.CJ_TOKEN_ENCRYPTION_KEY) return { connected: false, reason: "CJ_TOKEN_ENCRYPTION_KEY is not configured." };
  const row = await env.DB.prepare("SELECT open_id, access_expires_at, refresh_expires_at, updated_at FROM cj_api_tokens WHERE id = 1").first();
  if (!row) return { connected: false, reason: "CJ has not been connected yet." };
  const now = Math.floor(Date.now() / 1000);
  return {
    connected: Number(row.access_expires_at) > now,
    openId: row.open_id || "",
    accessTokenExpiresAt: Number(row.access_expires_at) || 0,
    refreshTokenExpiresAt: Number(row.refresh_expires_at) || 0,
    updatedAt: row.updated_at || ""
  };
}

function parseExpiry(value) {
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

async function encrypt(secret, value) {
  const keyBytes = parseKey(secret);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(cipher), iv.length);
  let binary = "";
  for (const byte of combined) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function decrypt(secret, encoded) {
  const key = await crypto.subtle.importKey("raw", parseKey(secret), "AES-GCM", false, ["decrypt"]);
  const combined = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  const iv = combined.slice(0, 12);
  const cipher = combined.slice(12);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new TextDecoder().decode(plain);
}

function parseKey(value) {
  const hex = String(value || "").trim();
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) throw new Error("CJ_TOKEN_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 random bytes).");
  return Uint8Array.from(hex.match(/.{2}/g), pair => parseInt(pair, 16));
}
