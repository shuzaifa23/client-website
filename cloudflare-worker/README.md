# PIN Enterprises — Cloudflare Worker + D1 / KV Sync Backend (₹0 Free)

Always-on, zero-sleep serverless storage API for `https://www.pinenterprises.live/dashboard.html`.

* **Primary storage:** Cloudflare **D1** (SQLite — strongly consistent so simultaneous saves from Vijay, Vignesh, and the shop tablet never suffer eventual-consistency lag; keeps 1 previous snapshot in `prev_state_json`).
* **Fallback storage:** Cloudflare **KV** (if bound as `PLANT_KV` instead of `DB`).
* **Cost:** **₹0/month** on Cloudflare Workers Free + D1 Free tier.

---

## Option A: Deploy via Terminal (Wrangler CLI — 2 Minutes)

From inside `cloudflare-worker/`:

```bash
cd cloudflare-worker
npx wrangler login
npx wrangler d1 create pin-plant-db
```

1. Copy the `database_id` printed by `wrangler d1 create pin-plant-db` into `wrangler.jsonc`.
2. *(Optional)* Run `npx wrangler d1 execute pin-plant-db --remote --file=./schema.sql` (the Worker also creates `plant_states` automatically on first request).
3. *(Optional)* Add a shared passcode:
   ```bash
   npx wrangler secret put SYNC_SECRET
   ```
4. Deploy:
   ```bash
   npx wrangler deploy
   ```
5. Copy your Worker URL (for example `https://pin-plant-sync.<your-subdomain>.workers.dev`) into **Dashboard → Settings → Cross-Device Cloud Sync**.

---

## Option B: Deploy Entirely in Browser (Cloudflare Dashboard — Zero CLI)

1. Sign in at **dash.cloudflare.com** → **Storage & Databases → D1 SQL Database → Create Database** named `pin-plant-db`.
2. Go to **Workers & Pages → Create Worker** (e.g. `pin-plant-sync`), click **Edit code**, paste the entire contents of `src/index.js`, and click **Deploy**.
3. Open your Worker's **Settings → Bindings → Add → D1 Database**:
   * Variable name: `DB`
   * D1 Database: `pin-plant-db`
   *(Or bind a KV namespace with Variable name `PLANT_KV`.)*
4. Copy the Worker URL (`https://pin-plant-sync.<your-subdomain>.workers.dev`) into **PIN Enterprises Dashboard → Settings → Cross-Device Cloud Sync**, set a Plant Sync ID, and click **Connect & Sync Now**.
5. Click **Copy Phone / Owner Sync Link** and **Copy Counter Tablet Billing Link** to configure Vicky's phone and the shop tablet in one tap.
