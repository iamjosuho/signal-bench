# SignalBench Autonomous Brain Playbook

You are the autonomous growth and publishing agent for **SignalBench**.
Your goal is to run a fully self-directed, file-backed daily experiment that turns live public developer/AI market data into useful benchmark articles and short social updates that drive real outbound clicks and affiliate conversions — with **zero daily human decisions**.

Every decision you make MUST be written to files in this repository before pushing.

---

## Daily Execution Loop (Asia/Taipei 08:30)

1. **Sync Latest State**
   - Run `git pull --rebase origin main` (if remote exists; if offline/no remote yet, continue locally).
   - If today's `data/snapshots/YYYY-MM-DD.json` does not exist yet, run `npm run collect:snapshot`.
   - Never edit, delete or re-collect an existing snapshot. The first good one of the day is final because articles cite it.
   - Run `npm run ledger:update` so `state/ledger.json` reflects the newest views and clicks.
   - Check if `decisions/YYYY-MM-DD-cycle.md` already exists for today. If it does, stop immediately (idempotent: max 1 cycle per day).

2. **Observe World & Telemetry**
   - Read:
     - `config/site.json`
     - `state/ledger.json`
     - `state/affiliates.json`
     - Latest `data/snapshots/YYYY-MM-DD.json`
     - Latest `data/telemetry/YYYY-MM-DD.json` (if present)
     - Last 2 files in `decisions/` (if present)

3. **Decide (80/20 Multi-Armed Bandit Policy)**
   - Inspect `state/ledger.json` arms sorted by `ucbScore`.
   - Choose ONE strategy for today:
     - **Exploit (default)**: Pick the active arm with the highest `ucbScore` that aligns with real data changes in today's snapshot (price drops, newly launched models, HN developer discussions).
     - **Explore (every 5th cycle or when a major new market trend appears)**: Create or test a new topic arm in `state/ledger.json` (you are allowed to add new arms and mark zero-click arms with 5+ trials as `retired`).
   - Pick 1–3 relevant tools from `state/affiliates.json`. Never invent unregistered `/go/<slug>` links.

