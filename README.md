# Torn Faction Attacks

A Cloudflare Worker and React dashboard that import Torn faction attack data into D1 and track war-level and member-level faction performance.

## What It Does

- Pulls faction attack data from the Torn API on a schedule.
- Stores immutable attack records in Cloudflare D1.
- Tracks active, scheduled, ended, and imported wars.
- Assigns attacks to the active war window.
- Builds summary tables for:
  - war totals
  - member war stats
- Exposes JSON API endpoints for the dashboard and admin controls.

### Events during wars

Events (including Halloween) can overlap real or termed wars. They run on their own
start/finish schedule and count stored faction attacks within the event window,
including attacks already assigned to a war. Starting, editing, finishing, or
deleting an event does not take over the war room or reassign war attacks. Event
windows still cannot overlap other events.

Attack totals refresh after each minute's attack import. Creating a Halloween
event immediately queues starting treat readings for every current member, even
when the event is scheduled for later. Collection begins in the background, with
the minute cron retrying failures and completing any remaining members. Saved
baselines appear as **Starting treats** on the event page and survive the event
start. Treats are checked again at the start, then every 6 or 12 hours, with a
final reading at the finish. Missing readings are never assumed to be zero.

The Halloween graph also shows chain progress and successful attacks on a right-hand
scale, separate from the treats-gained scale on the left. Treats appear as one point per
6- or 12-hour collection window from event start, keeping the highest total and
the latest timestamp on ties. Final readings form their own collection. A monotone
line joins those points, so it never dips between rising totals or passes above a
reading, and no values are estimated between collections. Apply migration
`0186_add_event_chain_history.sql` before deploying this worker and dashboard change.
The **Successful attacks** line starts at 29 October 2026, 12:00 UTC, with no
earlier points. Each clock-hour total includes successful outgoing faction hits
from event start through that hour, so it keeps increasing across chain resets.
It is rebuilt from saved attacks on each refresh, automatically backfilling and
incorporating delayed imports without additional Torn calls. Migration
`0187_index_successful_attack_history.sql` indexes these time-bounded lookups.
The minute competition job backfills event start and subsequent clock-hour boundaries
from retained faction attacks, then saves each new hourly point without additional
Torn requests. Each point uses the latest successful outgoing hit completed at or
before its timestamp and less than five minutes earlier, including hits before the
event start. Missing or expired observations remain gaps rather than assumed zeros.
Backfills process up to 48 points per event per run; recent points are reconciled for
two hours and older gaps are retried hourly to accommodate delayed imports. Samples
stop at event finish and are removed when their event is deleted.

In Member performance, **All wars** excludes events; select **Events** to see event
totals separately without adding shared attacks twice.

Deploy migration `0181_independent_event_tracking.sql` before the new worker.
It adds the reporting view without changing existing ownership. The new worker's
first ingestion run releases legacy event ownership while preserving raw attacks
and event history. Apply the worker and dashboard changes together.

## Updating Pot returns

From the repository root, run the importer with Python 3.10 or newer and the
collector's latest cumulative CSV export.

```powershell
python scripts/import_pot_results.py "C:\Users\Dara\Downloads\Pot-results-latest.csv"
```

For separate batches, pass all CSV paths in the same command. Matching sequence
numbers from the same collector count once. The importer checks that the export
covers the previous history and reports conflicting rows before replacing the
dataset. Keep the raw exports for future imports.

The command updates `dashboard/src/assets/pot-returns/report.json`. It refits
the Gaussian bandwidth by leave-one-round-out cross-validation and updates the
charts, date range, and peak position. Commit the generated JSON and publish the
dashboard through its usual deployment process. The report contains aggregate
results and a history checksum. Winner names and scoreboard snapshots stay in
the original CSVs.

## Stack

- Cloudflare Workers
- Cloudflare D1
- Wrangler
- TypeScript
- Torn API v2

## Project Structure

```text
src/
  index.ts        Worker routes and scheduled handler
  ingestion.ts    Torn API import and war assignment
  wars.ts         War creation, import, listing, and lookup APIs
  reports.ts      Torn ranked war report fetch and validation helpers
  summaries.ts    War and member summary rebuilds
  enemyScouting.ts Enemy faction member/status/travel cache helpers
  auth.ts         Torn-key session authentication and admin lookup
  sql.ts          Shared SQL column lists and action windows
  constants.ts    API constants and faction settings
  types.ts        Worker, D1, and Torn API types
  utils.ts        Shared helpers

migrations/
  0002_create_torn_attack_tables.sql
  0003_rebuild_member_performance_tables.sql
  0004_add_war_event_fields.sql
  ...
```

