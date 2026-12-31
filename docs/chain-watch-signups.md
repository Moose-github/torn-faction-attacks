# Chain watch sign-ups

The independent watch is available at `/chain-watch` after signing in. It shares
the same D1 schedule with the Discord bot; it does not depend on a war or event.

## Live faction monitoring

A watch activates the shared faction chain monitor at its start time. Monitoring
uses the existing faction attack ingestion feed, including attacks without a war
assignment and chains which began before the watch. No separate attack poller is
created. The existing Torn chain endpoint remains the fallback when stored hits
are stale and the confirmation source before warnings.

The monitor has one faction state and one faction alarm. An enabled current war
can also request monitoring; disabling or ending that war does not stop a running
watch, and finishing the watch does not stop monitoring needed by the war. A
future watch does not activate monitoring early. Finishing all active requests
stops the monitor on its next tick or alarm. A dropped chain does not finish the
schedule or cancel assignments.

`GET /api/chain-watch/live` returns member-authenticated faction state, server
time, activation sources and computed countdown/status without fetching Torn.
The existing War Room endpoints remain compatibility views, and the Discord
chain-status control reads the faction monitor without requiring a war.

The page displays a live panel above the sign-up sheet with chain count, a
server-synchronised countdown, last hit, current/next watcher and monitoring
freshness. It polls the stored live endpoint every 15 seconds while visible and
on focus, independently of roster requests. The countdown ticks each second;
stale data or a failed refresh hides it, and local expiry waits for a monitoring
update before calling the chain dropped. Historical sheets never supply watcher
names for a different active watch.

The Discord roster, hourly slots and Live panel share the same coverage labels.
Upcoming assignments show **Scheduled**, or **Ready ✅** after check-in. During
the hour, a confirmed watcher shows **🟢 On watch**, an unconfirmed assignment
shows **🟠 Not checked in**, and an unfilled slot shows **🔴 Cover needed**.
The current hour is labelled separately from coverage; the dashboard uses a blue
highlight. Cancelled and ended slots never show active coverage. The Live panel
labels the human assignment **Current shift** and the healthy automated monitor
**Monitoring**.

Readiness comes from the stored confirmation for the current assignment revision
and applies across consecutive hours, including midnight. Reassignment, splits
and merges invalidate obsolete confirmations using the existing reminder rules.
Deleting a reminder does not erase its check-in record. Check-in confirms declared
readiness, not continuing activity; payments still count completed assigned hours.
Confirmation immediately queues and refreshes every Discord sheet touched by the
shift. Failed edits remain queued for the minute cron; the dashboard reads the
new status on its next normal refresh (every 15 seconds while visible or on focus).

The 60-second warning and 30-second critical warning each post a new Discord
message. When a chain drops, its existing live status message is edited to show
**Chain Watch DROPPED**. Its ID and final chain details are retained until that
edit succeeds; failed edits retry without creating a replacement post. This also
applies when a cron confirms the drop or a lower chain count has a new hit after
the previous chain's timeout, establishing a replacement chain. A lower count
whose hit belongs to the previous timer is treated as stale, even if it arrives
later or its returned timer has expired. The monitor retains the latest count,
timer, message ID and warning history. Attacks finishing in the same second are
ordered by chain count before attack ID. Warning cleanup also ignores lower
counts inside the warned timer.

Incomplete live responses cannot confirm a drop. Warnings are never held back
waiting for Torn: only positive live evidence (a later timer or an ended chain)
cancels one. If the live check fails, is incomplete or returns a backwards
count, the warning is sent on schedule from the last known timer and chain
count, but no threshold event is recorded without a successful confirmation.
If Torn cannot be reached to confirm a drop, the check retries every 15
seconds (and on each minute cron) rather than immediately, so an outage cannot
spin the alarm or drain the Torn key pool. The next chain gets a new status
message once it exceeds 100 hits.
Finalizing an existing status uses the status channel route and still happens
when new alerts are muted. If no status message exists, the separate drop alert
retains its configured route and enable setting.

