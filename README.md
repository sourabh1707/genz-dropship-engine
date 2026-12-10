# GenZ Dropship Engine

A Cloudflare Worker-powered product testing platform with editable product landing pages and an admin dashboard.

## Features

- Public homepage: `/`
- Product pages: `/p/<slug>`
- Admin dashboard: `/admin`
- Public active catalogue API: `GET /api/catalog`
- Protected product management API: `GET/PUT /api/admin/products`
- Health endpoint: `/health`
- AliExpress OAuth callback: `/aliexpress/callback`

## Required Cloudflare setup

### 1. Create the D1 database

In Cloudflare Dashboard, open **Workers & Pages → Storage & Databases → D1 SQL Database** (or **Storage & Databases → D1**), then create a database named:

`GENZ_PRODUCTS_DB`

### 2. Create the products table

Open the new D1 database's SQL Console and run the SQL in:

`migrations/0001_create_products.sql`

This creates the `products` table and its active-products index.

### 3. Bind D1 to the Worker

Open **Workers & Pages → genz-dropship-engine → Settings → Bindings → Add → D1 database**.

Set:

- Variable name: `DB`
- D1 database: `GENZ_PRODUCTS_DB`

Save the binding and deploy the Worker.

### 4. Add the admin secret

Under **Settings → Variables and Secrets**, add a Worker Secret:

- Name: `ADMIN_TOKEN`
- Value: a unique, randomly generated password of at least 32 characters.

Do not put this value in GitHub, source code, or chat.

## Admin use

1. Open `/admin`.
2. Enter the `ADMIN_TOKEN` value.
3. Add, edit, publish or unpublish products.
4. Changes are saved in the D1 `products` table.
5. Each active product is available at `/p/<slug>`.

The starter catalogue in `config/products.json` is used as a fallback when the D1 table is empty. The first successful save through the dashboard persists the catalogue in D1.

## Product fields

- `slug`: unique lowercase URL slug
- `title`: product title
- `subtitle`: short supporting line
- `description`: product description
- `price`: selling price
- `currency`: GBP, INR, USD or EUR
- `image`: optional HTTP(S) image URL
- `active`: whether the product page is publicly listed
- `buttonText`: non-transactional CTA text until checkout is implemented

## Local development

```bash
npm install
npm run dev
```

For local development, configure a local D1 database binding named `DB` and set `ADMIN_TOKEN` in `.dev.vars`. Never commit real secrets.

## AliExpress read-only research integration

The admin dashboard includes a read-only AliExpress Dropshipper research panel:

- Recommendation feed: `aliexpress.ds.recommend.feed.get`
- Product detail lookup: `aliexpress.ds.product.get`
- Buyer freight calculation: `aliexpress.logistics.buyer.freight.calculate`
- Save selected feed candidates to the D1 `supplier_products` research table

### Additional setup

Run `migrations/0002_create_supplier_products.sql` and `migrations/0003_create_aliexpress_oauth.sql` in the same D1 SQL Console. The third migration creates one-time OAuth state storage and the encrypted token record.

Add Cloudflare Worker Secrets `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, and `ALIEXPRESS_TOKEN_ENCRYPTION_KEY`. Generate the encryption key as 32 random bytes encoded as 64 hexadecimal characters (for example, on Windows PowerShell: `$bytes = New-Object byte[] 32; $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($bytes); [BitConverter]::ToString($bytes).Replace('-', '').ToLower()`). Do not share it or commit it. The admin dashboard has a **Connect AliExpress** button that starts server-side OAuth. Access and refresh tokens are encrypted with AES-GCM before being stored in D1. `ALIEXPRESS_SESSION` is no longer manually configured.

OAuth uses the AliExpress overseas authorization endpoint and signed IOP token endpoints under `https://api-sg.aliexpress.com/rest`. Product research API calls remain a separate adapter and must be validated against the exact Dropshipping API permission group and method documentation before treating product-feed results as production-ready.

The recommendation feed is a feed/bestseller interface, not a general keyword search. Category ID is optional. Feed data may include product ID, title, image, product URL, shop URL, seller/shop IDs, target price/currency, original price, discount, evaluation rate, latest sales volume, category, video URL and a ship-to-days field. The separate freight method can return service, freight amount/currency and estimated delivery window. A feed's ship-to-days value is not proof of a UK warehouse or a guaranteed delivery date.

### Research API endpoints

All endpoints below require the admin bearer token:

- `GET /api/admin/aliexpress/status`
- `POST /api/admin/aliexpress/feed`
- `POST /api/admin/aliexpress/product`
- `POST /api/admin/aliexpress/freight`
- `POST /api/admin/aliexpress/save`

No AliExpress order placement, checkout, payment or fulfilment automation is enabled. Supplier order placement, payment and fulfilment automation are not enabled.

## Security

- Keep AliExpress credentials and `ADMIN_TOKEN` in Cloudflare Worker Secrets.
- Never expose secrets in browser code or GitHub.
- Admin API requires a bearer token.
- Validate product fields before writing to D1.
- Do not accept customer payments or place supplier orders until those workflows are implemented and tested.