The app schema starts in `0002_create_torn_attack_tables.sql`; later migrations reshape member performance, add event/termed-war fields, ranked war report fields, auth tables, enemy scouting/travel fields, raw respect totals, and schema cleanup.

## Configuration

The Worker expects:

- A D1 binding named `DB`
- A D1 binding named `STOCK_DB` for stock prices, history, preferences, and paper trading
- A secret named `TORN_API_KEY`
- Optional: a secret named `BSP_TORN_API_KEY` for BSP stat predictions
- Optional: a secret named `FFSCOUTER_API_KEY` for enemy stat estimates
- A shared secret named `MONITOR_TICKET_SECRET` for signing enemy hospital monitor WebSocket tickets

Set the Torn API key with:

```bash
npx wrangler secret put TORN_API_KEY
```

Set the BSP Torn API key with:

```bash
npx wrangler secret put BSP_TORN_API_KEY
```

Set the FFScouter key with:

```bash
npx wrangler secret put FFSCOUTER_API_KEY
```

`MONITOR_TICKET_SECRET` should be the same value used by the dedicated enemy hospital monitor Worker. Prefer Cloudflare Secrets Store for this shared secret so both Workers bind to the same account-level value:

```jsonc
"secrets_store_secrets": [
  {
    "binding": "MONITOR_TICKET_SECRET",
    "store_id": "a65cbe2569df4bbf8723b8911a5bdc67",
    "secret_name": "MONITOR_TICKET_SECRET"
  }
]
```

The home faction is currently configured in `src/constants.ts`:

```ts
export const HOME_FACTION_ID = 8803;
```

## Database

Stock storage uses a dedicated `torn_stocks_db` database. See
[stock database operations](docs/stock-database.md) for migrations, bindings, and recovery.
Use `npm run migrate:local` or `npm run migrate:remote` to apply both the core and
stock migration streams. The direct `wrangler ... DB` commands below apply only core migrations.

Apply migrations locally:

```bash
npx wrangler d1 migrations apply DB --local
```

Apply migrations to the remote D1 database:

```bash
npx wrangler d1 migrations apply DB --remote
```

The main app tables are:

- `attacks`
- `wars`
- `sync_state`
- `war_summary`
- `war_member_stats`
- `enemy_faction_members`
- `home_faction_members`
- `faction_activity_heatmap`
- `admin_users`
- `auth_sessions`

## API Endpoints

Admin and debug endpoints require an app session token:

```http
Authorization: Bearer <session-token>
```

Create a session by entering a Torn key on the dashboard admin page, or by calling:

```http
POST /api/auth/torn
```

Refresh an existing browser session with:

```http
GET /api/auth/me
Authorization: Bearer <session-token>
```

The Worker checks the key with Torn's `/v2/key/info` endpoint. Admin access is granted when the key belongs to faction `8803` and either:

- its Torn user ID exists in `admin_users`
- the key has `info.access.faction = true`, which automatically adds that Torn user ID to `admin_users`

Add or remove admins with D1 SQL:

```sql
INSERT INTO admin_users (torn_user_id) VALUES (123456);
DELETE FROM admin_users WHERE torn_user_id = 123456;
```

Health check:

```http
GET /api/health
```

Manually run ingestion:

```http
POST /api/run
```

Rebuild derived stats from raw attacks:

```http
POST /api/rebuild
```

List recent attacks:

```http
GET /api/attacks?limit=50
```

Create an active or scheduled event:

```http
POST /api/wars
```

Example body:

```json
{
  "name": "example-event",
  "practical_start_time": 1760000000,
  "enemy_faction_id": 12345,
  "war_type": "event"
}
```

Official `real` and `termed` wars are created automatically while live/upcoming, or imported after they finish.

Import a historical war:

```http
POST /api/wars/import
```

Example body:

```json
{
  "name": "old-war",
  "practical_start_time": 1759000000,
  "practical_finish_time": 1759086400,
  "enemy_faction_id": 12345,
  "war_type": "real",
  "torn_war_id": 40232
}
```