The warning, critical and dropped messages use Discord Components V2 cards with
orange, red and blue accents respectively. The heading contains the alert stage,
with the chain count, last hit and timeout/drop time in the body. Mentions follow
the card; new warning posts notify through the existing allowed-mentions rules.
The dropped status edit does not create a new notification post.

Each warning cycle also retains its warning/critical message IDs and original
channel or thread IDs. When an attack saves the chain, the latest alert becomes
`Chain saved by M00SE with 21 seconds remaining`. The attacker and seconds left
come from the first saving attack and the warned timer's expiry, even when several
attacks arrive in one ingestion batch. If live chain data arrives first, cleanup
waits for the saving attack's details. A dropped cycle instead becomes
`Chain length 543 was dropped`.

If a critical message was sent, it is edited first and the earlier warning is
then deleted. With only one alert, that alert is edited and retained. These short
summaries remove the original card and mentions without sending another message.
Failed edits or deletes retain their IDs and exact summary for retries, including
after another warning cycle or the end of the watch. Already deleted messages are
treated as cleaned. This cleanup is separate from the persistent status message.
Migration `0173` must be applied before deploying this behavior; older warning
messages cannot be cleaned automatically because their IDs were not recorded.

Each alert keeps its configured user/role mentions and appends the current slot's
assigned watcher using their linked Discord account, without changing alert
subscriptions. The assignment is read at alert time, including at
hourly handovers and after admin reassignment; an already mentioned watcher is
included only once. Cancelled/unassigned slots, inactive watches and missing or
invalid Discord links add no watcher. The global chain-alert enable setting is
still respected, and an assignment lookup failure does not prevent the ordinary
alert from being delivered.

`chain_watch_missed_check_in` is available as a separate "Chain watch missed
check-in" alert setting, channel route and optional member subscription. Its
global toggle defaults to enabled; member subscriptions default to off, with no
role mentions preconfigured. The existing one-minute schedule job posts a fresh
check-in reminder in the **same channel/thread as the sheet**, three minutes
before the upcoming shift. It explicitly mentions the assigned watcher's linked
Discord account and includes an **I'm ready** button. Only that currently
assigned faction member can confirm; an ordinary text reply is not a check-in.
Consecutive hours assigned to the same person form one shift, even across daily
sheets. The first shift of a future watch also receives its reminder.

If unconfirmed one minute before the shift, a fresh missed check-in message uses
**Admin → Discord → Discord alerts → Chain watch missed check-in**: its enabled setting,
channel/thread route (falling back to the default route), mentions and optional
subscriptions. The reminder itself always goes to the sheet channel and does not
depend on this alert toggle or route. No backup roles are selected automatically.
Late confirmation updates both messages and removes the reminder button without
changing the scheduled shift time. Reassignment/cancellation invalidates old
buttons; completed shifts stop escalating.
The missed check-in embed shows the watcher and `Shift: HH:MM - HH:MM UTC`,
without the watch name or dates.
After check-in, its title becomes **Chain watch - Resolved** without the warning
symbol, and the confirmation time includes seconds in the viewer's local timezone.

At one minute before the shift, the missed alert shows **Takeover available in:
30s** without a button. At 30 seconds before the shift, a persistent alarm edits
that same message to remove the waiting text and add **Take over**, without another
ping. The alarm uses a separate check-in-named object in the existing alarm
namespace; it does not change the faction chain monitor's timer. The server also
rejects takeovers before this deadline. A check-in during the wait resolves the
alert and prevents the button from appearing. Cron retries missed edits, and a
warning delivered after the deadline includes the button immediately. The wait
text is updated when the button becomes available, rather than every second.
A linked current faction member can open a private confirmation showing the remaining shift, then
choose **Confirm takeover** to take those hours and check in immediately. The
confirmation expires after five minutes, at shift end, or when its scope changes.
Takeovers include the current unfinished hour and subsequent contiguous hours;
completed hours keep their original assignments. The two-hour/break rule still
applies, including adjacent hours across daily sheets. Delivery-problem alerts
do not offer takeover, and the assigned watcher uses their original **I'm ready**
button to check in.

