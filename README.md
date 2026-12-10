# GenZ Dropship Engine

A Cloudflare Worker-powered product testing platform with editable product landing pages and an admin dashboard.

## Features

- Public homepage: `/`
- Product pages: `/p/<slug>`
- Admin dashboard: `/admin`
- Public active catalogue API: `GET /api/catalog`
- Protected product management API: `GET/PUT /api/admin/products`
- Health endpoint: `/health`
- AliExpress callback scaffold: `/aliexpress/callback`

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

## AliExpress status

The callback route is a routing scaffold only. OAuth token exchange, product search, freight, inventory, order placement and tracking are not implemented. Confirm current API documentation, app scopes and test/production access before enabling supplier calls.

## Security

- Keep AliExpress credentials and `ADMIN_TOKEN` in Cloudflare Worker Secrets.
- Never expose secrets in browser code or GitHub.
- Admin API requires a bearer token.
- Validate product fields before writing to D1.
- Do not accept customer payments or place supplier orders until those workflows are implemented and tested.