Import a historical event:

```http
POST /api/wars/import-event
```

Example body:

```json
{
  "name": "training-night",
  "practical_start_time": 1759000000,
  "practical_finish_time": 1759086400,
  "enemy_faction_id": 12345
}
```

End the active war:

```http
POST /api/wars/end
```

List wars:

```http
GET /api/wars
```

Filter wars by war type:

```http
GET /api/wars?war_type=termed
```

Get a war summary:

```http
GET /api/wars/:name
```

Get cached enemy scouting for a war:

```http
GET /api/wars/:name/enemy-scouting
```

Refresh enemy scouting for a war:

```http
POST /api/wars/:name/enemy-scouting
```

Compare home and enemy scouting:

```http
GET /api/wars/:name/scouting-comparison
```

Get activity heatmap data:

```http
GET /api/wars/:name/activity-heatmap
```

Get chain bonus hits for a war:

```http
GET /api/wars/:name/chain-bonuses
```

Recalculate one member's adjusted respect from the latest stored attacks:

```http
POST /api/wars/:name/members/:memberId/respect/recalculate
Authorization: Bearer <session-token>
```

No request body is required. URL-encode the war name and use the member's Torn user ID.
Members can recalculate their own stats; admins can recalculate any member's stats.
The response contains `{ ok, war, member, recalculated_at }`, where `member` is the
member's stored war-stat row with refreshed `respect_gained`, `respect_lost`,
`respect_lost_non_hospitalized`, raw respect totals, chain-bonus fields, and
`member_respect_limit_percent`. `recalculated_at` is a Unix timestamp in seconds.
War summary totals are updated and the war's cached responses are invalidated.

This uses the same practical war window and chain-bonus averages as scheduled
recalculations, including the war-wide fallback when an attacker has no ordinary
hits. It does not fetch new attacks from Torn or rebuild combat counts or buckets.
There is a 30-second cooldown per war/member (`429 COOLDOWN_ACTIVE` with
`retry_after_seconds`). Missing wars or member stat rows return `404`; a concurrent
war-stat rebuild returns `409 WAR_STATS_REBUILD_LOCKED`.

`refreshWarMemberRespect(env, war, memberId)` is exported from `src/warStats` and
shares an atomic 30-second cooldown and cache invalidation between HTTP and Discord.
Callers must authenticate the member before using this service.

Get attacks for a war:

```http
GET /api/wars/:name/attacks?limit=100
```

Get overall stats:

```http
GET /api/stats
```

Filter stats by war type:

```http
GET /api/stats?war_type=real
GET /api/stats?war_type=termed
GET /api/stats?war_type=event
```

## Discord dashboard roles

The dashboard automatically assigns two independent roles from the linked member's
roles in `DISCORD_GUILD_ID`, using `DISCORD_BOT_TOKEN`:

| Dashboard role | Discord role ID |
| --- | --- |
| Event organizer | `889777697268576276` |
| Officer | `1551674982701076621` |

Both roles currently grant **no additional permissions**. Neither implies the other;
a member can hold either or both. Existing Member/Admin authorization remains
separate, and Discord assignments never create an administrator.

`/api/auth/torn` and `/api/auth/me` return a `roles` array (`event_organizer`, `officer`)
based on the existing Torn-to-Discord link. Assignments appear beside the access
badge and refresh at login, page reload, and the existing 30-minute session check
while the dashboard is visible. Removing a Discord role or leaving the server
removes the corresponding assignment on the next check. Missing links, unavailable
bot configuration, or failed Discord checks return no assignments without blocking
ordinary login. These roles are resolved live; no database migration is required.

## Discord verification

Apply migration `0212_create_discord_verification.sql` before deploying the Worker
and dashboard. Register the updated command list with `npm run discord:commands:guild`
using the existing Discord bot token, application ID and guild ID. Give the bot
Manage Roles and Manage Nicknames and place it above the roles and members it manages.

