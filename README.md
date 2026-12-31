# Budget planner

A monthly budgeting app in pounds: log income and spending, set a limit for each category, track bills and subscriptions, save towards goals and see six-month reports. It is a single page (`public/index.html`) served by a tiny Cloudflare Worker, with no build step and no dependencies.

Data is saved in the browser (localStorage). Use **Options → Download backup / Restore backup** to move it between devices on this deployment.

## Automatic deploys from GitHub
1. In Cloudflare: **My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template**. Note your **Account ID** (Workers & Pages, right-hand side).
2. In this repo: **Settings → Secrets and variables → Actions**, add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
3. **Actions → Deploy to Cloudflare → Run workflow** (it also runs on every push to `main`).

The site goes live at `https://budget-planner.<your-subdomain>.workers.dev`.

## Deploy from your own computer
```
npx wrangler login
npx wrangler deploy
```