The first successful check-in or takeover wins. Confirmation rechecks membership,
assignment revision, the remaining hours and the original check-in atomically;
stale buttons and competing confirmations cannot overwrite it. A takeover updates
the shared roster, so future chain alerts mention the replacement. Both the old
reminder and missed alert show `Watcher: ~~Original~~ → Replacement`, remove their
buttons, and the missed alert becomes **Chain watch - Resolved** with the takeover
time (including seconds). Original-watcher check-in uses the same resolved title
without striking through their name. Discord edit failures retry through cron.
Completed takeover records preserve the original check-in, replacement and time;
expired unconfirmed attempts are removed. Apply
`0157_add_chain_watch_takeovers.sql` before deploying these controls.

After confirmation, the reminder becomes one compact block: the watch name and
**Chain watch check-in** heading, `Watcher: Name - Ready ✅`, and
`Shift: HH:MM - HH:MM UTC`. The original ping line and check-in button are removed.
This public update confirms success without a separate private message. Rejected
or failed check-ins still show a private error message.

Confirmed **Ready** reminders are deleted five minutes after their shift ends.
Cancelled or reassigned check-ins delete the old reminder and any associated
alert five minutes after cancellation. Both eligible message formats end with
`Message cleanup: <relative time>`; Discord updates the countdown automatically.
Changes to a continuing shift's end time update the confirmed reminder's deadline.

Cleanup runs in the existing minute job, so deletion occurs on the first tick
after the displayed time. It retains database records and message IDs, records
successful deletions, retries failures and treats already-removed messages as
complete. Existing eligible messages are also picked up after migration `0155`.
Unconfirmed ended reminders and ordinary missed/resolved alerts are retained;
when a retained alert's reminder is removed, its link falls back to the sheet
channel. Cancellation cleanup removes the alert before its linked reminder.

These times are checked each minute. Late assignments or recovered delivery are
picked up on the next tick, with at least two minutes to respond after successful
delivery. If the reminder cannot be sent or the member has no linked Discord
account, the backup alert reports a **delivery problem**, rather than accusing
the watcher of missing a reminder they never received. Failed sends retry;
durable records, leases and Discord nonces prevent repeated successful alerts.
Apply `0153_add_chain_watch_check_ins.sql` before deploying the Worker. The
interaction uses the existing Discord endpoint; no new command registration or
attack polling is required.

`chain_watch_unfilled_slot` is a separate "Chain watch unfilled slot" alert. The
one-minute schedule job warns when an unassigned slot is one hour from starting,
including before the watch itself starts. If a slot becomes empty, a watch is
created, or delivery resumes during that final hour, it warns on the next tick.
Assigned, cancelled, finished and already-started slots are excluded. The message
uses a red embed with `Slot: HH:MM - HH:MM UTC`, a relative start time and a direct
link to that slot's daily Discord sheet. Configured mentions remain in the message
content so they can notify. If the sheet has not been published, the link opens its
Discord channel. Each cron tick refreshes the sheets before sending warnings.

Delivery defaults to enabled and uses its own configured alert route or the
server's default route. Member subscriptions default to off; admin mentions and
subscriptions use the usual settings. A stored per-slot marker prevents repeated
warnings, including after assignment changes. Failed delivery retries until the
slot starts; a lease and stable Discord nonce protect overlapping ticks and
recent retries. Roster publication failures do not block these alerts.

Migration `0148_create_faction_chain_watch_state.sql` preserves the current
legacy monitor's message ID and warning markers. Legacy per-war alarms retire
after the Worker upgrade; the next ingestion tick schedules the faction alarm.
The old state table remains available for historical war reads.

## Unattended chains

Any chain above 100 starts the shared monitor by itself, once its latest hit has been
ingested, and keeps it running until 15 minutes after the last stored hit. If no watch,
war, event, or manual protection is requesting monitoring, its warnings, status card,
and drop alert still post, but mention nobody. Mentions return as soon as one of those
requests monitoring.

