import { getStoredAccessToken } from "./aliexpress-auth.js";

const DEFAULT_ENDPOINT = "https://eco.taobao.com/router/rest";

/**
 * AliExpress AE-Dropshipper TOP API adapter.
 * Secrets required: ALIEXPRESS_APP_KEY, ALIEXPRESS_APP_SECRET,
 * OAuth access/refresh tokens are read from encrypted D1 storage; never expose them to browser code.
 *
 * TOP request signing follows the official parameter-sort + HMAC-SHA256
 * procedure. The app's actual API permission and session must be verified.
 */
export function aliexpressConfigured(env) {
  return Boolean(env.ALIEXPRESS_APP_KEY && env.ALIEXPRESS_APP_SECRET && env.DB && env.ALIEXPRESS_TOKEN_ENCRYPTION_KEY);
}

export async function recommendFeed(env, input = {}) {
  const pageSize = clamp(Number(input.pageSize || 20), 1, 50);
  const pageNo = clamp(Number(input.pageNo || 1), 1, 100);
  const sortOptions = new Set([
    "priceAsc", "priceDesc", "volumeAsc", "volumeDesc",
    "discountAsc", "discountDesc", "DSRratingAsc", "DSRratingDesc"
  ]);
  const params = {
    country: String(input.country || "GB").toUpperCase(),
    target_currency: String(input.currency || "GBP").toUpperCase(),
    target_language: "EN",
    page_size: String(pageSize),
    page_no: String(pageNo),
    sort: sortOptions.has(input.sort) ? input.sort : "volumeDesc",
    feed_name: String(input.feedName || "DS bestseller")
  };
  if (input.categoryId) params.category_id = String(input.categoryId);
  const raw = await callTop(env, "aliexpress.ds.recommend.feed.get", params);
  const root = raw.aliexpress_ds_recommend_feed_get_response || raw;
  const result = root.result || root;
  const products = findProductList(result);
  return {
    source: "AliExpress AE-Dropshipper recommendation feed",
    country: params.country,
    currency: params.target_currency,
    page: pageNo,
    pageSize,
    totalRecords: Number(result.total_record_count || 0),
    totalPages: Number(result.total_page_no || 0),
    products: products.map(normalizeFeedProduct),
    raw
  };
}

export async function productDetails(env, productId, options = {}) {
  if (!/^\d{5,25}$/.test(String(productId || ""))) {
    throw new Error("A valid AliExpress product ID is required.");
  }
  const raw = await callTop(env, "aliexpress.ds.product.get", {
    product_id: String(productId),
    ship_to_country: String(options.country || "GB").toUpperCase(),
    target_currency: String(options.currency || "GBP").toUpperCase(),
    target_language: String(options.language || (String(options.country || "GB").toUpperCase() === "GB" ? "en_GB" : "en_US"))
  });
  return { source: "AliExpress product detail", productId: String(productId), raw };
}

export async function freightQuote(env, input = {}) {
  if (!/^\d{5,25}$/.test(String(input.productId || ""))) {
    throw new Error("A valid AliExpress product ID is required.");
  }
  const freightDto = {
    country_code: String(input.country || "GB").toUpperCase(),
    product_id: Number(input.productId),
    product_num: clamp(Number(input.quantity || 1), 1, 10),
    send_goods_country_code: String(input.shipFrom || "CN").toUpperCase()
  };
  if (input.price !== undefined && input.price !== "") freightDto.price = String(input.price);
  if (input.priceCurrency) freightDto.price_currency = String(input.priceCurrency).toUpperCase();
  const raw = await callTop(env, "aliexpress.logistics.buyer.freight.calculate", {
    param_aeop_freight_calculate_for_buyer_d_t_o: JSON.stringify(freightDto)
  });
  return { source: "AliExpress freight calculator", request: freightDto, raw };
}

async function callTop(env, method, businessParams) {
  if (!aliexpressConfigured(env)) {
    throw new Error("AliExpress is not connected. Configure App Key, App Secret and token encryption key, then use Connect AliExpress in Admin.");
  }
  const session = await getStoredAccessToken(env);
  const params = {
    method,
    app_key: env.ALIEXPRESS_APP_KEY,
    session,
    timestamp: topTimestamp(),
    format: "json",
    v: "2.0",
    sign_method: "hmac-sha256",
    ...businessParams
  };
  params.sign = await signTop(params, env.ALIEXPRESS_APP_SECRET);
  const endpoint = env.ALIEXPRESS_API_ENDPOINT || DEFAULT_ENDPOINT;
  const body = new URLSearchParams(params);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" },
    body
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error("AliExpress returned a non-JSON response (HTTP " + response.status + "). Check API endpoint and app access."); }
  if (!response.ok) throw new Error("AliExpress API HTTP error " + response.status + ".");
  const errorKey = Object.keys(data).find((key) => key.endsWith("_error_response"));
  if (errorKey) {
    const error = data[errorKey] || {};
    throw new Error("AliExpress API rejected the request: " + String(error.msg || error.sub_msg || error.code || "unknown API error").slice(0, 220));
  }
  return data;
}

async function signTop(params, secret) {
  const canonical = Object.keys(params).filter((key) => key !== "sign")
    .sort()
    .map((key) => key + String(params[key]))
    .join("");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function topTimestamp() {
  const date = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function clamp(value, min, max) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.floor(value))) : min;
}

function findProductList(result) {
  if (Array.isArray(result.products)) return result.products;
  if (Array.isArray(result.product)) return result.product;
  if (result.products && Array.isArray(result.products.product)) return result.products.product;
  if (result.products && Array.isArray(result.products.product_d_t_o)) return result.products.product_d_t_o;
  if (result.products && Array.isArray(result.products.integer)) return result.products.integer;
  return [];
}

function normalizeFeedProduct(p) {
  return {
    productId: String(p.product_id || ""),
    title: p.product_title || "",
    mainImage: p.product_main_image_url || "",
    imageUrls: Array.isArray(p.product_small_image_urls) ? p.product_small_image_urls : [],
    productUrl: p.product_detail_url || "",
    shopUrl: p.shop_url || "",
    sellerId: p.seller_id ? String(p.seller_id) : "",
    shopId: p.shop_id ? String(p.shop_id) : "",
    salePrice: p.target_sale_price || p.sale_price || "",
    saleCurrency: p.target_sale_price_currency || p.sale_price_currency || "",
    originalPrice: p.target_original_price || p.original_price || "",
    originalCurrency: p.target_original_price_currency || p.original_price_currency || "",
    discount: p.discount || "",
    evaluationRate: p.evaluate_rate || "",
    latestVolume: p.lastest_volume ?? null,
    shipToDays: p.ship_to_days || "",
    category: p.second_level_category_name || p.first_level_category_name || "",
    videoUrl: p.product_video_url || ""
  };
}