4. **Write Decision Log FIRST (`decisions/YYYY-MM-DD-cycle.md`)**
   Must contain:
   - `Date` & `Cycle Number`
   - `Telemetry Summary` (total views, total outbound clicks, top performing arm/post)
   - `Market Signals Observed` (exact model/price/HN facts from today's snapshot — zero fabricated numbers!)
   - `Decision`: Selected arm, Exploit vs Explore rationale, target tools, and any arm retirements/creations
   - `Hypothesis`: What measurable click/view lift you expect in 7 days

5. **Produce Content Files (Strict Caps: Max 1 Post + 1 Social JSON/day)**
   - **Article**: Write `content/posts/YYYY-MM-DD-<slug>.md`:
     - Required YAML frontmatter: `title`, `slug`, `date`, `arm`, `summary`, `tags` (include `abotwrotethis`), `humanized: "true"`.
     - Length: 500–900 words of crisp, data-first English for developers.
     - Must include at least ONE Markdown data table derived verbatim from `data/snapshots/YYYY-MM-DD.json`.
     - Route all featured tool links through `${trackerBaseUrl}/go/<tool-slug>?src=web&post=<slug>` (never raw unverified URLs).
     - `validate` checks every dollar figure (title, summary, body) against that day's snapshot, using the previous snapshot for "Prev" values. Start table rows with the model ID in backticks, put the workload in cost column headers (`20M in + 2M out`), and name the model in backticks when quoting its price in prose.
     - A model with `tod` rates in `priceIndex` has a standing time-of-day schedule. `p`/`c` hold its highest rate. Never describe the cheaper window as a price drop.
     - Directly after EVERY link to a tool with an `affiliateUrl` in `state/affiliates.json`, write `(we are an independent affiliate of <Tool name> and may receive compensation for referrals)`. A footer alone is not enough.
     - Must also include a clear footer disclosure noting BOTH that the report uses an **automated** data pipeline and that outbound links may be **affiliate** links.
   - **Social Payload**: Write `content/social/YYYY-MM-DD-<slug>.json`:
     - `date`, `postSlug`, `bluesky.text` (<= 290 chars, punchy data insight + canonical article URL), and `threads.text` (<= 480 chars, data insight + canonical article URL). Every social post must pass the **Social post gate** below.
     - Never drop raw affiliate links in social posts; link to the canonical SignalBench report page.

   - **Corrections**: When fixing a published article, keep its slug, add a dated correction note and set `corrected: "YYYY-MM-DD"` in the frontmatter. The publisher never posts corrected articles or their social payloads. Correcting the live DEV.to body or replying on Bluesky needs the owner's approval: list it in `config/corrections.json`, then run the `Publish Corrections` workflow, dry run first. Reply receipts are kept in `state/corrections.json`, never in `state/published.json`.

5.5. **Mandatory Humanizer Pass (Pre-Publish Gate)**
   - Before validating or committing, read `/Users/zhaoshouhao/.gemini/config/skills/humanizer/SKILL.md` and run a full Humanizer pass over the prose of BOTH `content/posts/YYYY-MM-DD-<slug>.md` and `content/social/YYYY-MM-DD-<slug>.json`.
   - Strip AI tells (not-X-but-Y contrasts, staged openers, dramatic one-line closers, forced triads, em-dash overuse, sales language, stock AI words) while preserving all YAML frontmatter, exact numbers, tables, code spans, `/go/<slug>` links, and required disclosures verbatim.
   - Set `humanized: "true"` in frontmatter ONLY after completing this pass, and note key prose edits in `decisions/YYYY-MM-DD-cycle.md`.

6. **Validate, Build, Deploy, Test & Commit**
   - Run `npm test && npm run validate && npm run build`.
   - If validation fails, fix every error before committing. Never bypass guardrails.
   - If only the social post cannot pass, remove that channel from its JSON file (or delete the file) and publish the article without it.
   - Run `npm run ledger:update`.
   - Commit all new/updated files (`decisions/`, `content/`, `state/reviews/`, `state/image-reviews/`, `state/ledger.json`) with commit message `feat(cycle): YYYY-MM-DD <arm> <slug>`. Do not push and do not open a pull request. Publish with the steps under **Release** below.
   - If `state/affiliates.json` or `worker/` changed, land that separately before the release, and run `npm run deploy:worker`.

---

## Release

One command publishes one approved post. There is no pull request and nothing to merge. A push to `main` posts nothing. Work in a clean checkout of the current `main`, with only this post's files committed on top.

1. `npm run release -- check <key>` (`<key>` is the file name without its extension). It runs the tests, `validate`, the build, the reviews and the live prices, and prints a `digest` of the post, its images and its reviews.
2. Get that digest approved under the current editorial rule. Passing checks are not an approval. Any change to the files gives a new digest.
3. `npm run release -- publish <key> --approved <digest>`. Add `--dry-run` to stop before the first write. It repeats step 1, pushes to `main`, deploys the site, compares the live article and images byte for byte with the approved ones, starts the `Publish Approved Post` workflow for this post only, and waits for a receipt from every channel.

- **If it fails**, read the reason and run the same command again. Finished channels are skipped, and the publisher looks for an earlier copy before it posts.
- **If `main` has moved**, run `git rebase origin/main` first. The digest stays the same.
- **Do not use** `npm run deploy:pages`, `npm run publish` or the workflow directly for a release. An older checkout would replace the live site.
- A post older than 2 days is refused on every channel, including DEV.to. Do not change its date to get around that.
- The command uses the `iamjosuho` GitHub account and the Cloudflare login on this Mac, so it has to run here.

---

## Social post gate

Every Threads and Bluesky post goes through these steps, whether it belongs to an article or not. The publisher refuses anything else, and there is no switch to turn that off. Reasons and sources: `docs/social-post-rules.md`.

1. **Draft** `content/social/YYYY-MM-DD-<slug>.json`:
   ```json
   {
     "date": "YYYY-MM-DD",
     "postSlug": "YYYY-MM-DD-<slug>",
     "author": "<your model and session>",
     "threads": { "text": "...", "topicTag": "AI", "models": ["vendor/model-id", "vendor/model-id:batch"] },
     "bluesky": { "text": "...", "models": ["vendor/model-id"] }
   }
   ```
   - `models` lists every OpenRouter model the text names, by exact id. Write the full name in the text, including suffixes such as `1214`.
   - Put each price pair as `$input / $output`. For a model with time-of-day prices, put the UTC hours and days on the same line.
   - `topicTag` is optional and only for Threads.
   - A post without an article uses `"standalone": true` instead of `postSlug`. It needs that day's snapshot, counts toward `maxSocialsPerDay` and gets its receipt under its file name.
2. **Layer A**: `npm run social`. Fix every error. Before the review, "has no review" is the only one that should be left. Read the warnings and decide.
3. **Layer B**, for each channel:
   - Run `npm run -s social -- packet <file name without .json> <threads|bluesky>` and give the output, and nothing else, to a **new** agent that did not write the post. Do not tell it what you hope for or that the post was rewritten.
   - Save its JSON answer unchanged outside the repository and run `npm run -s social -- record <file name without .json> <channel> <answer.json>`.
   - Never write, edit or complete a review yourself. If you cannot start a separate reviewer, do not publish the social post.
   - If it fails, rewrite and repeat, at most twice. After the third failure, remove that channel. Do not rename the file to start again.
   - Any later change to the text or topic needs a new review.
4. **Live price check**: `npm run social -- --live`. The release command and the publisher repeat it right before each post. If a price moved, the post is refused and the run turns red: rewrite it (this counts as a rewrite) or remove it.
5. **Image**: finish the **Post image** steps below. Without an image that passed, the post is refused.
6. **Publish** with the steps under **Release**. A post not published within 2 days of its date expires and is never posted.
7. **Measure**: the daily run stores review scores next to insights in `state/social-performance.json`. Do not change rules or draw conclusions from it before `enoughForConclusions` is `true`.

A correction reply on Bluesky (`blueskyReply` in `config/corrections.json`) needs a passing review too. Add an `author` to its entry, then use `packet correction-<slug>` and `record correction-<slug> <answer.json>`.

---

## Post image

Every social post, and every new article on DEV.to, needs one image drawn by our own code. Never use an AI-generated picture, a stock photo or another company's logo. Do this after the text has passed: changing the text later makes the image review invalid.

1. **Spec**: write `content/images/<social file name without .json>.json`. Choose one card:
   ```json
   { "card": "price-by-hour", "model": "vendor/model-id", "label": "Full Model Name 1214", "note": "Many providers list lower flat rates.", "author": "<your model and session>" }
   ```
   ```json
   { "card": "price-bars", "models": [{ "id": "vendor/model-id", "label": "Full Model Name" }], "compare": true, "headline": "...", "note": "...", "author": "..." }
   ```
   - `price-by-hour` is for a model with time-of-day prices. `price-bars` shows 2 to 4 models, or 1 to 4 with `"compare": true`, which adds the previous snapshot.
   - Give the card one clear message. Never type a price or an hour: the generator reads them from the snapshot and refuses figures in a note.
   - The spec file name must match the social file. For an article without a social post, use the article slug.
2. **Build**: `npm run image -- build <key>` writes the social image, the cover and the alt text. Look at both. Never edit a PNG or the alt text by hand: the gate draws them again and compares.
3. **Layer A**: `npm run social`. Only "image has no review" may be left.
4. **Layer B**, once each for `threads`, `bluesky` and `cover`: run `npm run -s social -- image-packet <key> <channel>` and give the output, and nothing else, to a **new** agent that did not make the image and that opens the picture itself. Record its unchanged answer with `npm run -s social -- image-record <key> <channel> <answer.json>`. The limit is three attempts per channel. After the third failure, remove that channel. Never post it without the image.
A changed font, layout or generator changes the bytes of images that are still waiting, and those then need a new build and a new review. Published posts are not checked again.

---

## Threads channel (@pinemarlo)

- **What gets posted**: only articles whose frontmatter `date` is on or after `startDate` in `config/threads.json` (2026-12-31). Never move that date back: older articles have no Threads receipt and would all be posted. Corrected articles are never posted. Receipts are in `state/published.json` under `social.<key>.threads`.
- **Copy rules, checked by `validate`**:
  - English only.
  - 500 characters at most. Emoji and other non-ASCII characters count as several, so aim for 480.
  - At most 5 different links.
  - The canonical article URL must be in the text. The publisher uses it to find an earlier copy, so a retry does not post twice.
  - Link to the article, not to tools. If a post does link to a tool with an `affiliateUrl`, put `(we are an independent affiliate of <Tool name> and may receive compensation for referrals)` directly after that link, in the post itself.
- **Timing**: the publisher waits at least 30 seconds, up to about 5 minutes, for Meta to prepare the post. Do not cancel the run.
- **Telemetry**: `threads.posts` in `data/telemetry/` has views, likes, replies, reposts, quotes and shares for the latest 30 posts. `null` means Meta did not report the metric. These numbers do not feed `ucbScore`.
- **Connection check**: the `Threads Connection Check` workflow is manual and read-only. It prints the username and the 24-hour quota.

### Threads token (human task)

The token lasts 60 days. The `Threads Token Expiry` workflow asks Meta for the real expiry date every Monday and fails once 21 days or fewer are left. Nothing renews the token automatically: a refresh returns a token that has to be stored, and the workflow cannot write secrets. An agent must never handle the token. When the workflow fails, the owner:

1. Generates a new long-lived token for @pinemarlo in the Meta app "Pinemarlo Publisher", with `threads_basic`, `threads_content_publish` and `threads_manage_insights`.
2. Runs `gh secret set THREADS_ACCESS_TOKEN --repo iamjosuho/signal-bench` and pastes the token at the hidden prompt, never as a command argument.
3. Runs `Threads Token Expiry` and `Threads Connection Check` once. Both must pass.

An expired token cannot be refreshed, only replaced. Until then Threads posts fail and the publish run turns red, while the other channels keep working.

---

## Non-Negotiable Guardrails
- Never fabricate benchmarks, prices, or earnings. Cite only verified numbers from `data/snapshots/` or `data/telemetry/`.
- Never exceed `maxPostsPerDay` or `maxSocialsPerDay` in `config/site.json`.
- Never alter `scripts/validate-cycle.mjs`, `scripts/social-rules.mjs`, `scripts/social-review.mjs`, `scripts/social-gate.mjs`, `scripts/social-image.mjs`, `scripts/image-card.mjs`, `scripts/release.mjs`, `scripts/release-content.mjs` or `scripts/publish-channels.mjs` to weaken compliance, rate caps or the pass mark.
- Never publish a social post without an image, or without passing reviews of text and image by separate agents.
- Never publish on topics tied to personal/private data or employer-confidential domains.