## Manual chain protection

Admin → Discord → Other includes a persistent **Protect any active chain** switch.
It defaults to off. When enabled, it requests the shared faction monitor independently
of wars, events, and scheduled watches, and keeps waiting for new chains after a drop.
Turning it off removes only this manual request; any active war, event, or watch
continues to request monitoring. Existing thresholds and Discord delivery settings apply.

The admin-only `/api/admin/chain-watch/protection` endpoint supports GET for current
live status and POST with `{ "enabled": true }` or `{ "enabled": false }`. Changes
reconcile monitoring immediately. Apply migration `0189_add_manual_chain_protection.sql`
before deploying the Worker, then deploy the dashboard.

## Threshold event history

Migration `0185_record_chain_watch_threshold_events.sql` adds an internal event
log for confirmed 60-second warnings and 30-second critical thresholds. Recording
starts after deployment; no historical counts are inferred. The page's hourly
slots show **Warnings (60s)** and **Critical (30s)** columns to admins, including
on finished watches. These are totals for each watch/hour, including unassigned
coverage and earlier assignments; they do not reattribute the underlying events
to a replacement watcher. Zero means no recorded events, not evidence of full
monitoring before recording began. Counts refresh with the roster.

Only authenticated `/api/admin/chain-watch` reads and mutation responses include
the counts. Member endpoints and Discord roster reads omit them. There are no
changes to Discord messages or watch summaries.

Each row in `chain_watch_threshold_events` stores the faction, timer reset and
expiry, chain length, level and observation time, plus a snapshot of the active
watch, hourly slot, assigned Torn user and assignment revision. The snapshot uses
the time of live confirmation, including at hourly handovers, rather than an
estimated earlier threshold crossing. Later reassignment, check-in changes and
message cleanup do not rewrite history. An unfilled slot retains its watch/slot
with no assigned user; events outside an active, non-cancelled slot have no watch
attribution. Discord linking and check-in are not required for attribution.

The existing watcher lookup captures the assignment without an extra awaited
database request. Persistence starts in a retained background task after the
Discord attempt and next-alarm scheduling; a failed send also retains the task.
Slow or failed history writes never hold up alerts. Writes retry up to three
times independently, then log a failure; an extended database outage can leave
gaps in this history. If the watcher lookup itself fails, the background task
attempts attribution for the observation's hour using the then-available roster.

The log follows the existing monitor's eligibility (chains above 100 hits).
Only successful live timer confirmations with time remaining are recorded;
failed Torn requests and already-expired timers do not infer missed events.
Discord permissions, routes, delivery failures and muted alerts do not control
recording. Each faction/timer-reset/level has one row; the earliest confirmed
observation wins even if background writes complete out of order. If a delayed
confirmation first sees 30 seconds or less, both levels are recorded, even when
the warning delivery is still retrying. A saving hit starts a new timer cycle, so
two warning cycles and one critical threshold produce three rows. Apply the
migration before deploying the Worker.

## Discord commands

New watches post a rules/info embed in the invoking channel or thread before
their first roster. Its heading is just the watch name, with no page-link button.
It includes the faction's rules: no more than
two consecutive shifts, $10m per completed assigned hour after the watch finishes,
enough energy to hit (including when watching abroad), no bounties, hitting with
1–2 minutes remaining and leaving a full five-minute timer at handover. The rules
are in `WATCH_INFO_TEXT` in `src/chainWatchAnnouncements.ts`.

An unsent info message blocks the initial rosters and cron reminders until its
delivery succeeds. Once it is sent, roster delivery failures do not block the
normal check-in or unfilled-slot alerts. Existing watches keep their current
message order when migration `0154` is applied.

- `/chain-watch create name:<name> [start] [finish]` posts in the invoking channel.
- `/chain-watch setfinish finish:<time|ongoing>` targets the only unfinished watch.
  Finish is required: select a time or **No finish — continue daily sheets**.
  Typing `ongoing` also removes the finish. This works only before the watch ends.
