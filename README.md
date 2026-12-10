# GenZ Dropship Engine

A Cloudflare Workers-based backend for a JSON-driven dropshipping storefront.
The architecture is intended to remain supplier-independent, with AliExpress
as the first connector candidate.

## Current status

- Worker health endpoint: `GET /health`
- AliExpress callback route scaffold: `GET /aliexpress/callback`
- OAuth token exchange: not implemented yet
- Product search, freight, inventory, order placement and tracking: not implemented yet

The SDK request classes seen in the supplied Java SDK are evidence of API
interfaces in that SDK; they do not prove that this app has permission to call
those operations. Verify the approved app's API permissions and current
authorization/signing documentation before implementing calls.

## Local development

Requirements: Node.js and npm.

```bash
npm install
npm run dev
```

Test:
- `http://localhost:8787/health`
- `http://localhost:8787/aliexpress/callback`

## Cloudflare Git deployment

Connect this repository to the existing Cloudflare Worker through the Workers
& Pages Git integration.

Recommended project settings:

- Repository: `sourabh1707/genz-dropship-engine`
- Production branch: `main`
- Root directory: repository root
- Build command: `npm install`
- Deploy command: `npx wrangler deploy`
- Preview command: `npx wrangler dev`

The repository's `wrangler.toml` defines the Worker entry point. After Git
integration is active, commits pushed to the configured production branch
should trigger Cloudflare deployments. Confirm deployment status in the
Cloudflare dashboard after each push.

For a manual deployment:

```bash
npx wrangler login
npm run deploy
```

Worker URL:
`https://genz-dropship-engine.<your-subdomain>.workers.dev`

Callback URL:
`https://genz-dropship-engine.<your-subdomain>.workers.dev/aliexpress/callback`

Register the callback URL only after the Worker is deployed and the route has
been tested. Use the exact URL shown by Cloudflare.

## Secrets

Store production credentials with Cloudflare Worker Secrets, not in Git:

```bash
npx wrangler secret put ALIEXPRESS_APP_KEY
npx wrangler secret put ALIEXPRESS_APP_SECRET
npx wrangler secret put ALIEXPRESS_ACCESS_TOKEN
```

Do not paste secrets into chat, source files, `.toml`, or GitHub.

## Planned implementation

1. Confirm AliExpress app authorization flow, scopes, signing rules and callback parameters.
2. Implement OAuth state validation and token exchange.
3. Add product search/details, inventory and freight query.
4. Normalize supplier products into our own JSON catalogue.
5. Add checkout/order creation only after shipping, payment and compliance checks.
6. Add tracking webhooks/polling and order status management.

## Security notes

- Never expose supplier credentials to browser code.
- Validate webhook signatures where the provider supports them.
- Validate callback state and prevent replay before exchanging authorization codes.
- Do not automatically place paid orders until the customer payment and supplier order flow are verified.

## Deployment trigger

Deployment trigger commit: 2026-12-10. This documentation-only change is intended
to trigger the connected Cloudflare Workers Build on the `main` branch.
