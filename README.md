# LifePlan Studio — Cloudflare deployment

A UK financial-planning workspace: one static page (`public/lifeplan.html`) plus a small Cloudflare Worker (`src/worker.js`) for live market data. There's no build step and no dependencies.

## What the worker serves
- `/` — the planner.
- `/api/market/status | price | quote | history | search` — live prices through **Alpha Vantage** (`ALPHA_VANTAGE_API_KEY`) or **Twelve Data** (`TWELVE_DATA_API_KEY`, used first if both are set). Keys stay on the server.
- `/api/market/fx` — free ECB exchange rates (no key).
- `/api/market/overview` — Bank Rate (Bank of England), CPI (ONS) and exchange rates (no key).
- `/api/sync/*` — cloud sync is off on this deployment; plans save in the browser and can be exported.

## One-time setup (automatic deploys from GitHub)
1. In Cloudflare: **My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template**. Copy the token. Note your **Account ID** (Workers & Pages overview, right-hand side).
2. In this GitHub repo: **Settings → Secrets and variables → Actions → New repository secret**, add:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `ALPHA_VANTAGE_API_KEY`
3. Go to **Actions → Deploy to Cloudflare → Run workflow** (it also runs on every push to `main`).
4. The site goes live at `https://lifeplan-studio.<your-subdomain>.workers.dev`. Add a custom domain under the worker's **Settings → Domains & Routes** if you want one.

Check it: `https://<your-site>/api/market/status` should show `"configured": true`.

## Deploy from your own computer instead
```
npx wrangler login
npx wrangler secret put ALPHA_VANTAGE_API_KEY
npx wrangler deploy
```