- Time options offer the next 24 whole hours in a dropdown, labelled with UTC
  and today, tomorrow, or the date. Typing filters the suggestions.
- Time-only inputs such as `18` or `18:00` mean the next occurrence strictly
  after now for start/setfinish, or strictly after the chosen start for create's
  finish. Start `23:00`, finish `02:00` spans midnight; matching hours mean 24 hours.
- Dates display as `DD-MM-YY`, with time in `HH:00 UTC`. Enter a full date as
  `DD-MM-YY HH:00` for scheduling further ahead; two-digit years mean 2000–2099.
  Existing `YYYY-MM-DD HH:00` and ISO UTC inputs remain accepted.
  Selected suggestions store the displayed date/time,
  and command replies show the full resolved dates. An explicit date that has
  passed is rejected, rather than moved to the next day.
- Start defaults to the next whole hour. Each Discord sheet covers one UTC date:
  the first starts at the chosen hour and ends at midnight; following days cover
  00:00–24:00. With no finish, tomorrow's sheet is published at 12:00 UTC today.
  Creation after noon publishes tomorrow alongside today's partial sheet.
  A watch starting on a future date initially publishes just its first day.
- With a fixed finish, generate the full schedule as daily sheets, with the final
  day's slots ending at the finish time.
- Setting a finish cancels slots beginning at or after that time and preserves
  earlier assignments. Extending an unfinished watch reopens cancelled slots
  without restoring their assignments. Returning it to `ongoing` resumes noon
  publication: cancelled future days reopen as they become due, while active
  assignments and past history remain intact. An empty Discord command is rejected.
  The page's existing explicit confirmation of a next-hour finish is unchanged.

Both commands are **temporarily public for testing**, in the configured faction
server only. To restore administrator-only commands, set
`CHAIN_WATCH_COMMANDS_PUBLIC_FOR_TESTING = false` in `src/discordCommands.ts`,
deploy the Worker, and re-register the commands. That one constant controls both
the command manifest and the server permission check. Website admin checks are
never relaxed by this flag.

## Player and admin actions

Discord rosters have a compact name and date heading, a plain filled count on the next line,
hourly UTC ranges (e.g. 00:00 - 01:00), and Sign up, Leave slots, and Open page
buttons. Sign up and Leave slots each open one private message with the sheet's
date, time-only dropdown choices, and a Confirm button. Confirm enables after a valid selection; changing
the selection and confirming both update that same message. Each Discord user
has one active claim/leave message across all sheets. Opening another immediately
invalidates the previous one and attempts to delete it. An expired Discord token
or delivery failure can prevent deletion, but the old controls remain unusable.
Inactive private messages expire after ten minutes; an alarm attempts to remove
them and discards stored webhook credentials. Both platforms use the existing
Torn/Discord links.

Selections are bound to the user, private message and latest selection token.
Changing a selection invalidates the previous token, including when the new
selection is invalid. A per-user `ChainWatchSessions` Durable Object serializes
state changes and Discord responses and ignores out-of-order interaction IDs.
Completed messages cannot regain working controls. Interrupted or failed reply
updates close the session; reopen from the roster to continue. Confirmation tokens
are consumed in the same D1 transaction as the assignments to prevent replay.

All buttons disappear from a Discord sheet when it has no future, non-cancelled
slots left to edit (23:00 UTC for a full day).

Cancelled slots are hidden from Discord rosters. When every slot on a day is
cancelled, its Discord message is deleted. The day, slots and assignment history
remain in the database and on the page. Deletion failures retry on the next sync;
extending an unfinished watch republishes any day whose slots reopen.

The current slot has a green dot on Discord and a green highlight on the page.
The indicator moves with the hour and never highlights cancelled slots.