In **Admin → Discord → Verification**, review the role matches and save
to enable the command. Leader and Co-leader come first, then positions with the most
Torn permissions. The initial draft matches unique role names. Saved settings
use Discord IDs. Linked guests never receive roles, only a nickname update. Home faction
members also receive the member role and up to 20 additional roles for their position.
The bot treats the selected roles as managed by verification, including roles
members already hold. Turning on cleanup removes obsolete managed roles when a
member next verifies. Roles under **Never remove these roles** can still be added
for a matching position but are never removed, even when someone leaves the faction.
**Strip roles from non-faction members** removes every other role, including ones
given by hand, when `/verify` finds someone outside the faction. Administrator and
integration roles are left alone, and nobody is checked until `/verify` runs for them.

Use `/verify` for your own account. Discord administrators can use
`/verify user:@member`. Both use the target's official Torn link, share a 30-second
cooldown per target and reply in the channel without pinging anyone. The command
runs only on request.

## Discord: `/bal`

In the configured faction Discord server, `/bal` returns an ephemeral reply
containing only the caller's faction money balance, for example `$1,234,567`.
The caller is resolved through the stored Discord-to-Torn member link and must
be a current home faction member. The command accepts no player ID. Missing or
ambiguous links and unavailable balances produce private explanatory messages.

