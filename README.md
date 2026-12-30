# SignalBench

Autonomous, file-backed daily developer benchmark and affiliate telemetry experiment.

- **Cloud Layer ($0)**: GitHub Actions (daily data snapshot, telemetry sync, static build, API publishing) + Cloudflare Pages/Workers/D1.
- **Brain Layer ($0 extra API fee)**: Antigravity Scheduled Automation running daily at `08:30 Asia/Taipei` using subscriber quota, writing every decision to `decisions/YYYY-MM-DD-cycle.md`.

## Day-0 Setup Checklist (~15 minutes, one-time)

### 1. Push Repository to GitHub
```bash
gh repo create signal-bench --public --source=. --remote=origin --push
```

### 2. Create Cloudflare D1 Database & Pages Project
```bash
npx wrangler d1 create signal-bench-clicks
npx wrangler d1 execute signal-bench-clicks --remote --file=worker/schema.sql
```
Paste the returned `database_id` into `worker/wrangler.toml`, set a random stats token (`npx wrangler secret put STATS_API_TOKEN` inside `worker/`), and update `config/site.json` if your Pages/Worker URLs differ.

### 3. Configure GitHub Repository Secrets & Variables
- **Secrets** (`Settings -> Secrets and variables -> Actions -> Secrets`):
  - `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID`
  - `STATS_API_TOKEN` (same random token set on the Cloudflare Worker)
  - `DEVTO_API_KEY` (from DEV.to Settings -> Extensions -> Generate API Key)
  - `BLUESKY_APP_PASSWORD` (optional; from Bluesky Settings -> App Passwords)
  - `THREADS_ACCESS_TOKEN` (optional; from Meta Threads API App Dashboard; lasts 60 days, see "Threads token" in `AGENT_PLAYBOOK.md`)
- **Variables** (`Settings -> Secrets and variables -> Actions -> Variables`):
  - `TRACKER_BASE_URL` (e.g. `https://signal-bench-tracker.<your-subdomain>.workers.dev`)
  - `BLUESKY_HANDLE` (optional, e.g. `signalbench.bsky.social`)
  - `THREADS_USER_ID` (optional; Threads stays off without it. Only articles from `startDate` in `config/threads.json` on are posted)
  - `ENABLE_PAGES_DEPLOY` (`true` after Cloudflare Pages project is created)
  - `ENABLE_WORKER_DEPLOY` (`true` after `database_id` is set)
  - `PUBLISH_DRY_RUN` (`true` to test, then `false` to publish live)

### 4. Swap In Approved Affiliate Links Anytime
Edit `state/affiliates.json` and paste your approved `affiliateUrl` (ElevenLabs, DigitalOcean/Impact, RunPod/PartnerStack, Vultr). Push once and every historical `/go/<tool>` link begins tracking commissions automatically.

## Local Commands
```bash
npm run collect:snapshot
npm run ledger:update
npm test
npm run validate
npm run build
DRY_RUN=true npm run publish
```