The **Chain** selector in the page's top panel lists current, upcoming and finished
watches, including their names and start dates. Selecting a chain shows all its
sheets in chronological order with UTC date dividers. Assignments and cancelled
slots remain visible in past sheets, with a link to each day's Discord roster
where it still exists. The selected chain can be bookmarked or shared using the page URL.
The **Current watch** link returns to the current/latest schedule. The live
panel continues to show the current faction chain while browsing history.

Finished watches include a **Watch summary** above **Hourly slots**, listing each
watcher and their number of completed assigned hourly slots across all sheets.
Cancelled, unfilled and not-yet-ended slots are excluded. Counts use assignments,
not check-in confirmations, and are sorted highest first, then by watcher name.
All viewers see **Watcher Name**, **Watcher ID**, **Num Shifts** and **Payment**,
calculated at the default rate of $10,000,000 per shift. Admins also see a **Pay**
column with an **Add Money** link to Torn's faction controls, containing that
watcher's player ID and total payment amount. The link opens in a new tab;
the dashboard does not send or record payments.

When the watch's scheduled finish is reached, the minute job posts a **Watch
summary** in the sheet's original channel/thread. It lists each watcher's name,
shift count and payment using the page's calculation, without watcher IDs or
admin payment links.
This is a snapshot of assignments at publication time; later admin corrections
remain visible on the page via the **Open page** button. An ongoing watch has no
summary until a finish is set and reached; a dropped chain alone does not end it.

Large summaries are split across numbered messages. Payload snapshots, saved
message IDs, per-watch leases and stable Discord nonces let retries resume after
the last successful page. Routine refreshes do not repeat completed announcements.
Migration `0154` queues summaries for existing unfinished watches, while previously
finished watches are marked complete to avoid posting a historical backlog.

Players can claim multiple future slots, with a maximum of two consecutive hours
and at least one hour off. The rule also spans sheet boundaries. Started and past
slots are locked. Website admins can replace assignments and override time/break
restrictions. Cancelled slots and the single-watch restriction cannot be overridden.

Slot updates use D1 transactions and SQLite triggers to protect capacity,
ownership, current faction membership, started slots and breaks under concurrency.
If a multi-slot claim fails, none of that selection is saved.

The page refreshes every 15 seconds while visible and on focus. Changes request an
immediate Discord refresh; a separate minute cron retries missed updates and
publishes successor sheets. Per-sheet leases prevent concurrent message edits;
dirty counters retain changes made during an in-flight edit. Discord failures do
not discard assignments. Deleted rosters with non-cancelled slots are recreated
when next refreshed.
Expired sheets keep their final refresh pending until it succeeds, even if sync
misses the first hour after expiry. After that refresh removes "Current hour",
clean expired sheets no longer need hourly updates.

On reconciliation, an unfinished watch with the old rolling layout is converted
transactionally to daily sheets. Existing slot times, assignments, cancellation
history and pending confirmations are preserved. Existing Discord messages are
reused for their original UTC date, and any newly split day gets its own message.
Already published days are filled out to midnight for an ongoing watch.
No schema migration is needed for this conversion.

## Release steps

1. Apply D1 migrations through `0156_refresh_chain_watch_roster_on_check_in.sql` to the target database.
2. Deploy the Worker and dashboard. The existing `DISCORD_GUILD_ID`,
   `DISCORD_BOT_TOKEN`, and `DISCORD_PUBLIC_KEY` configuration is reused.
   Worker deployment applies Durable Object migration `v3` and binds
   `CHAIN_WATCH_SESSIONS`; the session safeguards require no additional D1
   migration. Private pickers opened before this deployment must be reopened
   from the roster. Public roster buttons and existing assignments are preserved.
3. Register commands with `npm run discord:commands:guild` (or the existing global
   registration workflow), supplying `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`
   and, for guild registration, `DISCORD_GUILD_ID` through the environment.
4. The bot needs View Channel, Send Messages and Embed Links in the chosen channel.
   For threads it also needs Send Messages in Threads.

The automated tests use an in-memory SQLite database and a fake Discord transport;
they do not post to the live Discord server. The SQLite adapter requires Node 22.13+
or a newer Node release with `node:sqlite` available.