The Worker calls `GET https://api.torn.com/v2/faction/balance?cat=current` with
the server's `TORN_API_KEY`, which needs limited access and faction API access
permissions ([Torn API documentation](https://www.torn.com/swagger.php#/Faction/getMyFactionBalance)).
It selects only the linked member's `money`; faction totals, other members,
usernames, and points are never included in the Discord reply. The API payload
is not stored. Discord receives an immediate ephemeral acknowledgement, then
the same private reply is edited when the lookup finishes.

After deploying the Worker, run `npm run discord:commands:guild` (or
`npm run discord:commands:global` if using global registration) to publish `/bal`.
The Worker requires `DISCORD_PUBLIC_KEY` and `DISCORD_GUILD_ID`; registration
requires `DISCORD_BOT_TOKEN` and `DISCORD_APPLICATION_ID`, plus `DISCORD_GUILD_ID`
for guild registration. No database migration is needed for this command.

## Discord: `/withdraw`

`/withdraw amount [deadline] [dm]` privately asks the bankers for money from the
caller's own faction balance. The bot never moves money itself.

- `amount` (required): `16m`, `1.5b`, `500k`, `16,000,000`, or `full` for the whole balance.
- `deadline` (optional): 15 minutes, 30 minutes, 1 hour or 2 hours. There is no deadline by default.
- `dm` (optional): sends the member a DM with the banker's Torn name and ID when their request is claimed. Off by default.

The caller is matched to a current faction member in the same way as `/bal`, and an
amount above their balance is refused. If Torn's balance lookup is down, a specific
amount still goes through with the balance marked "balance not verified". A member can have
one unclaimed request at a time and can cancel it until it is claimed. Running the
command again shows the open request.

The bankers' card shows the member's name and Discord mention, amount and balance, with
**Claim** and **Give money** buttons. A deadline or DM request appears only when the
member chose one. **Give money** stays after a claim, but is removed if the request is
cancelled or expires. The first banker to claim is expected to send the money, so there
is no second step or undo.
Claiming stops working at the deadline. The 15-minute maintenance run marks overdue
cards as expired and deletes closed requests after 30 days.

Setup:

1. Apply migration `0214_create_bank_requests.sql` before deploying the Worker and dashboard.
2. Give the bot View Channel, Send Messages and Embed Links in the bankers' private
   channel. To ping the role, it must be mentionable or the bot needs Mention Everyone there.
3. In **Admin → Discord → Banking**, choose the bankers' channel, then the Banker role
   under **Who gets pinged**. Requests are refused until a channel is
   chosen, and never use the default fallback. Turning off
   **Accept withdrawal requests** stops new ones.
4. Run `npm run discord:commands:guild` (or `npm run discord:commands:global` if using
   global registration) to publish `/withdraw`.

Anyone who can see the channel can claim requests, so limit its access to bankers.

## Discord: `/war me`

In the configured faction Discord server, `/war me` privately shows the caller's
successful attacks against the enemy, adjusted respect gained, raw respect
gained, and a **View war details** link. It resolves the caller through the stored
Discord-to-Torn link and requires current faction membership. The command uses the
current tracked war; it does not fall back to an old or upcoming war.

Respect is recalculated from stored attacks before replying, using the same
30-second per-war/member limit as the HTTP API. Discord is acknowledged immediately
with a private deferred response, then that reply is filled in. Missing links,
no ongoing war, no recorded member stats, cooldowns, and rebuild conflicts get
private explanatory messages. The link uses `DASHBOARD_BASE_URL`, defaulting to
`https://buttgrass.pages.dev`.

The Worker needs `DISCORD_PUBLIC_KEY` and `DISCORD_GUILD_ID` configured. After
deploying the Worker, register the updated command manifest with
`npm run discord:commands:guild` (or `npm run discord:commands:global` for the existing
global registration). The registration script requires `DISCORD_BOT_TOKEN` and
`DISCORD_APPLICATION_ID`, plus `DISCORD_GUILD_ID` for guild registration.

## Scheduled Ingestion

The Worker uses separate cron schedules for ingestion and heatmap sampling:

```json
"triggers": {
  "crons": ["* * * * *"]
}
```

Every minute, the ingestion run:

1. Ensures sync state exists.
2. Checks Torn's latest ranked war and creates a scheduled war if the faction is enlisted in a future war.
3. Activates any scheduled war that is due.
4. Fetches new Torn attacks with a small overlap window.
5. Inserts unseen attacks into D1.
6. Updates active war summaries when relevant attacks are imported.
7. Checks active termed wars with auto-end enabled against the latest Torn ranked war score.
8. Updates live official Torn scores and fetches the active war report once Torn marks the war ended.
9. Refreshes current enemy faction member statuses for active wars, including cached scouting status and travel estimates.

Every 15 minutes, the maintenance run samples faction member activity, updates cached revivable status, fetches missing ranked war reports for ended wars, retries missing FFScouter stat estimates, and refreshes missing networth estimates.

Daily personal-stats health reads saved missing member/date pairs from `daily_stats_attention_gaps`, rather than scanning snapshot history on dashboard polls. Migration `0206` seeds existing historical gaps once; database triggers maintain the affected pairs as collection and repairs write snapshots or queue entries. Status, errors and acceptance remain in their existing tables, and the existing personal-stats grace period still applies.

The first maintenance run at or after 06:15 UTC audits the previous seven completed UTC dates, after the overnight collection window. A successful audit runs once per day; failures retry on later maintenance runs. Older saved issues remain visible until repaired or accepted, and accepted issues retain their existing acceptance rules. Apply migration `0206` before deploying the Worker that reads the saved gaps; the migration is compatible with the previous Worker.

For termed wars, the latest Torn ranked war score is stored in `wars.official_home_score` and `wars.official_enemy_score`. If `official_home_score` reaches `faction_respect_limit`, the Worker records a `practical_finish_time` and rebuilds derived stats using that practical window for Buttgrass attacks.

If the latest Torn ranked war has a future `start` time, the Worker creates a scheduled `real` war using Torn's war ID and enemy faction ID. If a different scheduled war already exists, the sync skips creating another one.

## Development

Install dependencies:

```bash
npm install
```

Run type/deploy checks:

```bash
npm run check
```

Run locally:

```bash
npm run dev
```

Deploy:

```bash
npm run deploy
```

This applies migrations before deploying the Worker. Migration `0203` retains
`retaliation_board_state` so the previous Worker can continue syncing retaliation
alerts during deployment or if deployment fails. The new Worker no longer reads
that table; remove it in a later release after this Worker is deployed.

## Dashboard

The React dashboard lives in `dashboard/` and is intended to be deployed with Cloudflare Pages. It shows recorded wars, member breakdowns, enemy status/scouting/travel panels, activity heatmaps, ranked war report validation, discrepancy drilldowns, member attack lists, and admin controls for the testing workflow.

Install dashboard dependencies:

```bash
cd dashboard
npm install
```

Run dashboard locally:

```bash
npm run dev
```

Build dashboard:

```bash
npm run build
```

Cloudflare Pages settings:

```text
Root directory: dashboard
Build command: npm run build
Build output directory: dist
```

Set this Pages environment variable so the dashboard knows where the Worker API is:

```text
VITE_API_BASE_URL=https://torn-faction-attacks.moose-3065754.workers.dev
```

## Notes

Admin and mutation endpoints require a dashboard auth session. The current admin model is intentionally lightweight while the project is still changing.

