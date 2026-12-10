const AUTH_BASE = "https://api-sg.aliexpress.com";
const TOKEN_PATH = "/auth/token/create";
const REFRESH_PATH = "/auth/token/refresh";
const CALLBACK_PATH = "/aliexpress/callback";

export function makeAuthorizeUrl(appKey, redirectUri, state) {
  const url = new URL(AUTH_BASE + "/oauth/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("force_auth", "true");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("client_id", appKey);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function hashState(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}

export async function exchangeCodeAndStore(env, code) {
  requireAuthConfig(env);
  const params = {
    app_key: env.ALIEXPRESS_APP_KEY,
    timestamp: String(Date.now()),
    sign_method: "sha256",
    code
  };
  const response = await signedTokenRequest(env, TOKEN_PATH, params);
  const token = unwrapTokenResponse(response);
  await saveToken(env, token);
  return safeTokenSummary(token);
}

export async function getStoredTokenStatus(env) {
  if (!env.DB) return { connected: false, reason: "D1 binding DB is missing." };
  if (!env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY) return { connected: false, reason: "Worker secret ALIEXPRESS_TOKEN_ENCRYPTION_KEY is missing." };
  const row = await env.DB.prepare("SELECT access_expires_at, refresh_expires_at, seller_id, account FROM aliexpress_oauth_tokens WHERE id = 1").first();
  if (!row) return { connected: false, reason: "AliExpress account not connected yet." };
  return {
    connected: Number(row.access_expires_at) > Math.floor(Date.now() / 1000) || Number(row.refresh_expires_at) > Math.floor(Date.now() / 1000),
    accessExpiresAt: Number(row.access_expires_at) || 0,
    refreshExpiresAt: Number(row.refresh_expires_at) || 0,
    sellerId: row.seller_id || "",
    account: row.account || ""
  };
}

export async function getStoredAccessToken(env) {
  requireAuthConfig(env);
  const row = await env.DB.prepare("SELECT token_ciphertext, refresh_ciphertext, access_expires_at, refresh_expires_at FROM aliexpress_oauth_tokens WHERE id = 1").first();
  if (!row) throw new Error("AliExpress account is not connected. Use Connect AliExpress in the admin dashboard.");
  const now = Math.floor(Date.now() / 1000);
  let accessToken = await decryptValue(env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY, row.token_ciphertext);
  if (Number(row.access_expires_at) > now + 1800) return accessToken;
  if (Number(row.refresh_expires_at) <= now) throw new Error("AliExpress authorization has expired. Reconnect your account.");
  const refreshToken = await decryptValue(env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY, row.refresh_ciphertext);
  const params = {
    app_key: env.ALIEXPRESS_APP_KEY,
    timestamp: String(Date.now()),
    sign_method: "sha256",
    refresh_token: refreshToken
  };
  const response = await signedTokenRequest(env, REFRESH_PATH, params);
  const token = unwrapTokenResponse(response);
  await saveToken(env, token);
  return token.access_token;
}

async function saveToken(env, token) {
  const accessExpiresAt = Math.floor(Date.now() / 1000) + Number(token.expires_in || 0);
  const refreshExpiresAt = Math.floor(Date.now() / 1000) + Number(token.refresh_expires_in || 0);
  const accessCipher = await encryptValue(env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY, token.access_token);
  const refreshCipher = await encryptValue(env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY, token.refresh_token || "");
  await env.DB.prepare(
    "INSERT INTO aliexpress_oauth_tokens (id, token_ciphertext, refresh_ciphertext, access_expires_at, refresh_expires_at, seller_id, account, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET token_ciphertext=excluded.token_ciphertext, refresh_ciphertext=excluded.refresh_ciphertext, access_expires_at=excluded.access_expires_at, refresh_expires_at=excluded.refresh_expires_at, seller_id=excluded.seller_id, account=excluded.account, updated_at=excluded.updated_at"
  ).bind(accessCipher, refreshCipher, accessExpiresAt, refreshExpiresAt, String(token.seller_id || token.user_id || ""), String(token.account || ""), new Date().toISOString()).run();
}

async function signedTokenRequest(env, apiPath, params) {
  const signature = await signIop(apiPath, params, env.ALIEXPRESS_APP_SECRET);
  const body = new URLSearchParams({ ...params, sign: signature });
  const response = await fetch(AUTH_BASE + "/rest" + apiPath, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", "accept": "application/json" },
    body
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error("AliExpress token endpoint returned non-JSON (HTTP " + response.status + ")."); }
  if (!response.ok) throw new Error("AliExpress token endpoint HTTP " + response.status + ".");
  if (data.error || data.error_description || (data.code && String(data.code) !== "0" && !data.access_token)) {
    throw new Error("AliExpress token exchange rejected: " + String(data.error_description || data.error || data.msg || data.code).slice(0, 220));
  }
  return data;
}

async function signIop(apiPath, params, secret) {
  const canonical = apiPath + Object.keys(params).sort().map(k => k + String(params[k])).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
  return toHex(new Uint8Array(signed)).toUpperCase();
}

function unwrapTokenResponse(data) {
  let token = data;
  for (const key of ["aliexpress_top_auth_token_create_response", "aliexpress_top_auth_token_refresh_response", "response", "result"]) {
    if (token && token[key] && typeof token[key] === "object") token = token[key];
  }
  if (!token?.access_token) throw new Error("AliExpress response did not contain access_token. Check app status, callback and API permission.");
  if (!token.refresh_token) throw new Error("AliExpress response did not contain refresh_token; refusing to save an incomplete authorization.");
  return token;
}

function safeTokenSummary(token) {
  return {
    connected: true,
    sellerId: String(token.seller_id || token.user_id || ""),
    account: String(token.account || ""),
    accessExpiresIn: Number(token.expires_in || 0),
    refreshExpiresIn: Number(token.refresh_expires_in || 0)
  };
}

function requireAuthConfig(env) {
  if (!env.DB) throw new Error("D1 binding DB is not configured.");
  if (!env.ALIEXPRESS_APP_KEY || !env.ALIEXPRESS_APP_SECRET) throw new Error("ALIEXPRESS_APP_KEY and ALIEXPRESS_APP_SECRET Worker secrets are required.");
  if (!env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY) throw new Error("Add ALIEXPRESS_TOKEN_ENCRYPTION_KEY as a Worker Secret before connecting AliExpress.");
}

async function encryptValue(secret, value) {
  const rawKey = parseEncryptionKey(secret);
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv); combined.set(new Uint8Array(ciphertext), iv.length);
  return toBase64(combined);
}

async function decryptValue(secret, encoded) {
  const combined = fromBase64(encoded);
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const key = await crypto.subtle.importKey("raw", parseEncryptionKey(secret), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

function parseEncryptionKey(value) {
  const hex = String(value || "").trim();
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) throw new Error("ALIEXPRESS_TOKEN_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 random bytes).");
  return Uint8Array.from(hex.match(/.{2}/g), b => parseInt(b, 16));
}
function toHex(bytes) { return [...bytes].map(b => b.toString(16).padStart(2, "0")).join(""); }
function toBase64(bytes) { let s=""; for (const b of bytes) s+=String.fromCharCode(b); return btoa(s); }
function fromBase64(value) { const s=atob(value); return Uint8Array.from(s, c=>c.charCodeAt(0)); }
