# GenZ Dropship Engine

A Cloudflare Worker-powered product testing platform with JSON-configured product pages and an admin dashboard.

## Features

- Public homepage: `/`
- Product pages: `/p/<slug>`
- Admin dashboard: `/admin`
- Public active catalogue API: `GET /api/catalog`
- Protected product management API: `GET/PUT /api/admin/products`
- Health endpoint: `/health`
- AliExpress callback scaffold: `/aliexpress/callback`

## Required Cloudflare setup

The dashboard requires two runtime configuration items:

1. **KV namespace binding**
   - Create a Cloudflare Workers KV namespace, e.g. `GENZ_PRODUCTS`.
   - Open this Worker → Settings → Bindings → Add → KV namespace.
   - Variable name: `PRODUCTS_KV`.
   - Select the namespace you created.
2. **Worker Secret**
   - Add a secret named `ADMIN_TOKEN`.
   - Use a long, unique random value (at least 32 characters).
   - Do not put this value in GitHub or share it in chat.

The Worker uses the KV namespace to persist catalogue changes. The JSON file at `config/products.json` is the initial fallback catalogue until KV has a saved catalogue.

## Admin use

1. Open `/admin`.
2. Enter the `ADMIN_TOKEN` value.
3. Add, edit, publish or unpublish products.
4. Changes are saved to the Cloudflare KV namespace.
5. Each active product is available at `/p/<slug>`.

## Product JSON fields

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

For local admin testing, configure `PRODUCTS_KV` with a local KV namespace and set `ADMIN_TOKEN` in `.dev.vars`. Never commit real secrets.

## AliExpress status

The callback route is a routing scaffold only. OAuth token exchange, product search, freight, inventory, order placement and tracking are not implemented. Confirm current API documentation, app scopes and test/production access before enabling supplier calls.

## Security

- Keep AliExpress credentials and `ADMIN_TOKEN` in Cloudflare Worker Secrets.
- Never expose secrets in browser code or GitHub.
- Admin API requires a bearer token.
- Validate product fields before writing to KV.
- Do not accept customer payments or place supplier orders until those workflows are implemented and tested.
