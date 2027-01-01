-- Canonical current D1 schema snapshot.
--
-- Keep this file updated when adding migrations so the clean current-state
-- schema is easy to review. Do not apply this file to existing databases:
-- Cloudflare D1 migration history lives in migrations/ and remains the source
-- of truth for deployed databases.
-- Data migration 0174 converts legacy repeat war names to ordinal suffixes.
-- Data migration 0215 enables retaliation role mentions for role 1119319338864869398.

CREATE TABLE admin_access_revocations (
  torn_user_id INTEGER PRIMARY KEY,
  revoked_by INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE admin_users (
  torn_user_id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE discord_alert_subscription_settings (
  alert_key TEXT PRIMARY KEY,
  subscribable INTEGER NOT NULL CHECK (subscribable IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE alert_settings (
  alert_key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  configurable INTEGER NOT NULL DEFAULT 1 CHECK (configurable IN (0, 1)),
  scope TEXT NOT NULL DEFAULT 'global',
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE attacks (
  id INTEGER PRIMARY KEY,
  war_id INTEGER,
  code TEXT,
  started INTEGER,
  ended INTEGER,

  attacker_id INTEGER,
  attacker_name TEXT,
  attacker_level INTEGER,
  attacker_faction_id INTEGER,
  attacker_faction_name TEXT,

  defender_id INTEGER,
  defender_name TEXT,
  defender_level INTEGER,
  defender_faction_id INTEGER,
  defender_faction_name TEXT,

  result TEXT,
  respect_gain REAL DEFAULT 0,
  respect_loss REAL DEFAULT 0,
  chain INTEGER,

  is_interrupted INTEGER,
  is_stealthed INTEGER,
  is_raid INTEGER,
  is_ranked_war INTEGER,

  m_fair_fight REAL,
  m_war REAL,
  m_retaliation REAL,
  m_group REAL,
  m_overseas REAL,
  m_chain REAL,
  m_warlord REAL,

  fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ingest_run_id TEXT,
  stats_pending INTEGER NOT NULL DEFAULT 1 CHECK (stats_pending IN (0, 1)),
  event_id INTEGER,

  FOREIGN KEY (war_id) REFERENCES wars(id)
);

CREATE TABLE auth_sessions (
  token TEXT PRIMARY KEY,
  torn_user_id INTEGER NOT NULL,
  access_level TEXT NOT NULL CHECK (access_level IN ('member', 'admin')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE retaliation_claim_signals (
  opening_attack_id INTEGER PRIMARY KEY,
  target_id INTEGER NOT NULL,
  claimant_torn_user_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('dashboard', 'tampermonkey')),
  attack_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE retaliation_opportunities (
  target_id INTEGER PRIMARY KEY,
  opening_attack_id INTEGER NOT NULL,
  attack_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  code TEXT,
  started INTEGER,
  ended INTEGER NOT NULL,
  attacker_id INTEGER NOT NULL,
  attacker_name TEXT,
  attacker_faction_id INTEGER,
  attacker_faction_name TEXT,
  defender_id INTEGER,
  defender_name TEXT,
  defender_faction_id INTEGER,
  defender_faction_name TEXT,
  result TEXT NOT NULL,
  respect_gain REAL DEFAULT 0,
  respect_loss REAL DEFAULT 0,
  m_retaliation REAL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE retaliation_discord_messages (
  opening_attack_id INTEGER PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  discord_message_id TEXT,
  discord_channel_id TEXT,
  last_rendered_hash TEXT,
  last_edited_at INTEGER,
  finalized_at INTEGER,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0
);

-- Retained for the previous Worker during the migration-first deployment.
CREATE TABLE chain_watch_state (
  war_id INTEGER PRIMARY KEY REFERENCES wars(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'stored',
  current_chain INTEGER,
  reset_at INTEGER,
  timeout_at INTEGER,
  last_hit_id INTEGER,
  last_hit_at INTEGER,
  last_hit_attacker_name TEXT,
  last_hit_defender_name TEXT,
  last_hit_result TEXT,
  scheduled_alarm_stage TEXT,
  scheduled_alarm_at INTEGER,
  warning_60_sent_at INTEGER,
  warning_30_sent_at INTEGER,
  drop_sent_at INTEGER,
  alert_chain INTEGER,
  alert_reset_at INTEGER,
  discord_message_id TEXT,
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_chain_watch_state_enabled
  ON chain_watch_state (enabled, timeout_at);

CREATE TABLE faction_chain_watch_state (
  inactive_alarm_synced_version INTEGER,
  manual_enabled INTEGER NOT NULL DEFAULT 0 CHECK (manual_enabled IN (0, 1)),
  timer_version INTEGER NOT NULL DEFAULT 0,
  faction_id INTEGER PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'stored',
  current_chain INTEGER,
  reset_at INTEGER,
  timeout_at INTEGER,
  last_hit_id INTEGER,
  last_hit_at INTEGER,
  last_hit_attacker_name TEXT,
  last_hit_defender_name TEXT,
  last_hit_result TEXT,
  scheduled_alarm_stage TEXT,
  scheduled_alarm_at INTEGER,
  warning_60_sent_at INTEGER,
  warning_30_sent_at INTEGER,
  drop_sent_at INTEGER,
  alert_chain INTEGER,
  alert_reset_at INTEGER,
  discord_message_id TEXT,
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE chain_watch_warning_cycles (
  faction_id INTEGER NOT NULL,
  reset_at INTEGER NOT NULL,
  timeout_at INTEGER NOT NULL,
  chain_length INTEGER NOT NULL,
  warning_message_id TEXT,
  warning_channel_id TEXT,
  critical_message_id TEXT,
  critical_channel_id TEXT,
  outcome_text TEXT,
  resolved_at INTEGER,
  edited_message_id TEXT,
  warning_deleted_at INTEGER,
  lease_token TEXT,
  lease_until INTEGER,
  last_error TEXT,
  target_ids TEXT,
  PRIMARY KEY (faction_id, reset_at)
);

CREATE TABLE chain_watch_threshold_events (
  faction_id INTEGER NOT NULL,
  reset_at INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('warning_60', 'warning_30')),
  timeout_at INTEGER NOT NULL,
  chain_length INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  watch_id TEXT,
  slot_start_at INTEGER,
  assigned_to INTEGER,
  assignment_revision INTEGER,
  PRIMARY KEY (faction_id, reset_at, stage)
);

CREATE INDEX idx_chain_watch_threshold_events_watch
  ON chain_watch_threshold_events (watch_id, slot_start_at, assigned_to, stage);
CREATE INDEX idx_chain_watch_threshold_events_member
  ON chain_watch_threshold_events (assigned_to, observed_at);

CREATE TABLE data_health_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ingestion_warn_seconds INTEGER NOT NULL DEFAULT 600,
  ingestion_critical_seconds INTEGER NOT NULL DEFAULT 1800,
  maintenance_warn_seconds INTEGER NOT NULL DEFAULT 2700,
  maintenance_critical_seconds INTEGER NOT NULL DEFAULT 7200,
  daily_stats_lag_warn_days INTEGER NOT NULL DEFAULT 1,
  daily_stats_lag_critical_days INTEGER NOT NULL DEFAULT 2,
  stale_daily_members_warn INTEGER NOT NULL DEFAULT 1,
  stale_daily_members_critical INTEGER NOT NULL DEFAULT 5,
  api_error_rate_warn_percent REAL NOT NULL DEFAULT 5,
  api_error_rate_critical_percent REAL NOT NULL DEFAULT 15,
  api_rate_limited_warn INTEGER NOT NULL DEFAULT 1,
  api_rate_limited_critical INTEGER NOT NULL DEFAULT 5,
  stock_freshness_warn_seconds INTEGER NOT NULL DEFAULT 300,
  stock_freshness_critical_seconds INTEGER NOT NULL DEFAULT 1800,
  stale_stocks_warn INTEGER NOT NULL DEFAULT 1,
  stale_stocks_critical INTEGER NOT NULL DEFAULT 5,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE discord_admin_alert_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alert_key TEXT NOT NULL,
  subscription_type TEXT NOT NULL CHECK (subscription_type IN ('user', 'role', 'everyone', 'here')),
  discord_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(alert_key, subscription_type, discord_id)
);

CREATE TABLE discord_travel_tracker_state (
  tracker_key TEXT PRIMARY KEY CHECK (tracker_key IN ('target', 'home')),
  enabled INTEGER NOT NULL DEFAULT 1,
  war_id INTEGER,
  target_source TEXT,
  faction_id INTEGER,
  destination_key TEXT,
  display_name TEXT,
  message_id TEXT,
  content_hash TEXT,
  last_synced_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE discord_travel_tracker_target (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  faction_id INTEGER NOT NULL,
  faction_name TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_refreshed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE enemy_faction_members (
  member_id INTEGER PRIMARY KEY,
  faction_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  level INTEGER,
  position TEXT,
  days_in_faction INTEGER,
  company_type TEXT,
  company_rating INTEGER,
  company_id INTEGER,
  ff_battlestats INTEGER,
  ff_battlestats_updated_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  networth INTEGER,
  networth_updated_at INTEGER,
  bsp_battlestats INTEGER,
  bsp_battlestats_updated_at INTEGER,
  networth_attempted_at INTEGER,
  networth_attempt_count INTEGER NOT NULL DEFAULT 0,
  networth_error TEXT,
  networth_key_source TEXT
);

CREATE TABLE enemy_big_hitters (
  war_id INTEGER NOT NULL,
  faction_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (war_id, member_id)
);

CREATE TABLE enemy_hit_stat_snapshots (
  war_id INTEGER NOT NULL,
  faction_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  snapshot_date TEXT NOT NULL,
  snapshot_kind TEXT NOT NULL,
  requested_at INTEGER,
  rankedwarhits INTEGER,
  attackhits INTEGER,
  temphits INTEGER,
  piercinghits INTEGER,
  slashinghits INTEGER,
  clubbinghits INTEGER,
  mechanicalhits INTEGER,
  h2hhits INTEGER,
  retals INTEGER,
  specialammoused INTEGER,
  rankedwarhits_timestamp INTEGER,
  attackhits_timestamp INTEGER,
  temphits_timestamp INTEGER,
  piercinghits_timestamp INTEGER,
  slashinghits_timestamp INTEGER,
  clubbinghits_timestamp INTEGER,
  mechanicalhits_timestamp INTEGER,
  h2hhits_timestamp INTEGER,
  retals_timestamp INTEGER,
  specialammoused_timestamp INTEGER,
  attempted_at INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  key_source TEXT,
  completed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (war_id, faction_id, member_id, snapshot_date)
);

CREATE TABLE enemy_member_activity_samples (
  war_id INTEGER NOT NULL,
  faction_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  date TEXT NOT NULL,
  interval_index INTEGER NOT NULL,
  is_recently_active INTEGER NOT NULL DEFAULT 0,
  last_action_status TEXT,
  last_action_timestamp INTEGER,
  sampled_at INTEGER NOT NULL,
  PRIMARY KEY (war_id, faction_id, member_id, date, interval_index)
);

CREATE TABLE enemy_member_live_status (
  member_id INTEGER PRIMARY KEY,
  faction_id INTEGER NOT NULL,
  is_revivable INTEGER,
  status_state TEXT,
  status_description TEXT,
  last_action_status TEXT,
  last_action_timestamp INTEGER,
  plane_image_type TEXT,
  travel_origin TEXT,
  travel_destination TEXT,
  travel_signature TEXT,
  travel_detected_at INTEGER,
  travel_started_after INTEGER,
  travel_started_before INTEGER,
  estimated_arrival_at INTEGER,
  estimated_arrival_earliest INTEGER,
  estimated_arrival_latest INTEGER,
  travel_trip_destination TEXT,
  travel_trip_type TEXT,
  travel_trip_inferred_at INTEGER,
  status_updated_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE enemy_push_activity_snapshots (
  war_id INTEGER NOT NULL,
  faction_id INTEGER NOT NULL,
  bucket_start INTEGER NOT NULL,
  total_members INTEGER NOT NULL,
  online_count INTEGER NOT NULL,
  idle_count INTEGER NOT NULL,
  offline_count INTEGER NOT NULL,
  recently_active_count INTEGER NOT NULL,
  offline_idle_to_online_count INTEGER NOT NULL,
  enemy_attacks_last_5m INTEGER NOT NULL DEFAULT 0,
  hospital_count INTEGER NOT NULL,
  revivable_count INTEGER NOT NULL,
  baseline_active_count REAL,
  activity_above_baseline REAL,
  online_delta_10m INTEGER NOT NULL DEFAULT 0,
  recently_active_delta_10m INTEGER NOT NULL DEFAULT 0,
  big_hitter_total_count INTEGER NOT NULL DEFAULT 0,
  big_hitter_online_count INTEGER NOT NULL DEFAULT 0,
  big_hitter_recently_active_count INTEGER NOT NULL DEFAULT 0,
  big_hitter_pressure_multiplier REAL NOT NULL DEFAULT 1,
  base_pressure_score INTEGER NOT NULL DEFAULT 0,
  pressure_score INTEGER NOT NULL DEFAULT 0,
  pressure_level TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (war_id, bucket_start)
);

CREATE TABLE war_control_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  control_hospital_threshold REAL NOT NULL DEFAULT 0.8,
  available_advantage_min REAL NOT NULL DEFAULT 0.15,
  opening_grace_minutes INTEGER NOT NULL DEFAULT 15,
  min_observed_roster_percent REAL NOT NULL DEFAULT 0.6,
  min_local_relevant_members INTEGER NOT NULL DEFAULT 10,
  heavy_own_hospital_penalty_threshold REAL NOT NULL DEFAULT 0.6,
  severe_own_hospital_penalty_threshold REAL NOT NULL DEFAULT 0.75,
  heavy_own_hospital_confidence_penalty REAL NOT NULL DEFAULT 0.1,
  severe_own_hospital_confidence_penalty REAL NOT NULL DEFAULT 0.2,
  transition_hospital_ratio_drop REAL NOT NULL DEFAULT 0.2,
  transition_window_minutes INTEGER NOT NULL DEFAULT 5,
  transition_min_attacks_5m INTEGER NOT NULL DEFAULT 3,
  transition_big_hitter_multiplier_one REAL NOT NULL DEFAULT 1.1,
  transition_big_hitter_multiplier_multiple REAL NOT NULL DEFAULT 1.25,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE war_control_snapshots (
  war_id INTEGER NOT NULL,
  bucket_start INTEGER NOT NULL,
  home_total_members INTEGER NOT NULL DEFAULT 0,
  home_observed_members INTEGER NOT NULL DEFAULT 0,
  home_observed_roster_percent REAL NOT NULL DEFAULT 0,
  home_available_count INTEGER NOT NULL DEFAULT 0,
  home_hospital_count INTEGER NOT NULL DEFAULT 0,
  home_travel_count INTEGER NOT NULL DEFAULT 0,
  home_unknown_count INTEGER NOT NULL DEFAULT 0,
  home_local_relevant_count INTEGER NOT NULL DEFAULT 0,
  enemy_total_members INTEGER NOT NULL DEFAULT 0,
  enemy_observed_members INTEGER NOT NULL DEFAULT 0,
  enemy_observed_roster_percent REAL NOT NULL DEFAULT 0,
  enemy_available_count INTEGER NOT NULL DEFAULT 0,
  enemy_hospital_count INTEGER NOT NULL DEFAULT 0,
  enemy_travel_count INTEGER NOT NULL DEFAULT 0,
  enemy_unknown_count INTEGER NOT NULL DEFAULT 0,
  enemy_local_relevant_count INTEGER NOT NULL DEFAULT 0,
  home_attacks_last_5m INTEGER NOT NULL DEFAULT 0,
  enemy_attacks_last_5m INTEGER NOT NULL DEFAULT 0,
  home_attacks_last_15m INTEGER NOT NULL DEFAULT 0,
  enemy_attacks_last_15m INTEGER NOT NULL DEFAULT 0,
  enemy_big_hitter_total_count INTEGER NOT NULL DEFAULT 0,
  enemy_big_hitter_available_count INTEGER NOT NULL DEFAULT 0,
  enemy_big_hitter_hospital_count INTEGER NOT NULL DEFAULT 0,
  enemy_big_hitter_travel_count INTEGER NOT NULL DEFAULT 0,
  enemy_big_hitter_recently_active_count INTEGER NOT NULL DEFAULT 0,
  home_hospital_ratio REAL NOT NULL DEFAULT 0,
  enemy_hospital_ratio REAL NOT NULL DEFAULT 0,
  home_available_ratio REAL NOT NULL DEFAULT 0,
  enemy_available_ratio REAL NOT NULL DEFAULT 0,
  control_state TEXT NOT NULL,
  control_confidence REAL NOT NULL DEFAULT 0,
  control_reason TEXT NOT NULL,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (war_id, bucket_start),
  FOREIGN KEY (war_id) REFERENCES wars(id)
);

CREATE TABLE home_faction_activity_samples (
  faction_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  interval_index INTEGER NOT NULL,
  active_count INTEGER NOT NULL,
  total_count INTEGER NOT NULL,
  sampled_at INTEGER NOT NULL,
  PRIMARY KEY (faction_id, date, interval_index)
);

CREATE TABLE enemy_faction_activity_samples (
  war_id INTEGER NOT NULL,
  faction_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  interval_index INTEGER NOT NULL,
  active_count INTEGER NOT NULL,
  total_count INTEGER NOT NULL,
  sampled_at INTEGER NOT NULL,
  PRIMARY KEY (war_id, faction_id, date, interval_index)
);

CREATE TABLE discord_verification_settings (
  guild_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  settings_json TEXT NOT NULL
);

CREATE TABLE discord_verification_members (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  retry_at INTEGER NOT NULL,
  managed_roles_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (guild_id, discord_user_id)
);

CREATE TABLE bank_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_user_id TEXT NOT NULL,
  torn_user_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  balance INTEGER,
  dm_requested INTEGER NOT NULL DEFAULT 0 CHECK (dm_requested IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'claimed', 'cancelled', 'expired')),
  deadline_at INTEGER,
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  claimed_by_discord_id TEXT,
  channel_id TEXT NOT NULL,
  message_id TEXT
);

-- Each member can have one unclaimed request at a time.
CREATE UNIQUE INDEX idx_bank_requests_open_member
  ON bank_requests (torn_user_id) WHERE status = 'open';

CREATE INDEX idx_bank_requests_closed
  ON bank_requests (closed_at) WHERE closed_at IS NOT NULL;

CREATE TABLE home_faction_members (
  member_id INTEGER PRIMARY KEY,
  faction_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  level INTEGER,
  position TEXT,
  days_in_faction INTEGER,
  ff_battlestats INTEGER,
  ff_battlestats_updated_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  networth INTEGER,
  networth_updated_at INTEGER,
  bsp_battlestats INTEGER,
  bsp_battlestats_updated_at INTEGER,
  is_current INTEGER NOT NULL DEFAULT 1,
  report_exempt INTEGER NOT NULL DEFAULT 0,
  report_exempt_reason TEXT,
  report_exempt_updated_at INTEGER,
  current_join_date TEXT
);

CREATE TABLE home_member_live_status (
  member_id INTEGER PRIMARY KEY,
  faction_id INTEGER NOT NULL,
  is_revivable INTEGER,
  status_state TEXT,
  status_description TEXT,
  last_action_status TEXT,
  last_action_timestamp INTEGER,
  plane_image_type TEXT,
  travel_origin TEXT,
  travel_destination TEXT,
  travel_signature TEXT,
  travel_detected_at INTEGER,
  travel_started_after INTEGER,
  travel_started_before INTEGER,
  estimated_arrival_at INTEGER,
  estimated_arrival_earliest INTEGER,
  estimated_arrival_latest INTEGER,
  travel_trip_destination TEXT,
  travel_trip_type TEXT,
  travel_trip_inferred_at INTEGER,
  status_updated_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE ingestion_runs (
  id TEXT PRIMARY KEY,
  trigger_source TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ranked_war_checked_at INTEGER,
  attacks_fetch_finished_at INTEGER,
  d1_writes_finished_at INTEGER,
  stats_finished_at INTEGER,
  report_finished_at INTEGER,
  finished_at INTEGER,
  latest_attack_started INTEGER,
  fetched_pages INTEGER NOT NULL DEFAULT 0,
  fetched_attacks INTEGER NOT NULL DEFAULT 0,
  wrote_batches INTEGER NOT NULL DEFAULT 0,
  saw_rows INTEGER NOT NULL DEFAULT 0,
  active_war_id INTEGER,
  status TEXT NOT NULL DEFAULT 'running',
  error TEXT,
  attack_write_statements INTEGER NOT NULL DEFAULT 0,
  sync_state_writes INTEGER NOT NULL DEFAULT 0,
  stat_write_operations INTEGER NOT NULL DEFAULT 0,
  report_write_operations INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE member_achievement_summaries (
  metric_key TEXT NOT NULL,
  metric_group TEXT NOT NULL,
  metric_title TEXT NOT NULL,
  period_key TEXT NOT NULL,
  rank INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  period_start_date TEXT NOT NULL,
  period_end_date TEXT NOT NULL,
  source_snapshot_date TEXT,
  detail_json TEXT,
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (metric_key, rank)
);

CREATE TABLE discord_member_links (
  torn_user_id INTEGER PRIMARY KEY,
  discord_user_id TEXT NOT NULL UNIQUE
);

CREATE TABLE discord_member_alert_subscriptions (
  torn_user_id INTEGER NOT NULL,
  alert_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (torn_user_id, alert_key)
);

CREATE TABLE discord_notification_channels (
  guild_id TEXT NOT NULL,
  alert_key TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  thread_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by_discord_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (guild_id, alert_key)
);

CREATE TABLE member_gym_stats_current (
  member_id INTEGER PRIMARY KEY,
  member_name TEXT,
  level INTEGER,
  position TEXT,
  gymenergy INTEGER,
  gymstrength INTEGER,
  gymspeed INTEGER,
  gymdefense INTEGER,
  gymdexterity INTEGER,
  gym_captured_at INTEGER,
  gym_error TEXT
);

CREATE TABLE member_lifestyle_repair_items (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT,
  snapshot_date TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  key_source TEXT,
  returned_bucket_date TEXT,
  error TEXT,
  started_at INTEGER,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE(job_id, member_id, snapshot_date),
  FOREIGN KEY (job_id) REFERENCES member_lifestyle_repair_jobs(id)
);

CREATE TABLE member_lifestyle_repair_jobs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  effective_start_date TEXT NOT NULL,
  member_scope TEXT NOT NULL DEFAULT 'current',
  calls_per_minute_per_key INTEGER NOT NULL DEFAULT 35,
  include_primary_key INTEGER NOT NULL DEFAULT 1,
  active_key_count INTEGER NOT NULL DEFAULT 0,
  total_items INTEGER NOT NULL DEFAULT 0,
  completed_items INTEGER NOT NULL DEFAULT 0,
  failed_items INTEGER NOT NULL DEFAULT 0,
  skipped_items INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  finished_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  alert_sent_at INTEGER,
  last_error TEXT,
  member_id INTEGER
);

CREATE TABLE member_lifestyle_xantaken_rechecks (
  member_id INTEGER NOT NULL,
  snapshot_date TEXT NOT NULL,
  member_name TEXT,
  status TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  prior_xantaken INTEGER,
  current_xantaken INTEGER,
  next_xantaken INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_check_at INTEGER NOT NULL,
  returned_bucket_date TEXT,
  returned_xantaken INTEGER,
  key_source TEXT,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  PRIMARY KEY (member_id, snapshot_date)
);

CREATE TABLE member_lifestyle_stat_snapshots (
  member_id INTEGER NOT NULL,
  snapshot_date TEXT NOT NULL,
  member_name TEXT,
  xantaken INTEGER,
  overdosed INTEGER,
  refills INTEGER,
  useractivity INTEGER,
  gymenergy INTEGER,
  gymstrength INTEGER,
  gymspeed INTEGER,
  gymdefense INTEGER,
  gymdexterity INTEGER,
  captured_at INTEGER NOT NULL,
  networth INTEGER,
  daysbeendonator INTEGER,
  xantaken_timestamp INTEGER,
  overdosed_timestamp INTEGER,
  refills_timestamp INTEGER,
  useractivity_timestamp INTEGER,
  networth_timestamp INTEGER,
  daysbeendonator_timestamp INTEGER,
  personalstats_bucket_date TEXT,
  personalstats_requested_at INTEGER,
  personalstats_key_source TEXT,
  validation_error TEXT,
  gym_error TEXT,
  personal_captured_at INTEGER,
  gym_captured_at INTEGER,
  personal_ready INTEGER NOT NULL DEFAULT 0,
  gym_ready INTEGER NOT NULL DEFAULT 0,
  fully_ready INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, snapshot_date)
);

CREATE TABLE member_personal_stats_recent (
  member_id INTEGER NOT NULL,
  snapshot_date TEXT NOT NULL,
  member_name TEXT,
  level INTEGER,
  position TEXT,
  xantaken INTEGER,
  overdosed INTEGER,
  refills INTEGER,
  useractivity INTEGER,
  networth INTEGER,
  daysbeendonator INTEGER,
  xantaken_timestamp INTEGER,
  overdosed_timestamp INTEGER,
  refills_timestamp INTEGER,
  useractivity_timestamp INTEGER,
  networth_timestamp INTEGER,
  daysbeendonator_timestamp INTEGER,
  personalstats_bucket_date TEXT,
  target_timestamp INTEGER NOT NULL,
  attempted_at INTEGER,
  personalstats_key_source TEXT,
  personal_captured_at INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'retry_expired', 'failed')),
  error TEXT,
  updated_at INTEGER NOT NULL,
  expired_attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, snapshot_date)
);

CREATE TABLE member_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  torn_user_id INTEGER NOT NULL,
  member_name TEXT,
  suggestion TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE scheduled_maintenance_runs (
  id TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL DEFAULT 'running',
  task_count INTEGER NOT NULL DEFAULT 0,
  write_statements INTEGER NOT NULL DEFAULT 0,
  changed_rows INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE TABLE scheduled_maintenance_tasks (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  task_name TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL DEFAULT 'running',
  write_statements INTEGER NOT NULL DEFAULT 0,
  changed_rows INTEGER NOT NULL DEFAULT 0,
  details TEXT,
  error TEXT,
  FOREIGN KEY (run_id) REFERENCES scheduled_maintenance_runs(id)
);

CREATE TABLE stock_ingestion_runs (
  id TEXT PRIMARY KEY,
  batch_group TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  stocks_attempted INTEGER NOT NULL DEFAULT 0,
  stocks_succeeded INTEGER NOT NULL DEFAULT 0,
  stocks_failed INTEGER NOT NULL DEFAULT 0,
  points_seen INTEGER NOT NULL DEFAULT 0,
  points_written INTEGER NOT NULL DEFAULT 0,
  recoverable_gap_count INTEGER NOT NULL DEFAULT 0,
  unrecoverable_gap_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  details_json TEXT
);

CREATE TABLE stock_price_rollups_hourly (
  stock_id INTEGER NOT NULL,
  bucket_start INTEGER NOT NULL,
  open_price REAL NOT NULL,
  high_price REAL NOT NULL,
  low_price REAL NOT NULL,
  close_price REAL NOT NULL,
  avg_price REAL NOT NULL,
  sample_count INTEGER NOT NULL,
  first_observed_at INTEGER NOT NULL,
  last_observed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (stock_id, bucket_start),
  FOREIGN KEY (stock_id) REFERENCES stock_profiles(stock_id)
);

CREATE TABLE stock_price_rollups_daily (
  stock_id INTEGER NOT NULL,
  bucket_start INTEGER NOT NULL,
  open_price REAL NOT NULL,
  high_price REAL NOT NULL,
  low_price REAL NOT NULL,
  close_price REAL NOT NULL,
  avg_price REAL NOT NULL,
  sample_count INTEGER NOT NULL,
  first_observed_at INTEGER NOT NULL,
  last_observed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (stock_id, bucket_start),
  FOREIGN KEY (stock_id) REFERENCES stock_profiles(stock_id)
);

CREATE TABLE stock_ingestion_run_daily_stats (
  bucket_start INTEGER PRIMARY KEY,
  total_runs INTEGER NOT NULL DEFAULT 0,
  ok_runs INTEGER NOT NULL DEFAULT 0,
  partial_runs INTEGER NOT NULL DEFAULT 0,
  error_runs INTEGER NOT NULL DEFAULT 0,
  running_runs INTEGER NOT NULL DEFAULT 0,
  stocks_attempted INTEGER NOT NULL DEFAULT 0,
  stocks_succeeded INTEGER NOT NULL DEFAULT 0,
  stocks_failed INTEGER NOT NULL DEFAULT 0,
  points_seen INTEGER NOT NULL DEFAULT 0,
  points_written INTEGER NOT NULL DEFAULT 0,
  recoverable_gap_count INTEGER NOT NULL DEFAULT 0,
  unrecoverable_gap_count INTEGER NOT NULL DEFAULT 0,
  first_started_at INTEGER,
  last_started_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE stock_paper_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'live',
  status TEXT NOT NULL DEFAULT 'active',
  strategy_key TEXT NOT NULL,
  starting_cash REAL NOT NULL,
  cash_balance REAL NOT NULL,
  realized_pnl REAL NOT NULL DEFAULT 0,
  buy_fee_rate REAL NOT NULL DEFAULT 0,
  sell_fee_rate REAL NOT NULL DEFAULT 0.001,
  max_open_positions INTEGER NOT NULL DEFAULT 5,
  max_position_fraction REAL NOT NULL DEFAULT 0.25,
  min_cash_reserve_fraction REAL NOT NULL DEFAULT 0.05,
  last_decision_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE stock_paper_equity_snapshots (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  simulation_run_id TEXT,
  observed_at INTEGER NOT NULL,
  cash_balance REAL NOT NULL,
  holdings_value REAL NOT NULL,
  total_equity REAL NOT NULL,
  realized_pnl REAL NOT NULL,
  unrealized_pnl REAL NOT NULL,
  exposure_fraction REAL NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES stock_paper_accounts(id),
  FOREIGN KEY (simulation_run_id) REFERENCES stock_paper_simulation_runs(id)
);

CREATE TABLE stock_paper_positions (
  account_id TEXT NOT NULL,
  stock_id INTEGER NOT NULL,
  shares INTEGER NOT NULL,
  average_entry_price REAL NOT NULL,
  opened_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, stock_id),
  FOREIGN KEY (account_id) REFERENCES stock_paper_accounts(id),
  FOREIGN KEY (stock_id) REFERENCES stock_profiles(stock_id)
);

CREATE TABLE stock_paper_simulation_runs (
  id TEXT PRIMARY KEY,
  strategy_key TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  simulation_start_at INTEGER,
  simulation_end_at INTEGER,
  status TEXT NOT NULL,
  starting_cash REAL NOT NULL,
  final_equity REAL,
  return_percent REAL,
  max_drawdown_percent REAL,
  trade_count INTEGER NOT NULL DEFAULT 0,
  win_trade_count INTEGER NOT NULL DEFAULT 0,
  buy_fee_rate REAL NOT NULL DEFAULT 0,
  sell_fee_rate REAL NOT NULL DEFAULT 0.001,
  config_json TEXT,
  error TEXT
);

CREATE TABLE stock_paper_trades (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  simulation_run_id TEXT,
  stock_id INTEGER NOT NULL,
  side TEXT NOT NULL,
  shares INTEGER NOT NULL,
  price REAL NOT NULL,
  gross_value REAL NOT NULL,
  fee REAL NOT NULL,
  net_value REAL NOT NULL,
  realized_pnl REAL,
  executed_at INTEGER NOT NULL,
  reason TEXT NOT NULL,
  score REAL,
  details_json TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES stock_paper_accounts(id),
  FOREIGN KEY (simulation_run_id) REFERENCES stock_paper_simulation_runs(id),
  FOREIGN KEY (stock_id) REFERENCES stock_profiles(stock_id)
);

CREATE TABLE stock_price_snapshots (
  stock_id INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  price REAL NOT NULL,
  raw_json TEXT,
  fetched_at INTEGER NOT NULL,
  market_cap INTEGER,
  total_shares INTEGER,
  investors INTEGER,
  PRIMARY KEY (stock_id, observed_at),
  FOREIGN KEY (stock_id) REFERENCES stock_profiles(stock_id)
);

CREATE TABLE stock_profiles (
  stock_id INTEGER PRIMARY KEY,
  acronym TEXT,
  name TEXT,
  current_price REAL,
  market_cap INTEGER,
  total_shares INTEGER,
  available_shares INTEGER,
  forecast TEXT,
  demand TEXT,
  benefit_json TEXT,
  raw_json TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE stock_benefit_value_overrides (
  torn_user_id INTEGER NOT NULL,
  benefit_key TEXT NOT NULL,
  override_value REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (torn_user_id, benefit_key)
);

CREATE TABLE stock_benefit_disabled_stocks (
  torn_user_id INTEGER NOT NULL,
  stock_id INTEGER NOT NULL,
  benefit_key TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (torn_user_id, stock_id)
);

CREATE TABLE stock_benefit_item_prices (
  benefit_key TEXT PRIMARY KEY,
  market_type TEXT NOT NULL DEFAULT 'itemmarket',
  torn_item_id INTEGER,
  item_name TEXT,
  market_value REAL,
  fetched_at INTEGER,
  status TEXT NOT NULL,
  error TEXT,
  raw_json TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE sync_state (
  name TEXT PRIMARY KEY,
  last_started INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  active_war_id INTEGER,
  war_state TEXT NOT NULL DEFAULT 'none'
);

CREATE TABLE xanax_competition_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month_key TEXT NOT NULL UNIQUE,
  member_id INTEGER NOT NULL,
  member_name TEXT,
  xantaken INTEGER NOT NULL DEFAULT 0,
  prize_paid INTEGER NOT NULL,
  claimed_by_torn_user_id INTEGER,
  claimed_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE xanax_competition_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  base_prize INTEGER NOT NULL DEFAULT 10000000,
  rollover_count INTEGER NOT NULL DEFAULT 0,
  last_rollover_month_key TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE torn_api_call_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requested_at INTEGER NOT NULL,
  feature TEXT NOT NULL,
  key_source TEXT NOT NULL,
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status INTEGER,
  ok INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  duration_ms INTEGER NOT NULL,
  retry_attempt INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE torn_api_usage_rollup_15m (
  bucket_start INTEGER NOT NULL,
  group_type TEXT NOT NULL CHECK (group_type IN ('feature', 'endpoint', 'key_source')),
  group_value TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  rate_limited INTEGER NOT NULL DEFAULT 0,
  total_duration_ms INTEGER NOT NULL DEFAULT 0,
  max_duration_ms INTEGER NOT NULL DEFAULT 0,
  last_requested_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (bucket_start, group_type, group_value)
);

CREATE TABLE torn_shoplifting_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_json TEXT,
  fetched_at INTEGER,
  error TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE torn_items (
  torn_item_id INTEGER PRIMARY KEY,
  name TEXT,
  image_url TEXT,
  image_url_large TEXT,
  category TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE trade_watchlist_items (
  watchlist_id INTEGER NOT NULL REFERENCES trade_watchlists(id) ON DELETE CASCADE,
  torn_item_id INTEGER NOT NULL REFERENCES torn_items(torn_item_id),
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (watchlist_id, torn_item_id)
);

CREATE TABLE trade_item_market_state (
  id TEXT PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES torn_items(torn_item_id),
  item_source TEXT NOT NULL,
  item_name TEXT,
  scanned_by_torn_user_id INTEGER,
  scanned_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  raw_json TEXT,
  UNIQUE(item_id, item_source)
);

CREATE TABLE trade_item_current_offers (
  id TEXT PRIMARY KEY,
  market_state_id TEXT NOT NULL REFERENCES trade_item_market_state(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL,
  item_name TEXT,
  item_source TEXT NOT NULL,
  source TEXT NOT NULL,
  listing_price INTEGER NOT NULL,
  reference_price INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  fee_applies INTEGER NOT NULL DEFAULT 1,
  seller_id INTEGER,
  seller_name TEXT,
  reference_label TEXT,
  raw_json TEXT,
  fetched_at INTEGER NOT NULL
);

CREATE TABLE trade_opportunities (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES trade_watchlist_snapshots(id) ON DELETE CASCADE,
  watchlist_id INTEGER NOT NULL REFERENCES trade_watchlists(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL,
  item_name TEXT,
  source TEXT NOT NULL,
  listing_price INTEGER NOT NULL,
  resale_price INTEGER NOT NULL,
  profit INTEGER NOT NULL,
  roi_percent REAL NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  bulk_profit INTEGER NOT NULL DEFAULT 0,
  needed_quantity INTEGER,
  seller_id INTEGER,
  seller_name TEXT,
  reference_label TEXT,
  raw_json TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE trade_watchlist_snapshots (
  id TEXT PRIMARY KEY,
  watchlist_id INTEGER NOT NULL REFERENCES trade_watchlists(id) ON DELETE CASCADE,
  scanned_by_torn_user_id INTEGER,
  scanned_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  settings_json TEXT NOT NULL
);

CREATE TABLE trade_watchlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  item_ids_json TEXT NOT NULL,
  item_source TEXT NOT NULL DEFAULT 'weav3r_verified',
  min_profit INTEGER NOT NULL DEFAULT 25000,
  min_roi_percent REAL NOT NULL DEFAULT 0,
  min_quantity INTEGER NOT NULL DEFAULT 1,
  market_fee_percent REAL NOT NULL DEFAULT 5,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_by_torn_user_id INTEGER,
  created_by_name TEXT
);

CREATE TABLE war_member_combat_buckets (
  war_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  bucket_start INTEGER NOT NULL,

  attacks_successful INTEGER NOT NULL DEFAULT 0,
  assists_vs_enemy INTEGER NOT NULL DEFAULT 0,
  outside_hits INTEGER NOT NULL DEFAULT 0,
  defends_lost INTEGER NOT NULL DEFAULT 0,
  defends_won INTEGER NOT NULL DEFAULT 0,
  defends_other INTEGER NOT NULL DEFAULT 0,

  respect_gained REAL NOT NULL DEFAULT 0,
  respect_lost REAL NOT NULL DEFAULT 0,

  PRIMARY KEY (war_id, member_id, bucket_start),
  FOREIGN KEY (war_id) REFERENCES wars(id)
);

CREATE TABLE war_member_stats (
  war_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT,

  attacks_vs_enemy_total INTEGER NOT NULL DEFAULT 0,
  attacks_vs_enemy_successful INTEGER NOT NULL DEFAULT 0,
  respect_gained REAL NOT NULL DEFAULT 0,

  assists_vs_enemy INTEGER NOT NULL DEFAULT 0,
  hospitalizations_vs_enemy INTEGER NOT NULL DEFAULT 0,
  mugs_vs_enemy INTEGER NOT NULL DEFAULT 0,

  outside_hits INTEGER NOT NULL DEFAULT 0,
  friendly_hosps INTEGER NOT NULL DEFAULT 0,

  defends_total INTEGER NOT NULL DEFAULT 0,
  defends_won INTEGER NOT NULL DEFAULT 0,
  respect_lost REAL NOT NULL DEFAULT 0,

  first_action_at INTEGER,
  last_action_at INTEGER,
  added_from_report INTEGER NOT NULL DEFAULT 0,
  retaliations_vs_enemy INTEGER NOT NULL DEFAULT 0,
  respect_gained_raw REAL NOT NULL DEFAULT 0,
  average_fair_fight REAL,
  defends_other INTEGER NOT NULL DEFAULT 0,
  respect_lost_raw REAL NOT NULL DEFAULT 0,
  chain_bonus_hits_vs_enemy INTEGER NOT NULL DEFAULT 0,
  chain_bonus_respect_removed REAL NOT NULL DEFAULT 0,
  enemy_chain_bonus_hits_received INTEGER NOT NULL DEFAULT 0,
  enemy_chain_bonus_respect_removed REAL NOT NULL DEFAULT 0,
  chain_bonus_hit_values_vs_enemy TEXT NOT NULL DEFAULT '',
  enemy_chain_bonus_hit_values_received TEXT NOT NULL DEFAULT '',
  chain_bonus_hit_details_vs_enemy TEXT NOT NULL DEFAULT '',
  enemy_chain_bonus_hit_details_received TEXT NOT NULL DEFAULT '',
  defends_lost_non_hospitalized INTEGER NOT NULL DEFAULT 0,
  respect_lost_non_hospitalized REAL NOT NULL DEFAULT 0,

  PRIMARY KEY (war_id, member_id),
  FOREIGN KEY (war_id) REFERENCES wars(id)
);

CREATE TABLE war_report_attack_reconciliation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  war_id INTEGER NOT NULL,
  torn_report_fetched_at INTEGER,
  official_start_time INTEGER NOT NULL,
  official_end_time INTEGER NOT NULL,
  member_ids_json TEXT NOT NULL,
  logic_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  torn_attacks_fetched INTEGER NOT NULL DEFAULT 0,
  comparable_torn_attacks INTEGER NOT NULL DEFAULT 0,
  local_attacks_checked INTEGER NOT NULL DEFAULT 0,
  findings_count INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
  error TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  completed_at INTEGER
);

CREATE TABLE war_report_attack_reconciliation_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES war_report_attack_reconciliation_runs(id) ON DELETE CASCADE,
  war_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  member_name TEXT,
  attack_id INTEGER,
  attack_code TEXT,
  source TEXT NOT NULL CHECK (source IN ('torn', 'local', 'both')),
  classification TEXT NOT NULL,
  reason TEXT NOT NULL,
  started INTEGER,
  ended INTEGER,
  attacker_id INTEGER,
  attacker_name TEXT,
  defender_id INTEGER,
  defender_name TEXT,
  defender_faction_id INTEGER,
  defender_faction_name TEXT,
  result TEXT,
  respect_gain REAL,
  chain INTEGER,
  local_war_id INTEGER,
  local_included INTEGER CHECK (local_included IN (0, 1)),
  torn_included INTEGER CHECK (torn_included IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE war_summary (
  war_id INTEGER PRIMARY KEY,
  attacks_vs_enemy_total INTEGER NOT NULL DEFAULT 0,
  total_respect_gain REAL NOT NULL DEFAULT 0,
  total_respect_lost REAL NOT NULL DEFAULT 0,

  unique_attackers INTEGER NOT NULL DEFAULT 0,
  first_attack_at INTEGER,
  last_attack_at INTEGER,

  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  attacks_from_enemy_total INTEGER NOT NULL DEFAULT 0,
  defends_won INTEGER NOT NULL DEFAULT 0,
  outside_hits INTEGER NOT NULL DEFAULT 0,
  total_respect_gain_raw REAL NOT NULL DEFAULT 0,
  total_respect_lost_raw REAL NOT NULL DEFAULT 0,

  FOREIGN KEY (war_id) REFERENCES wars(id)
);

CREATE TABLE wars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'ended')),
  practical_start_time INTEGER NOT NULL,
  practical_finish_time INTEGER,
  finalized_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  enemy_faction_id INTEGER,
  war_type TEXT,
  torn_war_id INTEGER,
  practical_revision INTEGER NOT NULL DEFAULT 0,
  practical_rebuild_pending INTEGER NOT NULL DEFAULT 0,
  chain_watch_enabled INTEGER NOT NULL DEFAULT 1,
  event_type TEXT NOT NULL DEFAULT 'general' CHECK (event_type IN ('general', 'elimination', 'halloween')),
  competition_refresh_hours INTEGER NOT NULL DEFAULT 6 CHECK (competition_refresh_hours IN (6, 12)),
  faction_respect_limit REAL,
  enemy_target_respect REAL,
  member_respect_limit REAL,
  winner_faction_id INTEGER,
  torn_report_fetched_at INTEGER,
  official_home_score REAL,
  official_home_attacks INTEGER,
  official_enemy_score REAL,
  official_enemy_attacks INTEGER,
  official_end_time INTEGER,
  official_start_time INTEGER,
  enemy_scouting_auto_attempted_at INTEGER,
  enemy_scouting_status_checked_at INTEGER
);

CREATE TABLE event_competition_state (
  war_id INTEGER PRIMARY KEY REFERENCES wars(id) ON DELETE CASCADE,
  initialized_at INTEGER NOT NULL,
  final_requested_at INTEGER,
  finish_at INTEGER
);

CREATE TABLE event_competition_members (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  report_exempt INTEGER NOT NULL DEFAULT 0,
  participation TEXT CHECK (participation IN ('participating', 'not_participating')),
  team_name TEXT,
  captured_at INTEGER,
  baseline_treats INTEGER,
  baseline_at INTEGER,
  latest_treats INTEGER,
  latest_at INTEGER,
  basket_id INTEGER,
  basket_name TEXT,
  poll_kind TEXT NOT NULL DEFAULT 'initial' CHECK (poll_kind IN ('initial', 'refresh', 'final')),
  poll_due_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  final_observed_at INTEGER,
  PRIMARY KEY (war_id, member_id)
);
CREATE INDEX event_competition_due ON event_competition_members(poll_due_at, lease_until);

CREATE TABLE event_competition_snapshots (
  war_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  poll_kind TEXT NOT NULL,
  target_at INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  treats_collected INTEGER NOT NULL,
  basket_id INTEGER,
  basket_name TEXT,
  PRIMARY KEY (war_id, member_id, poll_kind, target_at),
  FOREIGN KEY (war_id, member_id) REFERENCES event_competition_members(war_id, member_id) ON DELETE CASCADE
);
CREATE INDEX event_competition_history ON event_competition_snapshots(war_id, observed_at);

CREATE TABLE event_competition_eliminated_teams (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  team_name TEXT NOT NULL,
  eliminated_at INTEGER NOT NULL,
  PRIMARY KEY (war_id, team_name)
);

CREATE INDEX idx_attacks_attacker_faction_started
  ON attacks(attacker_faction_id, started DESC, id DESC);

CREATE INDEX idx_attacks_successful_hit_at
  ON attacks (attacker_faction_id, COALESCE(ended, started))
  WHERE result IN ('Hospitalized','Mugged','Attacked','Arrested');

CREATE INDEX idx_attacks_attacker_faction_war
  ON attacks(attacker_faction_id, war_id, started DESC);

CREATE INDEX idx_attacks_defender_faction_started
  ON attacks(defender_faction_id, started DESC, id DESC);

CREATE INDEX idx_attacks_retaliation_claim_recent
  ON attacks(defender_id, attacker_faction_id, started DESC, id DESC);

CREATE INDEX idx_attacks_defender_faction_war
  ON attacks(defender_faction_id, war_id, started DESC);

CREATE INDEX idx_attacks_started
  ON attacks(started DESC);

CREATE INDEX idx_attacks_war_attacker_started
  ON attacks (war_id, attacker_id, started DESC);

CREATE INDEX idx_attacks_war_defender_started
  ON attacks (war_id, defender_id, started DESC);

CREATE INDEX idx_attacks_war_started
  ON attacks(war_id, started DESC);

CREATE INDEX idx_report_attack_recon_items_run
  ON war_report_attack_reconciliation_items(run_id, member_id, classification);

CREATE INDEX idx_report_attack_recon_runs_report
  ON war_report_attack_reconciliation_runs(war_id, torn_report_fetched_at);

CREATE INDEX idx_report_attack_recon_runs_war
  ON war_report_attack_reconciliation_runs(war_id, created_at DESC);

CREATE INDEX idx_auth_sessions_expires_at
  ON auth_sessions (expires_at);

CREATE UNIQUE INDEX idx_retaliation_opportunities_opening_attack
  ON retaliation_opportunities(opening_attack_id);

CREATE INDEX idx_retaliation_opportunities_attack_at
  ON retaliation_opportunities(attack_at DESC, opening_attack_id DESC);

CREATE INDEX idx_retaliation_discord_messages_active
  ON retaliation_discord_messages(finalized_at, expires_at);

CREATE INDEX idx_attacks_retaliation_openings
  ON attacks(defender_faction_id, ended, id)
  WHERE result IN ('Hospitalized','Mugged','Attacked','Arrested');

CREATE INDEX idx_discord_admin_alert_subscriptions_alert
  ON discord_admin_alert_subscriptions (alert_key, enabled);
CREATE INDEX idx_discord_member_alert_subscriptions_alert
  ON discord_member_alert_subscriptions (alert_key, enabled);
CREATE INDEX idx_discord_notification_channels_alert
  ON discord_notification_channels (alert_key, enabled);

CREATE INDEX idx_enemy_faction_members_ranked
  ON enemy_faction_members(faction_id, ff_battlestats DESC, level DESC, name);

CREATE INDEX idx_enemy_faction_members_pending_networth
  ON enemy_faction_members(faction_id, networth_updated_at, networth_attempt_count, networth_attempted_at, level DESC, name)
  WHERE networth_updated_at IS NULL;

CREATE INDEX idx_enemy_big_hitters_faction
  ON enemy_big_hitters(faction_id, member_name);

CREATE INDEX idx_enemy_hit_stat_snapshots_pending
  ON enemy_hit_stat_snapshots(war_id, faction_id, completed_at, attempt_count, attempted_at, snapshot_kind, snapshot_date, member_name)
  WHERE completed_at IS NULL;

CREATE INDEX idx_enemy_member_live_status_faction
  ON enemy_member_live_status(faction_id);

CREATE INDEX idx_home_faction_activity_samples_faction_sampled
  ON home_faction_activity_samples(faction_id, sampled_at);

CREATE INDEX idx_home_faction_members_current
  ON home_faction_members(is_current, member_id);

CREATE INDEX idx_home_faction_members_ranked
  ON home_faction_members(faction_id, ff_battlestats DESC, level DESC, name);

CREATE INDEX idx_home_faction_members_reportable
  ON home_faction_members(faction_id, is_current, report_exempt, member_id);

CREATE INDEX idx_home_faction_members_reportable_join
  ON home_faction_members(faction_id, is_current, report_exempt, current_join_date, member_id);

CREATE INDEX idx_home_member_live_status_faction
  ON home_member_live_status(faction_id);

CREATE INDEX idx_ingestion_runs_started
  ON ingestion_runs(started_at DESC);

CREATE INDEX idx_member_achievement_computed
  ON member_achievement_summaries(computed_at DESC);

CREATE INDEX idx_member_achievement_group
  ON member_achievement_summaries(metric_group, metric_key, rank);

CREATE INDEX idx_member_gym_stats_current_captured
  ON member_gym_stats_current(gym_captured_at);

CREATE INDEX idx_member_lifestyle_repair_items_job_status
  ON member_lifestyle_repair_items(job_id, status, snapshot_date, member_id);

CREATE INDEX idx_member_lifestyle_repair_jobs_status
  ON member_lifestyle_repair_jobs(status, updated_at);

CREATE INDEX idx_member_lifestyle_xantaken_rechecks_status
  ON member_lifestyle_xantaken_rechecks(status, next_check_at);

CREATE INDEX idx_member_lifestyle_snapshots_date
  ON member_lifestyle_stat_snapshots(snapshot_date);

CREATE INDEX idx_member_lifestyle_snapshots_personal_ready_latest
  ON member_lifestyle_stat_snapshots(personal_ready, snapshot_date DESC, member_id);

CREATE INDEX idx_member_personal_stats_recent_status
  ON member_personal_stats_recent(status, snapshot_date, attempted_at, member_name);

CREATE INDEX idx_member_personal_stats_recent_captured
  ON member_personal_stats_recent(snapshot_date, personal_captured_at);

CREATE INDEX idx_member_stats_respect_sort
  ON war_member_stats(war_id, respect_gained DESC, attacks_vs_enemy_successful DESC, attacks_vs_enemy_total DESC);

CREATE INDEX idx_member_suggestions_created
  ON member_suggestions(created_at DESC, id DESC);

CREATE INDEX idx_scheduled_maintenance_runs_started
  ON scheduled_maintenance_runs(started_at DESC);

CREATE INDEX idx_scheduled_maintenance_tasks_run
  ON scheduled_maintenance_tasks(run_id);

CREATE INDEX idx_stock_ingestion_runs_started
  ON stock_ingestion_runs(started_at DESC);

CREATE INDEX idx_stock_price_rollups_hourly_bucket_stock
  ON stock_price_rollups_hourly(bucket_start ASC, stock_id ASC);

CREATE INDEX idx_stock_price_rollups_daily_bucket_stock
  ON stock_price_rollups_daily(bucket_start ASC, stock_id ASC);

CREATE INDEX idx_stock_paper_accounts_mode_status
  ON stock_paper_accounts(mode, status);

CREATE INDEX idx_stock_paper_equity_account_time
  ON stock_paper_equity_snapshots(account_id, observed_at DESC);

CREATE INDEX idx_stock_paper_equity_simulation_time
  ON stock_paper_equity_snapshots(simulation_run_id, observed_at DESC);

CREATE INDEX idx_stock_paper_simulation_runs_started
  ON stock_paper_simulation_runs(started_at DESC);

CREATE INDEX idx_stock_paper_trades_account_time
  ON stock_paper_trades(account_id, executed_at DESC);

CREATE INDEX idx_stock_paper_trades_simulation_time
  ON stock_paper_trades(simulation_run_id, executed_at DESC);

CREATE INDEX idx_stock_price_snapshots_observed_stock
  ON stock_price_snapshots(observed_at ASC, stock_id ASC);

CREATE INDEX idx_stock_profiles_updated
  ON stock_profiles(updated_at DESC);

CREATE INDEX idx_torn_api_call_log_requested_at
  ON torn_api_call_log(requested_at DESC);

CREATE INDEX idx_torn_api_usage_rollup_type_bucket
  ON torn_api_usage_rollup_15m(group_type, bucket_start DESC);

CREATE INDEX idx_torn_items_name
  ON torn_items(name);

CREATE INDEX idx_trade_watchlist_items_item
  ON trade_watchlist_items(torn_item_id);

CREATE INDEX idx_trade_item_market_state_scanned
  ON trade_item_market_state(item_source, scanned_at DESC);

CREATE INDEX idx_trade_item_current_offers_item
  ON trade_item_current_offers(item_id, item_source, listing_price);

CREATE INDEX idx_trade_item_current_offers_state
  ON trade_item_current_offers(market_state_id);

CREATE INDEX idx_trade_opportunities_snapshot_profit
  ON trade_opportunities(snapshot_id, profit DESC);

CREATE INDEX idx_trade_opportunities_watchlist_created
  ON trade_opportunities(watchlist_id, created_at DESC);

CREATE INDEX idx_trade_snapshots_watchlist_scanned
  ON trade_watchlist_snapshots(watchlist_id, scanned_at DESC);

CREATE INDEX idx_trade_watchlists_created_by
  ON trade_watchlists(created_by_torn_user_id, updated_at DESC);

CREATE INDEX idx_trade_watchlists_updated_at
  ON trade_watchlists(updated_at DESC);

CREATE INDEX idx_war_member_combat_buckets_war_bucket
  ON war_member_combat_buckets(war_id, bucket_start);

CREATE INDEX idx_wars_lower_name
  ON wars(LOWER(name));

CREATE INDEX idx_wars_status_practical_start
  ON wars(status, practical_start_time DESC);

CREATE UNIQUE INDEX idx_wars_torn_war_id_unique
  ON wars(torn_war_id)
  WHERE torn_war_id IS NOT NULL;

CREATE INDEX idx_wars_war_type
  ON wars(war_type);

CREATE INDEX idx_xanax_competition_claims_claimed
  ON xanax_competition_claims(claimed_at DESC);

CREATE TABLE arrest_scout_snapshots (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL,
  source_faction_id INTEGER,
  scanned_by_torn_user_id INTEGER,
  scanned_at INTEGER NOT NULL,
  lookback_seconds INTEGER NOT NULL,
  min_counterfeiting_delta INTEGER NOT NULL,
  min_fraud_delta INTEGER NOT NULL DEFAULT 500,
  status TEXT NOT NULL,
  error TEXT,
  settings_json TEXT NOT NULL,
  target_count INTEGER NOT NULL DEFAULT 0,
  checked_count INTEGER NOT NULL DEFAULT 0,
  skill_100_count INTEGER NOT NULL DEFAULT 0,
  current_target_count INTEGER NOT NULL DEFAULT 0,
  future_target_count INTEGER NOT NULL DEFAULT 0,
  inactive_count INTEGER NOT NULL DEFAULT 0,
  ignored_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE arrest_scout_results (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES arrest_scout_snapshots(id) ON DELETE CASCADE,
  target_user_id INTEGER NOT NULL,
  name TEXT,
  classification TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  current_forgeryskill INTEGER,
  current_counterfeiting INTEGER,
  historical_counterfeiting INTEGER,
  counterfeiting_delta INTEGER,
  current_scammingskill INTEGER,
  current_fraud INTEGER,
  historical_fraud INTEGER,
  fraud_delta INTEGER,
  current_criminaloffenses INTEGER,
  historical_criminaloffenses INTEGER,
  criminaloffenses_delta INTEGER,
  current_jailed INTEGER,
  historical_jailed INTEGER,
  jailed_delta INTEGER,
  current_jailed_timestamp INTEGER,
  current_counterfeiting_timestamp INTEGER,
  current_forgeryskill_timestamp INTEGER,
  current_fraud_timestamp INTEGER,
  current_scammingskill_timestamp INTEGER,
  current_criminaloffenses_timestamp INTEGER,
  historical_jailed_timestamp INTEGER,
  historical_counterfeiting_timestamp INTEGER,
  historical_forgeryskill_timestamp INTEGER,
  historical_fraud_timestamp INTEGER,
  historical_scammingskill_timestamp INTEGER,
  historical_criminaloffenses_timestamp INTEGER,
  lookback_seconds INTEGER NOT NULL,
  historical_timestamp_requested INTEGER NOT NULL,
  notes_json TEXT NOT NULL,
  current_personalstats_json TEXT,
  historical_personalstats_json TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE arrest_scout_future_targets (
  target_user_id INTEGER PRIMARY KEY,
  name TEXT,
  best_score INTEGER NOT NULL DEFAULT 0,
  last_classification TEXT NOT NULL,
  last_counterfeiting_delta INTEGER,
  last_fraud_delta INTEGER,
  last_jailed_delta INTEGER,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  next_check_after INTEGER,
  latest_snapshot_id TEXT,
  notes_json TEXT NOT NULL
);

CREATE INDEX idx_arrest_scout_snapshots_scanned
  ON arrest_scout_snapshots(scanned_at DESC);

CREATE INDEX idx_arrest_scout_results_snapshot_class_score
  ON arrest_scout_results(snapshot_id, classification, score DESC);

CREATE INDEX idx_arrest_scout_results_target_created
  ON arrest_scout_results(target_user_id, created_at DESC);

CREATE INDEX idx_arrest_scout_future_targets_due_score
  ON arrest_scout_future_targets(next_check_after ASC, best_score DESC);

CREATE TABLE arrest_scout_feedback (
  id TEXT PRIMARY KEY,
  result_id TEXT NOT NULL REFERENCES arrest_scout_results(id) ON DELETE CASCADE,
  snapshot_id TEXT NOT NULL REFERENCES arrest_scout_snapshots(id) ON DELETE CASCADE,
  target_user_id INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'fail')),
  profit INTEGER CHECK (profit IS NULL OR profit >= 0),
  submitted_by_torn_user_id INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_arrest_scout_feedback_result
  ON arrest_scout_feedback(result_id, created_at DESC);

CREATE INDEX idx_arrest_scout_feedback_created
  ON arrest_scout_feedback(created_at DESC);

CREATE INDEX idx_arrest_scout_feedback_target
  ON arrest_scout_feedback(target_user_id, created_at DESC);

CREATE TABLE torn_api_keys (
  id TEXT PRIMARY KEY,
  label TEXT,
  encrypted_key TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL UNIQUE,
  submitted_by_torn_user_id INTEGER,
  owner_torn_user_id INTEGER,
  owner_name TEXT,
  access_level INTEGER,
  access_type TEXT,
  faction_access INTEGER,
  status TEXT NOT NULL,
  allowed_features_json TEXT NOT NULL,
  max_requests_per_minute INTEGER,
  last_validated_at INTEGER,
  last_used_at INTEGER,
  last_used_feature TEXT,
  monitor_last_used_at INTEGER,
  paused_until INTEGER,
  failure_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE torn_api_key_usage_windows (
  key_id TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL,
  PRIMARY KEY (key_id, window_start)
);

CREATE INDEX idx_torn_api_keys_submitter
  ON torn_api_keys(submitted_by_torn_user_id, updated_at DESC);

CREATE INDEX idx_torn_api_keys_status
  ON torn_api_keys(status, paused_until, last_used_at);

CREATE INDEX idx_torn_api_key_usage_windows_window
  ON torn_api_key_usage_windows(window_start DESC);

CREATE TABLE chain_watch_schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  start_at INTEGER NOT NULL CHECK (start_at % 3600 = 0),
  finish_at INTEGER CHECK (finish_at % 3600 = 0),
  resume_cancelled_after INTEGER,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  is_open INTEGER NOT NULL DEFAULT 1 CHECK (is_open IN (0, 1)),
  created_by_discord_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX chain_watch_one_unfinished ON chain_watch_schedules(is_open) WHERE is_open = 1;

CREATE TABLE chain_watch_sheets (
  id TEXT PRIMARY KEY,
  watch_id TEXT NOT NULL REFERENCES chain_watch_schedules(id),
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  discord_message_id TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  render_hour INTEGER NOT NULL DEFAULT 0,
  last_payload TEXT,
  sync_token TEXT,
  sync_until INTEGER NOT NULL DEFAULT 0,
  UNIQUE(watch_id, start_at)
);

CREATE TABLE chain_watch_slots (
  watch_id TEXT NOT NULL REFERENCES chain_watch_schedules(id),
  sheet_id TEXT NOT NULL REFERENCES chain_watch_sheets(id),
  start_at INTEGER NOT NULL CHECK (start_at % 3600 = 0),
  assigned_to INTEGER,
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  assignment_actor INTEGER,
  admin_override INTEGER NOT NULL DEFAULT 0 CHECK (admin_override IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  unfilled_alert_sent_at INTEGER,
  unfilled_alert_token TEXT,
  unfilled_alert_until INTEGER NOT NULL DEFAULT 0,
  unfilled_alert_message_id TEXT,
  unfilled_alert_channel_id TEXT,
  unfilled_alert_deleted_at INTEGER,
  check_in_revision INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(watch_id, start_at)
);
CREATE INDEX chain_watch_slots_sheet ON chain_watch_slots(sheet_id, start_at);
CREATE INDEX chain_watch_slots_unfilled_alert_due ON chain_watch_slots(start_at)
  WHERE cancelled = 0 AND assigned_to IS NULL AND unfilled_alert_sent_at IS NULL;
CREATE INDEX chain_watch_slots_unfilled_alert_cleanup ON chain_watch_slots(start_at)
  WHERE unfilled_alert_message_id IS NOT NULL AND unfilled_alert_deleted_at IS NULL;

CREATE TABLE chain_watch_pending_selections (
  id TEXT PRIMARY KEY,
  discord_user_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  watch_id TEXT NOT NULL REFERENCES chain_watch_schedules(id),
  action TEXT NOT NULL CHECK (action IN ('claim', 'leave')),
  starts_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- These checks run inside the same transaction as the assignment, including
-- multi-slot selections. A failure rolls back the entire D1 batch.
CREATE TRIGGER chain_watch_guard_assignment BEFORE UPDATE OF assigned_to ON chain_watch_slots
BEGIN
  SELECT RAISE(ABORT, 'WATCH_SLOT_CANCELLED') WHERE NEW.cancelled = 1 OR EXISTS (
    SELECT 1 FROM chain_watch_schedules w WHERE w.id = NEW.watch_id
      AND w.finish_at IS NOT NULL AND NEW.start_at >= w.finish_at
  );
  SELECT RAISE(ABORT, 'WATCH_SLOT_STARTED')
    WHERE NEW.admin_override = 0 AND NEW.start_at <= unixepoch();
  SELECT RAISE(ABORT, 'WATCH_SLOT_TAKEN') WHERE NEW.admin_override = 0 AND (
    NEW.assignment_actor IS NULL OR
    (OLD.assigned_to IS NOT NULL AND OLD.assigned_to != NEW.assignment_actor) OR
    (NEW.assigned_to IS NOT NULL AND NEW.assigned_to != NEW.assignment_actor)
  );
  SELECT RAISE(ABORT, 'WATCH_NOT_MEMBER') WHERE NEW.assigned_to IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM home_faction_members WHERE member_id = NEW.assigned_to AND is_current = 1
  );
  SELECT RAISE(ABORT, 'WATCH_BREAK_REQUIRED')
    WHERE NEW.admin_override = 0 AND NEW.assigned_to IS NOT NULL AND EXISTS (
    SELECT 1 FROM chain_watch_slots a JOIN chain_watch_slots b
      ON b.watch_id = a.watch_id AND b.assigned_to = a.assigned_to
      AND (
        (a.start_at = NEW.start_at - 7200 AND b.start_at = NEW.start_at - 3600) OR
        (a.start_at = NEW.start_at - 3600 AND b.start_at = NEW.start_at + 3600) OR
        (a.start_at = NEW.start_at + 3600 AND b.start_at = NEW.start_at + 7200)
      )
    WHERE a.watch_id = NEW.watch_id AND a.assigned_to = NEW.assigned_to
      AND a.cancelled = 0 AND b.cancelled = 0
  );
END;

CREATE TRIGGER chain_watch_assignment_changed AFTER UPDATE OF assigned_to ON chain_watch_slots
BEGIN
  UPDATE chain_watch_sheets SET dirty = dirty + 1 WHERE id = NEW.sheet_id;
END;

CREATE INDEX idx_attacks_faction_chain_latest
  ON attacks(attacker_faction_id, COALESCE(ended, started) DESC, id DESC);

CREATE TABLE daily_stats_issue_acceptances (
  member_id INTEGER NOT NULL,
  snapshot_date TEXT NOT NULL,
  issue_status TEXT NOT NULL,
  issue_error TEXT,
  accepted_by INTEGER,
  accepted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (member_id, snapshot_date)
);

CREATE TABLE chain_watch_check_ins (
  id TEXT PRIMARY KEY,
  watch_id TEXT NOT NULL REFERENCES chain_watch_schedules(id),
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  assignment_revision INTEGER NOT NULL,
  assigned_to INTEGER NOT NULL,
  discord_user_id TEXT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  watch_name TEXT NOT NULL,
  member_name TEXT NOT NULL,
  reminder_message_id TEXT,
  reminder_sent_at INTEGER,
  reminder_deleted_at INTEGER,
  confirmed_at INTEGER,
  escalation_message_id TEXT,
  escalation_channel_id TEXT,
  escalation_sent_at INTEGER,
  escalation_deleted_at INTEGER,
  escalation_kind TEXT,
  reminder_error TEXT,
  takeover_button_shown INTEGER NOT NULL DEFAULT 0,
  cancelled_at INTEGER,
  closed_at INTEGER,
  dirty INTEGER NOT NULL DEFAULT 1,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(watch_id, start_at, assignment_revision),
  FOREIGN KEY(watch_id, start_at) REFERENCES chain_watch_slots(watch_id, start_at)
);
CREATE INDEX chain_watch_check_ins_pending ON chain_watch_check_ins(closed_at, cancelled_at, dirty);
CREATE INDEX chain_watch_check_ins_reminder_cleanup ON chain_watch_check_ins(guild_id, cancelled_at, end_at)
  WHERE reminder_message_id IS NOT NULL AND reminder_deleted_at IS NULL;
CREATE INDEX chain_watch_check_ins_escalation_cleanup ON chain_watch_check_ins(guild_id, end_at)
  WHERE escalation_message_id IS NOT NULL AND escalation_deleted_at IS NULL;

CREATE TRIGGER chain_watch_check_in_roster_changed
AFTER UPDATE OF confirmed_at, cancelled_at ON chain_watch_check_ins
WHEN OLD.confirmed_at IS NOT NEW.confirmed_at OR OLD.cancelled_at IS NOT NEW.cancelled_at
BEGIN
  UPDATE chain_watch_sheets SET dirty = dirty + 1
    WHERE watch_id = NEW.watch_id AND start_at < MAX(OLD.end_at, NEW.end_at) AND end_at > NEW.start_at;
END;

CREATE TRIGGER chain_watch_invalidate_check_in AFTER UPDATE OF assigned_to, cancelled ON chain_watch_slots
WHEN OLD.assigned_to IS NOT NEW.assigned_to OR OLD.cancelled != NEW.cancelled
BEGIN
  -- A merge/split also changes the identity of the following shift. Bump its
  -- revision so a merge followed by an undo cannot revive an old button.
  UPDATE chain_watch_slots SET check_in_revision = check_in_revision + 1
    WHERE watch_id = NEW.watch_id AND (start_at = NEW.start_at OR
      (start_at = NEW.start_at + 3600 AND
        CASE WHEN assigned_to = OLD.assigned_to AND OLD.cancelled = 0 THEN 1 ELSE 0 END !=
        CASE WHEN assigned_to = NEW.assigned_to AND NEW.cancelled = 0 THEN 1 ELSE 0 END));
  UPDATE chain_watch_check_ins SET cancelled_at = unixepoch(), dirty = dirty + 1
    WHERE watch_id = NEW.watch_id AND cancelled_at IS NULL AND closed_at IS NULL
      AND assignment_revision != (SELECT check_in_revision FROM chain_watch_slots s
        WHERE s.watch_id = chain_watch_check_ins.watch_id AND s.start_at = chain_watch_check_ins.start_at);
  -- Shortening a multi-hour shift must take effect before the next cron tick.
  UPDATE chain_watch_check_ins SET end_at = NEW.start_at, dirty = dirty + 1
    WHERE watch_id = NEW.watch_id AND start_at < NEW.start_at AND end_at > NEW.start_at
      AND assigned_to = OLD.assigned_to AND cancelled_at IS NULL AND closed_at IS NULL;
END;

CREATE TABLE chain_watch_announcements (
  revision INTEGER NOT NULL DEFAULT 0,
  published_revision INTEGER NOT NULL DEFAULT -1,
  payload_revision INTEGER,
  next_page INTEGER NOT NULL DEFAULT 0,
  watch_id TEXT NOT NULL REFERENCES chain_watch_schedules(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('intro', 'summary')),
  payloads_json TEXT,
  message_ids_json TEXT NOT NULL DEFAULT '[]',
  sent_at INTEGER,
  sync_token TEXT,
  sync_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(watch_id, kind)
);
CREATE INDEX chain_watch_announcements_pending ON chain_watch_announcements(kind, sync_until) WHERE sent_at IS NULL;
CREATE INDEX chain_watch_summaries_pending ON chain_watch_announcements(kind, sync_until)
  WHERE kind = 'summary' AND published_revision < revision;

CREATE TRIGGER chain_watch_summary_assignment_changed AFTER UPDATE OF assigned_to, cancelled ON chain_watch_slots
WHEN NEW.assigned_to IS NOT OLD.assigned_to OR NEW.cancelled != OLD.cancelled
BEGIN
  UPDATE chain_watch_announcements SET revision = revision + 1
    WHERE watch_id = NEW.watch_id AND kind = 'summary'
      AND (sent_at IS NULL OR json_array_length(message_ids_json) > 0);
END;

CREATE TRIGGER chain_watch_summary_schedule_changed AFTER UPDATE OF name, finish_at, is_open ON chain_watch_schedules
WHEN NEW.name IS NOT OLD.name OR NEW.finish_at IS NOT OLD.finish_at OR NEW.is_open != OLD.is_open
BEGIN
  UPDATE chain_watch_announcements SET revision = revision + 1
    WHERE watch_id = NEW.id AND kind = 'summary'
      AND (sent_at IS NULL OR json_array_length(message_ids_json) > 0);
END;

CREATE TRIGGER chain_watch_queue_announcements AFTER INSERT ON chain_watch_schedules
BEGIN
  INSERT INTO chain_watch_announcements(watch_id, kind) VALUES (NEW.id, 'intro'), (NEW.id, 'summary');
END;

-- Pending confirmations are bound to the member and exact remaining shift.
-- Completed rows also retain the takeover history for the public messages.
CREATE TABLE chain_watch_takeovers (
  id TEXT PRIMARY KEY,
  check_in_id TEXT NOT NULL REFERENCES chain_watch_check_ins(id),
  member_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  CHECK (start_at % 3600 = 0 AND end_at % 3600 = 0 AND end_at > start_at)
);
CREATE UNIQUE INDEX chain_watch_takeovers_completed ON chain_watch_takeovers(check_in_id) WHERE confirmed_at IS NOT NULL;
CREATE INDEX chain_watch_takeovers_expiry ON chain_watch_takeovers(expires_at) WHERE confirmed_at IS NULL;

-- A takeover can merge into an unchanged adjacent hour on another daily sheet.
-- Its seeded confirmation must refresh that sheet as well as the reassigned one.
CREATE TRIGGER chain_watch_check_in_roster_created AFTER INSERT ON chain_watch_check_ins
WHEN NEW.confirmed_at IS NOT NULL
BEGIN
  UPDATE chain_watch_sheets SET dirty = dirty + 1
    WHERE watch_id = NEW.watch_id AND start_at < NEW.end_at AND end_at > NEW.start_at;
END;

-- The conditional confirmation UPDATE and every assignment below are one
-- atomic statement. Any failed guard rolls back the confirmation as well.
CREATE TRIGGER chain_watch_complete_takeover AFTER UPDATE OF confirmed_at ON chain_watch_takeovers
WHEN OLD.confirmed_at IS NULL AND NEW.confirmed_at IS NOT NULL
BEGIN
  UPDATE chain_watch_slots
    SET assigned_to = NEW.member_id, assignment_actor = NEW.member_id,
      admin_override = 1, updated_at = unixepoch()
    WHERE watch_id = (SELECT watch_id FROM chain_watch_check_ins WHERE id = NEW.check_in_id)
      AND start_at >= NEW.start_at AND start_at < NEW.end_at;

  -- Taking an occupied/started slot is permitted here, but the normal break
  -- rule still applies, including adjacent assignments across midnight.
  SELECT RAISE(ABORT, 'WATCH_BREAK_REQUIRED') WHERE EXISTS (
    SELECT 1 FROM chain_watch_slots a
    JOIN chain_watch_slots b ON b.watch_id = a.watch_id AND b.start_at = a.start_at + 3600
    JOIN chain_watch_slots c ON c.watch_id = a.watch_id AND c.start_at = a.start_at + 7200
    WHERE a.watch_id = (SELECT watch_id FROM chain_watch_check_ins WHERE id = NEW.check_in_id)
      AND a.assigned_to = NEW.member_id AND b.assigned_to = NEW.member_id AND c.assigned_to = NEW.member_id
      AND a.cancelled = 0 AND b.cancelled = 0 AND c.cancelled = 0
      AND a.start_at < NEW.end_at AND c.start_at >= NEW.start_at
  );

  UPDATE chain_watch_check_ins SET cancelled_at = COALESCE(cancelled_at, unixepoch()), dirty = dirty + 1
    WHERE id = NEW.check_in_id;

  -- Seed a confirmed check-in for the replacement's resulting contiguous block.
  -- This prevents cron from sending them another reminder or missed alert.
  INSERT INTO chain_watch_check_ins
    (id, watch_id, start_at, end_at, assignment_revision, assigned_to, discord_user_id,
      guild_id, channel_id, watch_name, member_name, confirmed_at, created_at)
    SELECT 'takeover:' || NEW.id, original.watch_id, s.start_at,
      (SELECT MAX(t.start_at) + 3600 FROM chain_watch_slots t
        WHERE t.watch_id = original.watch_id AND t.assigned_to = NEW.member_id AND t.cancelled = 0
          AND t.start_at BETWEEN NEW.start_at - 3600 AND NEW.end_at),
      s.check_in_revision, NEW.member_id, NEW.discord_user_id,
      original.guild_id, original.channel_id, original.watch_name, NEW.member_name, NEW.confirmed_at, NEW.confirmed_at
    FROM chain_watch_check_ins original JOIN chain_watch_slots s ON s.watch_id = original.watch_id
    WHERE original.id = NEW.check_in_id AND s.start_at = (
      SELECT MIN(t.start_at) FROM chain_watch_slots t
        WHERE t.watch_id = original.watch_id AND t.assigned_to = NEW.member_id AND t.cancelled = 0
          AND t.start_at BETWEEN NEW.start_at - 3600 AND NEW.end_at)
    ON CONFLICT(watch_id, start_at, assignment_revision) DO UPDATE SET
      end_at = excluded.end_at, confirmed_at = COALESCE(chain_watch_check_ins.confirmed_at, excluded.confirmed_at),
      closed_at = NULL, cancelled_at = NULL, dirty = chain_watch_check_ins.dirty + 1;
END;
CREATE TABLE war_score_state (
  war_id INTEGER PRIMARY KEY REFERENCES wars(id) ON DELETE CASCADE,
  observed_at INTEGER NOT NULL,
  official_start_time INTEGER NOT NULL,
  ended_at INTEGER,
  home_name TEXT NOT NULL,
  enemy_name TEXT NOT NULL,
  home_score REAL NOT NULL,
  enemy_score REAL NOT NULL,
  target REAL NOT NULL,
  original_target REAL
);

CREATE TABLE war_score_history (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  bucket_start INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  home_score REAL NOT NULL,
  enemy_score REAL NOT NULL,
  target REAL NOT NULL,
  PRIMARY KEY (war_id, bucket_start)
);
CREATE TABLE faction_armory_state (
  faction_id INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'weapons' CHECK (category IN ('weapons', 'armor', 'medical')),
  inventory_timestamp INTEGER,
  checked_at INTEGER,
  next_inventory_at INTEGER NOT NULL DEFAULT 0,
  inventory_failures INTEGER NOT NULL DEFAULT 0,
  inventory_error TEXT,
  details_blocked_until INTEGER NOT NULL DEFAULT 0,
  details_error TEXT,
  details_refresh_at INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  source_json TEXT,
  stock_settings_json TEXT NOT NULL DEFAULT '{}',
  stock_alert_next_at INTEGER NOT NULL DEFAULT 0,
  owners_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (faction_id, category)
);
CREATE TABLE faction_armory_inventory (
  faction_id INTEGER NOT NULL,
  uid TEXT NOT NULL,
  model_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  slot_type TEXT NOT NULL,
  borrower_id INTEGER,
  borrower_name TEXT,
  loan_first_seen_at INTEGER,
  category TEXT NOT NULL DEFAULT 'weapons' CHECK (category IN ('weapons', 'armor')),
  PRIMARY KEY (faction_id, uid)
);
CREATE TABLE armory_weapon_details (
  uid TEXT PRIMARY KEY,
  model_id INTEGER NOT NULL,
  details_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  payload_version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE armory_detail_fetch_state (
  uid TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  refetch INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_faction_armory_inventory_category ON faction_armory_inventory(faction_id, category);

CREATE TABLE war_practical_phases (
  id TEXT PRIMARY KEY,
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  target REAL CHECK (target IS NULL OR target > 0),
  scheduled_start INTEGER NOT NULL,
  start_time INTEGER,
  finish_time INTEGER,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'completed', 'skipped', 'cancelled')),
  reason TEXT,
  removed_at INTEGER,
  effects_pending INTEGER NOT NULL DEFAULT 0,
  CHECK (finish_time IS NULL OR (start_time IS NOT NULL AND finish_time >= start_time))
);
CREATE INDEX idx_practical_phases_war ON war_practical_phases(war_id, start_time);
CREATE UNIQUE INDEX idx_practical_phase_active ON war_practical_phases(war_id) WHERE status = 'active' AND removed_at IS NULL;
CREATE UNIQUE INDEX idx_practical_phase_scheduled ON war_practical_phases(war_id) WHERE status = 'scheduled' AND removed_at IS NULL;

CREATE TABLE war_practical_phase_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  changed_at INTEGER NOT NULL,
  actor_id INTEGER,
  action TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL
);
CREATE INDEX idx_practical_phase_audit_war ON war_practical_phase_audit(war_id, id);


CREATE TRIGGER war_practical_phase_insert AFTER INSERT ON wars WHEN NEW.war_type = 'termed'
BEGIN
  INSERT INTO war_practical_phases (id, war_id, target, scheduled_start, start_time, finish_time, status)
  VALUES ('initial-' || NEW.id, NEW.id, NULLIF(NEW.faction_respect_limit, 0), NEW.practical_start_time,
    CASE WHEN NEW.status = 'scheduled' AND COALESCE(NEW.practical_finish_time, NEW.official_end_time) IS NULL THEN NULL ELSE NEW.practical_start_time END,
    COALESCE(NEW.practical_finish_time, NEW.official_end_time),
    CASE WHEN NEW.practical_finish_time IS NOT NULL OR NEW.official_end_time IS NOT NULL THEN 'completed'
         WHEN NEW.status = 'scheduled' THEN 'scheduled' ELSE 'active' END);
END;

CREATE TRIGGER war_practical_phase_convert AFTER UPDATE OF war_type ON wars
WHEN NEW.war_type = 'termed' AND COALESCE(OLD.war_type, 'real') != 'termed' AND NOT EXISTS (SELECT 1 FROM war_practical_phases WHERE war_id = NEW.id)
BEGIN
  INSERT INTO war_practical_phases (id, war_id, target, scheduled_start, start_time, finish_time, status)
  VALUES ('initial-' || NEW.id, NEW.id, NULLIF(NEW.faction_respect_limit, 0), NEW.practical_start_time,
    CASE WHEN NEW.status = 'scheduled' AND COALESCE(NEW.practical_finish_time, NEW.official_end_time) IS NULL THEN NULL ELSE NEW.practical_start_time END,
    COALESCE(NEW.practical_finish_time, NEW.official_end_time),
    CASE WHEN NEW.practical_finish_time IS NOT NULL OR NEW.official_end_time IS NOT NULL THEN 'completed'
         WHEN NEW.status = 'scheduled' THEN 'scheduled' ELSE 'active' END);
END;

CREATE TABLE war_payout_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 80),
  config_json TEXT NOT NULL CHECK (json_valid(config_json)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by INTEGER NOT NULL,
  updated_by INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ranked_research_runs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  from_ts INTEGER NOT NULL,
  to_ts INTEGER NOT NULL,
  request_limit INTEGER NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'paused',
  cursor TEXT,
  discovery_done INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  message TEXT NOT NULL DEFAULT 'Ready to collect',
  snapshot_token TEXT,
  collection_json TEXT,
  retry_at INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_success_at INTEGER,
  last_saved_at INTEGER,
  last_tick_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ranked_research_reports (
  war_id INTEGER PRIMARY KEY,
  start INTEGER NOT NULL,
  end INTEGER NOT NULL,
  report_json TEXT,
  classification TEXT,
  fetched_at INTEGER
);
CREATE TABLE IF NOT EXISTS ranked_research_run_wars (
  run_id TEXT NOT NULL REFERENCES ranked_research_runs(id),
  war_id INTEGER NOT NULL REFERENCES ranked_research_reports(war_id),
  reused INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, war_id)
);
CREATE TABLE IF NOT EXISTS ranked_research_cursors (
  run_id TEXT NOT NULL,
  cursor TEXT NOT NULL,
  PRIMARY KEY (run_id, cursor)
);
CREATE TABLE IF NOT EXISTS ranked_research_attempts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  attempted_at INTEGER NOT NULL,
  war_id INTEGER,
  outcome TEXT
);
CREATE INDEX IF NOT EXISTS idx_ranked_research_attempt_owner ON ranked_research_attempts(owner_id, attempted_at);
CREATE INDEX IF NOT EXISTS idx_ranked_research_attempt_run ON ranked_research_attempts(run_id, attempted_at);
CREATE TABLE IF NOT EXISTS ranked_research_key_cooldowns (
  key_id TEXT PRIMARY KEY REFERENCES torn_api_keys(id),
  until_ts INTEGER NOT NULL,
  last_error TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ranked_research_report_retries (
  run_id TEXT NOT NULL REFERENCES ranked_research_runs(id),
  war_id INTEGER NOT NULL REFERENCES ranked_research_reports(war_id),
  failures INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL,
  unresolved_at_freeze INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, war_id)
);
CREATE TABLE IF NOT EXISTS ranked_research_analyses (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES ranked_research_runs(id),
  snapshot_token TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Wars own attacks through war_id and events through event_id, so an attack can
-- appear under its war and its event. No attack is owned by an event through
-- war_id (the event link audit checks this), so neither branch looks up wars.
CREATE VIEW tracker_attacks AS
SELECT a.id, a.war_id, a.code, a.started, a.ended,
  a.attacker_id, a.attacker_name, a.attacker_level, a.attacker_faction_id, a.attacker_faction_name,
  a.defender_id, a.defender_name, a.defender_level, a.defender_faction_id, a.defender_faction_name,
  a.result, a.respect_gain, a.respect_loss, a.chain, a.is_interrupted,
  a.is_stealthed, a.is_raid, a.is_ranked_war, a.m_fair_fight, a.m_war,
  a.m_retaliation, a.m_group, a.m_overseas, a.m_chain, a.m_warlord,
  a.fetched_at, a.ingest_run_id, a.stats_pending
FROM attacks a
UNION ALL
SELECT a.id, a.event_id AS war_id, a.code, a.started, a.ended,
  a.attacker_id, a.attacker_name, a.attacker_level, a.attacker_faction_id, a.attacker_faction_name,
  a.defender_id, a.defender_name, a.defender_level, a.defender_faction_id, a.defender_faction_name,
  a.result, a.respect_gain, a.respect_loss, a.chain, a.is_interrupted,
  a.is_stealthed, a.is_raid, a.is_ranked_war, a.m_fair_fight, a.m_war,
  a.m_retaliation, a.m_group, a.m_overseas, a.m_chain, a.m_warlord,
  a.fetched_at, a.ingest_run_id, a.stats_pending
FROM attacks a
WHERE a.event_id IS NOT NULL;
CREATE TABLE event_chain_history (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  sampled_at INTEGER NOT NULL,
  chain_count INTEGER,
  attack_id INTEGER,
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (war_id, sampled_at)
);
-- Exact non-bonus sums/counts for events, normal wars and termed practical phases.
-- Counts match AVG: missing respect is excluded; unknown attackers use key 0.
CREATE TABLE war_respect_totals (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK(direction IN ('outgoing', 'incoming')),
  attacker_id INTEGER NOT NULL,
  respect_sum REAL NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (war_id, direction, attacker_id)
);

-- Used only for initialization and boundary/phase edits, never routine averages.
-- Events match attacks by window rather than event_id: these recomputes fire on
-- the same wars change as the triggers that move event_id, in no fixed order.
CREATE VIEW war_respect_contributions AS
  SELECT w.id AS war_id, 'outgoing' AS direction, COALESCE(a.attacker_id, 0) AS attacker_id,
    a.respect_gain AS respect_sum, 1 AS hit_count
  FROM (
    SELECT a.war_id, a.started, a.ended, a.attacker_id, a.attacker_faction_id, a.defender_id,
      a.defender_faction_id, a.result, a.respect_gain, a.chain, a.is_ranked_war
    FROM attacks a WHERE a.war_id IS NOT NULL
    UNION ALL
    SELECT ew.id, a.started, a.ended, a.attacker_id, a.attacker_faction_id, a.defender_id,
      a.defender_faction_id, a.result, a.respect_gain, a.chain, a.is_ranked_war
    FROM wars ew JOIN attacks a ON a.started >= ew.practical_start_time
      AND (ew.practical_finish_time IS NULL OR COALESCE(a.ended, a.started) <= ew.practical_finish_time)
    WHERE ew.war_type = 'event' AND (a.attacker_faction_id = 8803 OR a.defender_faction_id = 8803)
  ) a JOIN wars w ON w.id = a.war_id
  WHERE (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        a.started IS NULL OR (a.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(a.ended, a.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((a.started IS NULL AND pp.reason = 'legacy') OR (
            a.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(a.ended, a.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(a.ended, a.started) <= w.official_end_time)
          ))
      ))
    )
    AND a.attacker_faction_id = 8803
    AND (w.enemy_faction_id IS NULL OR a.defender_faction_id = w.enemy_faction_id)
    AND a.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (a.chain IS NULL OR a.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND a.respect_gain IS NOT NULL
  UNION ALL
  SELECT w.id AS war_id, 'incoming' AS direction, COALESCE(a.attacker_id, 0) AS attacker_id,
    a.respect_gain AS respect_sum, 1 AS hit_count
  FROM (
    SELECT a.war_id, a.started, a.ended, a.attacker_id, a.attacker_faction_id, a.defender_id,
      a.defender_faction_id, a.result, a.respect_gain, a.chain, a.is_ranked_war
    FROM attacks a WHERE a.war_id IS NOT NULL
    UNION ALL
    SELECT ew.id, a.started, a.ended, a.attacker_id, a.attacker_faction_id, a.defender_id,
      a.defender_faction_id, a.result, a.respect_gain, a.chain, a.is_ranked_war
    FROM wars ew JOIN attacks a ON a.started >= ew.practical_start_time
      AND (ew.practical_finish_time IS NULL OR COALESCE(a.ended, a.started) <= ew.practical_finish_time)
    WHERE ew.war_type = 'event' AND (a.attacker_faction_id = 8803 OR a.defender_faction_id = 8803)
  ) a JOIN wars w ON w.id = a.war_id
  WHERE (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        a.started IS NULL OR (a.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(a.ended, a.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((a.started IS NULL AND pp.reason = 'legacy') OR (
            a.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(a.ended, a.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(a.ended, a.started) <= w.official_end_time)
          ))
      ))
    )
    AND a.defender_faction_id = 8803 AND a.defender_id IS NOT NULL
    AND (w.war_type = 'event' OR (w.enemy_faction_id IS NOT NULL
      AND (a.attacker_faction_id = w.enemy_faction_id OR (a.attacker_faction_id IS NULL AND a.is_ranked_war = 1))))
    AND a.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (a.chain IS NULL OR a.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND a.respect_gain IS NOT NULL;

CREATE TRIGGER war_respect_attack_insert AFTER INSERT ON attacks
BEGIN
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT w.id AS war_id, 'outgoing' AS direction, COALESCE(NEW.attacker_id, 0) AS attacker_id,
    NEW.respect_gain AS respect_sum, 1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND NEW.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = NEW.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        NEW.started IS NULL OR (NEW.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((NEW.started IS NULL AND pp.reason = 'legacy') OR (
            NEW.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.official_end_time)
          ))
      ))
    )
    AND NEW.attacker_faction_id = 8803
    AND (w.enemy_faction_id IS NULL OR NEW.defender_faction_id = w.enemy_faction_id)
    AND NEW.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (NEW.chain IS NULL OR NEW.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND NEW.respect_gain IS NOT NULL
  UNION ALL
  SELECT w.id AS war_id, 'incoming' AS direction, COALESCE(NEW.attacker_id, 0) AS attacker_id,
    NEW.respect_gain AS respect_sum, 1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND NEW.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = NEW.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        NEW.started IS NULL OR (NEW.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((NEW.started IS NULL AND pp.reason = 'legacy') OR (
            NEW.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.official_end_time)
          ))
      ))
    )
    AND NEW.defender_faction_id = 8803 AND NEW.defender_id IS NOT NULL
    AND (w.war_type = 'event' OR (w.enemy_faction_id IS NOT NULL
      AND (NEW.attacker_faction_id = w.enemy_faction_id OR (NEW.attacker_faction_id IS NULL AND NEW.is_ranked_war = 1))))
    AND NEW.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (NEW.chain IS NULL OR NEW.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND NEW.respect_gain IS NOT NULL)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0
  ON CONFLICT(war_id, direction, attacker_id) DO UPDATE SET
    respect_sum = CASE WHEN war_respect_totals.hit_count + excluded.hit_count = 0 THEN 0
      ELSE war_respect_totals.respect_sum + excluded.respect_sum END,
    hit_count = war_respect_totals.hit_count + excluded.hit_count;
END;

CREATE TRIGGER war_respect_attack_update AFTER UPDATE OF war_id, started, ended, attacker_id, attacker_faction_id, defender_id, defender_faction_id, result, respect_gain, chain, is_ranked_war ON attacks
WHEN OLD.war_id IS NOT NEW.war_id
  OR OLD.started IS NOT NEW.started
  OR OLD.ended IS NOT NEW.ended
  OR OLD.attacker_id IS NOT NEW.attacker_id
  OR OLD.attacker_faction_id IS NOT NEW.attacker_faction_id
  OR OLD.defender_id IS NOT NEW.defender_id
  OR OLD.defender_faction_id IS NOT NEW.defender_faction_id
  OR OLD.result IS NOT NEW.result
  OR OLD.respect_gain IS NOT NEW.respect_gain
  OR OLD.chain IS NOT NEW.chain
  OR OLD.is_ranked_war IS NOT NEW.is_ranked_war
BEGIN
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT w.id AS war_id, 'outgoing' AS direction, COALESCE(OLD.attacker_id, 0) AS attacker_id,
    -OLD.respect_gain AS respect_sum, -1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND OLD.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = OLD.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        OLD.started IS NULL OR (OLD.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((OLD.started IS NULL AND pp.reason = 'legacy') OR (
            OLD.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.official_end_time)
          ))
      ))
    )
    AND OLD.attacker_faction_id = 8803
    AND (w.enemy_faction_id IS NULL OR OLD.defender_faction_id = w.enemy_faction_id)
    AND OLD.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (OLD.chain IS NULL OR OLD.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND OLD.respect_gain IS NOT NULL
  UNION ALL
  SELECT w.id AS war_id, 'incoming' AS direction, COALESCE(OLD.attacker_id, 0) AS attacker_id,
    -OLD.respect_gain AS respect_sum, -1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND OLD.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = OLD.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        OLD.started IS NULL OR (OLD.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((OLD.started IS NULL AND pp.reason = 'legacy') OR (
            OLD.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.official_end_time)
          ))
      ))
    )
    AND OLD.defender_faction_id = 8803 AND OLD.defender_id IS NOT NULL
    AND (w.war_type = 'event' OR (w.enemy_faction_id IS NOT NULL
      AND (OLD.attacker_faction_id = w.enemy_faction_id OR (OLD.attacker_faction_id IS NULL AND OLD.is_ranked_war = 1))))
    AND OLD.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (OLD.chain IS NULL OR OLD.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND OLD.respect_gain IS NOT NULL
  UNION ALL
  SELECT w.id AS war_id, 'outgoing' AS direction, COALESCE(NEW.attacker_id, 0) AS attacker_id,
    NEW.respect_gain AS respect_sum, 1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND NEW.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = NEW.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        NEW.started IS NULL OR (NEW.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((NEW.started IS NULL AND pp.reason = 'legacy') OR (
            NEW.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.official_end_time)
          ))
      ))
    )
    AND NEW.attacker_faction_id = 8803
    AND (w.enemy_faction_id IS NULL OR NEW.defender_faction_id = w.enemy_faction_id)
    AND NEW.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (NEW.chain IS NULL OR NEW.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND NEW.respect_gain IS NOT NULL
  UNION ALL
  SELECT w.id AS war_id, 'incoming' AS direction, COALESCE(NEW.attacker_id, 0) AS attacker_id,
    NEW.respect_gain AS respect_sum, 1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND NEW.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = NEW.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        NEW.started IS NULL OR (NEW.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((NEW.started IS NULL AND pp.reason = 'legacy') OR (
            NEW.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.official_end_time)
          ))
      ))
    )
    AND NEW.defender_faction_id = 8803 AND NEW.defender_id IS NOT NULL
    AND (w.war_type = 'event' OR (w.enemy_faction_id IS NOT NULL
      AND (NEW.attacker_faction_id = w.enemy_faction_id OR (NEW.attacker_faction_id IS NULL AND NEW.is_ranked_war = 1))))
    AND NEW.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (NEW.chain IS NULL OR NEW.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND NEW.respect_gain IS NOT NULL)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0
  ON CONFLICT(war_id, direction, attacker_id) DO UPDATE SET
    respect_sum = CASE WHEN war_respect_totals.hit_count + excluded.hit_count = 0 THEN 0
      ELSE war_respect_totals.respect_sum + excluded.respect_sum END,
    hit_count = war_respect_totals.hit_count + excluded.hit_count;
END;

CREATE TRIGGER war_respect_attack_delete AFTER DELETE ON attacks
BEGIN
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT w.id AS war_id, 'outgoing' AS direction, COALESCE(OLD.attacker_id, 0) AS attacker_id,
    -OLD.respect_gain AS respect_sum, -1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND OLD.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = OLD.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        OLD.started IS NULL OR (OLD.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((OLD.started IS NULL AND pp.reason = 'legacy') OR (
            OLD.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.official_end_time)
          ))
      ))
    )
    AND OLD.attacker_faction_id = 8803
    AND (w.enemy_faction_id IS NULL OR OLD.defender_faction_id = w.enemy_faction_id)
    AND OLD.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (OLD.chain IS NULL OR OLD.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND OLD.respect_gain IS NOT NULL
  UNION ALL
  SELECT w.id AS war_id, 'incoming' AS direction, COALESCE(OLD.attacker_id, 0) AS attacker_id,
    -OLD.respect_gain AS respect_sum, -1 AS hit_count
  FROM wars w
  WHERE ((w.war_type = 'event' AND OLD.started IS NOT NULL)
      OR (COALESCE(w.war_type, 'real') != 'event' AND w.id = OLD.war_id))
    AND (
      (COALESCE(w.war_type, 'real') != 'termed' AND (
        OLD.started IS NULL OR (OLD.started >= w.practical_start_time
          AND (w.practical_finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.practical_finish_time))
      ))
      OR (w.war_type = 'termed' AND EXISTS (
        SELECT 1 FROM war_practical_phases pp WHERE pp.war_id = w.id
          AND pp.removed_at IS NULL AND pp.status IN ('active', 'completed')
          AND ((OLD.started IS NULL AND pp.reason = 'legacy') OR (
            OLD.started >= pp.start_time
            AND (pp.finish_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= pp.finish_time)
            AND (w.official_end_time IS NULL OR COALESCE(OLD.ended, OLD.started) <= w.official_end_time)
          ))
      ))
    )
    AND OLD.defender_faction_id = 8803 AND OLD.defender_id IS NOT NULL
    AND (w.war_type = 'event' OR (w.enemy_faction_id IS NOT NULL
      AND (OLD.attacker_faction_id = w.enemy_faction_id OR (OLD.attacker_faction_id IS NULL AND OLD.is_ranked_war = 1))))
    AND OLD.result IN ('Hospitalized','Mugged','Attacked','Arrested')
    AND (OLD.chain IS NULL OR OLD.chain NOT IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000))
    AND OLD.respect_gain IS NOT NULL)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0
  ON CONFLICT(war_id, direction, attacker_id) DO UPDATE SET
    respect_sum = CASE WHEN war_respect_totals.hit_count + excluded.hit_count = 0 THEN 0
      ELSE war_respect_totals.respect_sum + excluded.respect_sum END,
    hit_count = war_respect_totals.hit_count + excluded.hit_count;
END;

CREATE TRIGGER war_respect_war_insert AFTER INSERT ON wars
BEGIN
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT * FROM war_respect_contributions WHERE war_id = NEW.id)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0;
END;

-- Termed eligibility uses phases and official end, not the compatibility window.
CREATE TRIGGER war_respect_war_update AFTER UPDATE OF war_type, practical_start_time, practical_finish_time, official_end_time, enemy_faction_id ON wars
WHEN OLD.war_type IS NOT NEW.war_type
  OR OLD.enemy_faction_id IS NOT NEW.enemy_faction_id
  OR (NEW.war_type = 'termed' AND OLD.official_end_time IS NOT NEW.official_end_time)
  OR (COALESCE(NEW.war_type, 'real') != 'termed' AND (
    OLD.practical_start_time IS NOT NEW.practical_start_time
    OR OLD.practical_finish_time IS NOT NEW.practical_finish_time))
BEGIN
  DELETE FROM war_respect_totals WHERE war_id = OLD.id;
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT * FROM war_respect_contributions WHERE war_id = NEW.id)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0;
END;

CREATE TRIGGER war_respect_phase_insert AFTER INSERT ON war_practical_phases
WHEN NEW.removed_at IS NULL AND NEW.status IN ('active', 'completed')
  AND EXISTS (SELECT 1 FROM wars WHERE id = NEW.war_id AND war_type = 'termed')
BEGIN
  DELETE FROM war_respect_totals WHERE war_id = NEW.war_id;
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT * FROM war_respect_contributions WHERE war_id = NEW.war_id)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0;
END;

CREATE TRIGGER war_respect_phase_update AFTER UPDATE OF war_id, start_time, finish_time, status, reason, removed_at ON war_practical_phases
WHEN (OLD.war_id IS NOT NEW.war_id OR OLD.start_time IS NOT NEW.start_time
  OR OLD.finish_time IS NOT NEW.finish_time OR OLD.status IS NOT NEW.status
  OR OLD.reason IS NOT NEW.reason OR OLD.removed_at IS NOT NEW.removed_at)
  AND ((OLD.removed_at IS NULL AND OLD.status IN ('active', 'completed'))
    OR (NEW.removed_at IS NULL AND NEW.status IN ('active', 'completed')))
BEGIN
  DELETE FROM war_respect_totals WHERE war_id IN (OLD.war_id, NEW.war_id)
    AND war_id IN (SELECT id FROM wars WHERE war_type = 'termed');
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT * FROM war_respect_contributions WHERE war_id IN (OLD.war_id, NEW.war_id) AND war_id IN (SELECT id FROM wars WHERE war_type = 'termed'))
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0;
END;

CREATE TRIGGER war_respect_phase_delete AFTER DELETE ON war_practical_phases
WHEN OLD.removed_at IS NULL AND OLD.status IN ('active', 'completed')
  AND EXISTS (SELECT 1 FROM wars WHERE id = OLD.war_id AND war_type = 'termed')
BEGIN
  DELETE FROM war_respect_totals WHERE war_id = OLD.war_id;
  INSERT INTO war_respect_totals (war_id, direction, attacker_id, respect_sum, hit_count)
  SELECT war_id, direction, attacker_id, SUM(respect_sum), SUM(hit_count)
  FROM (SELECT * FROM war_respect_contributions WHERE war_id = OLD.war_id)
  GROUP BY war_id, direction, attacker_id
  HAVING SUM(hit_count) != 0 OR SUM(respect_sum) != 0;
END;

-- Durable exact-replacement work for normal and termed wars.
-- member_id = -1 requests reconciliation after an eligibility/window edit;
-- member_id = 0 tracks unknown attackers that affect the fallback average.
CREATE TABLE war_stats_dirty (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL,
  bucket_start INTEGER NOT NULL,
  PRIMARY KEY (war_id, member_id, bucket_start)
);

CREATE TRIGGER war_stats_attack_insert AFTER INSERT ON attacks
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT w.id, COALESCE(NEW.attacker_id, 0), COALESCE(CAST(NEW.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id IN (NEW.war_id, NEW.event_id)
    AND (w.id IS NEW.event_id OR COALESCE(w.war_type, 'real') != 'event')
    AND NEW.attacker_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(NEW.defender_id, 0), COALESCE(CAST(NEW.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id IN (NEW.war_id, NEW.event_id)
    AND (w.id IS NEW.event_id OR COALESCE(w.war_type, 'real') != 'event')
    AND NEW.defender_faction_id = 8803
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_attack_update AFTER UPDATE OF war_id, started, ended, attacker_id, attacker_name, attacker_faction_id, defender_id, defender_name, defender_faction_id, result, respect_gain, chain, m_fair_fight, m_retaliation, is_ranked_war ON attacks
WHEN OLD.war_id IS NOT NEW.war_id
  OR OLD.started IS NOT NEW.started
  OR OLD.ended IS NOT NEW.ended
  OR OLD.attacker_id IS NOT NEW.attacker_id
  OR OLD.attacker_name IS NOT NEW.attacker_name
  OR OLD.attacker_faction_id IS NOT NEW.attacker_faction_id
  OR OLD.defender_id IS NOT NEW.defender_id
  OR OLD.defender_name IS NOT NEW.defender_name
  OR OLD.defender_faction_id IS NOT NEW.defender_faction_id
  OR OLD.result IS NOT NEW.result
  OR OLD.respect_gain IS NOT NEW.respect_gain
  OR OLD.chain IS NOT NEW.chain
  OR OLD.m_fair_fight IS NOT NEW.m_fair_fight
  OR OLD.m_retaliation IS NOT NEW.m_retaliation
  OR OLD.is_ranked_war IS NOT NEW.is_ranked_war
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT w.id, COALESCE(OLD.attacker_id, 0), COALESCE(CAST(OLD.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id = OLD.war_id AND COALESCE(w.war_type, 'real') != 'event'
    AND OLD.attacker_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(OLD.defender_id, 0), COALESCE(CAST(OLD.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id = OLD.war_id AND COALESCE(w.war_type, 'real') != 'event'
    AND OLD.defender_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(NEW.attacker_id, 0), COALESCE(CAST(NEW.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id = NEW.war_id AND COALESCE(w.war_type, 'real') != 'event'
    AND NEW.attacker_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(NEW.defender_id, 0), COALESCE(CAST(NEW.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id = NEW.war_id AND COALESCE(w.war_type, 'real') != 'event'
    AND NEW.defender_faction_id = 8803
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

-- Wars keep their own update trigger, so a war_id change does not requeue the
-- event and an event_id change does not requeue the war.
CREATE TRIGGER war_stats_attack_event_update AFTER UPDATE OF event_id, started, ended, attacker_id, attacker_name, attacker_faction_id, defender_id, defender_name, defender_faction_id, result, respect_gain, chain, m_fair_fight, m_retaliation, is_ranked_war ON attacks
WHEN OLD.event_id IS NOT NEW.event_id
  OR OLD.started IS NOT NEW.started
  OR OLD.ended IS NOT NEW.ended
  OR OLD.attacker_id IS NOT NEW.attacker_id
  OR OLD.attacker_name IS NOT NEW.attacker_name
  OR OLD.attacker_faction_id IS NOT NEW.attacker_faction_id
  OR OLD.defender_id IS NOT NEW.defender_id
  OR OLD.defender_name IS NOT NEW.defender_name
  OR OLD.defender_faction_id IS NOT NEW.defender_faction_id
  OR OLD.result IS NOT NEW.result
  OR OLD.respect_gain IS NOT NEW.respect_gain
  OR OLD.chain IS NOT NEW.chain
  OR OLD.m_fair_fight IS NOT NEW.m_fair_fight
  OR OLD.m_retaliation IS NOT NEW.m_retaliation
  OR OLD.is_ranked_war IS NOT NEW.is_ranked_war
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT w.id, COALESCE(OLD.attacker_id, 0), COALESCE(CAST(OLD.started / 900 AS INTEGER) * 900, -1)
  FROM wars w WHERE w.id = OLD.event_id AND OLD.attacker_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(OLD.defender_id, 0), COALESCE(CAST(OLD.started / 900 AS INTEGER) * 900, -1)
  FROM wars w WHERE w.id = OLD.event_id AND OLD.defender_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(NEW.attacker_id, 0), COALESCE(CAST(NEW.started / 900 AS INTEGER) * 900, -1)
  FROM wars w WHERE w.id = NEW.event_id AND NEW.attacker_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(NEW.defender_id, 0), COALESCE(CAST(NEW.started / 900 AS INTEGER) * 900, -1)
  FROM wars w WHERE w.id = NEW.event_id AND NEW.defender_faction_id = 8803
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_attack_delete AFTER DELETE ON attacks
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT w.id, COALESCE(OLD.attacker_id, 0), COALESCE(CAST(OLD.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id IN (OLD.war_id, OLD.event_id)
    AND (w.id IS OLD.event_id OR COALESCE(w.war_type, 'real') != 'event')
    AND OLD.attacker_faction_id = 8803
  UNION
  SELECT w.id, COALESCE(OLD.defender_id, 0), COALESCE(CAST(OLD.started / 900 AS INTEGER) * 900, -1)
  FROM wars w
  WHERE w.id IN (OLD.war_id, OLD.event_id)
    AND (w.id IS OLD.event_id OR COALESCE(w.war_type, 'real') != 'event')
    AND OLD.defender_faction_id = 8803
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_war_update AFTER UPDATE OF war_type, practical_start_time, practical_finish_time, official_end_time, enemy_faction_id ON wars
WHEN OLD.war_type IS NOT NEW.war_type
  OR OLD.enemy_faction_id IS NOT NEW.enemy_faction_id
  OR (NEW.war_type = 'termed' AND OLD.official_end_time IS NOT NEW.official_end_time)
  OR (COALESCE(NEW.war_type, 'real') != 'termed' AND (
    OLD.practical_start_time IS NOT NEW.practical_start_time
    OR OLD.practical_finish_time IS NOT NEW.practical_finish_time))
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  VALUES (NEW.id, -1, -1)
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_phase_insert AFTER INSERT ON war_practical_phases
WHEN NEW.removed_at IS NULL AND NEW.status IN ('active', 'completed')
  AND EXISTS (SELECT 1 FROM wars WHERE id = NEW.war_id AND war_type = 'termed')
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT id, -1, -1 FROM wars WHERE id IN (NEW.war_id) AND COALESCE(war_type, 'real') != 'event'
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_phase_update AFTER UPDATE OF war_id, start_time, finish_time, status, reason, removed_at ON war_practical_phases
WHEN (OLD.war_id IS NOT NEW.war_id OR OLD.start_time IS NOT NEW.start_time
  OR OLD.finish_time IS NOT NEW.finish_time OR OLD.status IS NOT NEW.status
  OR OLD.reason IS NOT NEW.reason OR OLD.removed_at IS NOT NEW.removed_at)
  AND ((OLD.removed_at IS NULL AND OLD.status IN ('active', 'completed'))
    OR (NEW.removed_at IS NULL AND NEW.status IN ('active', 'completed')))
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT id, -1, -1 FROM wars WHERE id IN (OLD.war_id, NEW.war_id) AND COALESCE(war_type, 'real') != 'event'
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_phase_delete AFTER DELETE ON war_practical_phases
WHEN OLD.removed_at IS NULL AND OLD.status IN ('active', 'completed')
  AND EXISTS (SELECT 1 FROM wars WHERE id = OLD.war_id AND war_type = 'termed')
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT id, -1, -1 FROM wars WHERE id IN (OLD.war_id) AND COALESCE(war_type, 'real') != 'event'
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_unknown_event_insert AFTER INSERT ON war_respect_totals
WHEN NEW.direction = 'outgoing' AND NEW.attacker_id = 0
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT id, 0, -1 FROM wars WHERE id = NEW.war_id AND war_type = 'event'
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_unknown_event_update AFTER UPDATE ON war_respect_totals
WHEN NEW.direction = 'outgoing' AND NEW.attacker_id = 0
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT id, 0, -1 FROM wars WHERE id = NEW.war_id AND war_type = 'event'
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

CREATE TRIGGER war_stats_unknown_event_delete AFTER DELETE ON war_respect_totals
WHEN OLD.direction = 'outgoing' AND OLD.attacker_id = 0
BEGIN
  INSERT INTO war_stats_dirty (war_id, member_id, bucket_start)
  SELECT id, 0, -1 FROM wars WHERE id = OLD.war_id AND war_type = 'event'
  ON CONFLICT(war_id, member_id, bucket_start) DO NOTHING;
END;

-- Only bonus hits enter this index; ordinary ingestion adds no index row.
CREATE INDEX idx_attacks_war_bonus ON attacks (war_id, started)
WHERE result IN ('Hospitalized','Mugged','Attacked','Arrested')
  AND chain IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000);

-- Respect totals changed since the war's queue was last applied. Bonus hits
-- are revisited only when their own or fallback average may have moved.
CREATE TABLE war_respect_changes (
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK(direction IN ('outgoing', 'incoming')),
  attacker_id INTEGER NOT NULL,
  PRIMARY KEY (war_id, direction, attacker_id)
);

CREATE TRIGGER war_respect_change_insert AFTER INSERT ON war_respect_totals
BEGIN
  INSERT INTO war_respect_changes (war_id, direction, attacker_id)
  VALUES (NEW.war_id, NEW.direction, NEW.attacker_id)
  ON CONFLICT(war_id, direction, attacker_id) DO NOTHING;
END;

CREATE TRIGGER war_respect_change_update AFTER UPDATE ON war_respect_totals
BEGIN
  INSERT INTO war_respect_changes (war_id, direction, attacker_id)
  VALUES (NEW.war_id, NEW.direction, NEW.attacker_id)
  ON CONFLICT(war_id, direction, attacker_id) DO NOTHING;
END;

CREATE TRIGGER war_respect_change_delete AFTER DELETE ON war_respect_totals
BEGIN
  INSERT INTO war_respect_changes (war_id, direction, attacker_id)
  SELECT OLD.war_id, OLD.direction, OLD.attacker_id
  WHERE EXISTS (SELECT 1 FROM wars WHERE id = OLD.war_id)
  ON CONFLICT(war_id, direction, attacker_id) DO NOTHING;
END;

-- Events select attacks by window instead of owning them through war_id. Store
-- that membership on the attack, like war_id, so an attack can belong to a war
-- and an event, and both can read their attacks through the same kind of index.
-- Events never overlap each other (readTrackerOverlap), so one column suffices.
-- The rule matches the tracker_attacks view's event branch (EVENT_ATTACK_MATCH_SQL).
-- Only event attacks enter these indexes.
CREATE INDEX idx_attacks_event_attacker_started ON attacks (event_id, attacker_id, started)
WHERE event_id IS NOT NULL;
CREATE INDEX idx_attacks_event_defender_started ON attacks (event_id, defender_id, started)
WHERE event_id IS NOT NULL;

-- Ingestion sets event_id inline; this corrects only inserts that did not.
CREATE TRIGGER attack_event_id_insert AFTER INSERT ON attacks
WHEN NEW.event_id IS NOT (
  SELECT w.id FROM wars w
  WHERE w.war_type = 'event'
    AND NEW.started >= w.practical_start_time
    AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time)
    AND (NEW.attacker_faction_id = 8803 OR NEW.defender_faction_id = 8803)
  ORDER BY w.id LIMIT 1
)
BEGIN
  UPDATE attacks SET event_id = (
    SELECT w.id FROM wars w
    WHERE w.war_type = 'event'
      AND NEW.started >= w.practical_start_time
      AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time)
      AND (NEW.attacker_faction_id = 8803 OR NEW.defender_faction_id = 8803)
    ORDER BY w.id LIMIT 1
  ) WHERE id = NEW.id;
END;

-- Completion updates fill in ended, which can move an attack past a finish time.
CREATE TRIGGER attack_event_id_update AFTER UPDATE OF started, ended, attacker_faction_id, defender_faction_id ON attacks
WHEN NEW.event_id IS NOT (
  SELECT w.id FROM wars w
  WHERE w.war_type = 'event'
    AND NEW.started >= w.practical_start_time
    AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time)
    AND (NEW.attacker_faction_id = 8803 OR NEW.defender_faction_id = 8803)
  ORDER BY w.id LIMIT 1
)
BEGIN
  UPDATE attacks SET event_id = (
    SELECT w.id FROM wars w
    WHERE w.war_type = 'event'
      AND NEW.started >= w.practical_start_time
      AND (w.practical_finish_time IS NULL OR COALESCE(NEW.ended, NEW.started) <= w.practical_finish_time)
      AND (NEW.attacker_faction_id = 8803 OR NEW.defender_faction_id = 8803)
    ORDER BY w.id LIMIT 1
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER attack_event_id_war_insert AFTER INSERT ON wars
WHEN NEW.war_type = 'event'
BEGIN
  UPDATE attacks SET event_id = NEW.id
  WHERE started >= NEW.practical_start_time
    AND (NEW.practical_finish_time IS NULL OR COALESCE(ended, started) <= NEW.practical_finish_time)
    AND (attacker_faction_id = 8803 OR defender_faction_id = 8803)
    AND event_id IS NOT NEW.id;
END;

-- Window edits and type changes touch only attacks whose membership changes.
CREATE TRIGGER attack_event_id_war_update AFTER UPDATE OF war_type, practical_start_time, practical_finish_time ON wars
WHEN (OLD.war_type = 'event' OR NEW.war_type = 'event')
  AND (OLD.war_type IS NOT NEW.war_type
    OR OLD.practical_start_time IS NOT NEW.practical_start_time
    OR OLD.practical_finish_time IS NOT NEW.practical_finish_time)
BEGIN
  UPDATE attacks SET event_id = NULL
  WHERE event_id = NEW.id
    AND NOT COALESCE(NEW.war_type = 'event'
      AND started >= NEW.practical_start_time
      AND (NEW.practical_finish_time IS NULL OR COALESCE(ended, started) <= NEW.practical_finish_time)
      AND (attacker_faction_id = 8803 OR defender_faction_id = 8803), 0);
  UPDATE attacks SET event_id = NEW.id
  WHERE NEW.war_type = 'event'
    AND started >= NEW.practical_start_time
    AND (NEW.practical_finish_time IS NULL OR COALESCE(ended, started) <= NEW.practical_finish_time)
    AND (attacker_faction_id = 8803 OR defender_faction_id = 8803)
    AND event_id IS NOT NEW.id;
END;

CREATE TRIGGER attack_event_id_war_delete AFTER DELETE ON wars
WHEN OLD.war_type = 'event'
BEGIN
  UPDATE attacks SET event_id = NULL WHERE event_id = OLD.id;
END;

-- Only event bonus hits enter this index, like idx_attacks_war_bonus for wars.
CREATE INDEX idx_attacks_event_bonus ON attacks (event_id, started)
WHERE event_id IS NOT NULL
  AND result IN ('Hospitalized','Mugged','Attacked','Arrested')
  AND chain IN (10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000);

-- Saved missing member/date pairs, including pending and accepted issues.
-- Status, errors and acceptance are read from their existing authoritative rows.
CREATE TABLE daily_stats_attention_gaps (
  member_id INTEGER NOT NULL,
  snapshot_date TEXT NOT NULL,
  PRIMARY KEY (member_id, snapshot_date)
);
CREATE INDEX idx_daily_stats_attention_gaps_date
  ON daily_stats_attention_gaps(snapshot_date);
CREATE INDEX idx_daily_stats_issue_acceptances_date
  ON daily_stats_issue_acceptances(snapshot_date);

-- These run in the same transaction as collection/repair writes. Existing queue
-- rows expose changed errors/status immediately without rewriting the gap table.
CREATE TRIGGER daily_attention_queue_insert AFTER INSERT ON member_personal_stats_recent
BEGIN
  INSERT OR IGNORE INTO daily_stats_attention_gaps (member_id, snapshot_date)
  SELECT NEW.member_id, NEW.snapshot_date
  WHERE EXISTS (SELECT 1 FROM home_faction_members m
    WHERE m.member_id = NEW.member_id AND m.faction_id = 8803
      AND m.is_current = 1 AND m.report_exempt = 0
      AND (m.current_join_date IS NULL OR NEW.snapshot_date >= m.current_join_date))
    AND NOT EXISTS (SELECT 1 FROM member_lifestyle_stat_snapshots s
      WHERE s.member_id = NEW.member_id AND s.snapshot_date = NEW.snapshot_date
        AND s.personal_ready = 1);
END;

CREATE TRIGGER daily_attention_snapshot_insert AFTER INSERT ON member_lifestyle_stat_snapshots
BEGIN
  DELETE FROM daily_stats_attention_gaps
  WHERE member_id = NEW.member_id AND snapshot_date = NEW.snapshot_date
    AND NEW.personal_ready = 1;
  INSERT OR IGNORE INTO daily_stats_attention_gaps (member_id, snapshot_date)
  SELECT NEW.member_id, NEW.snapshot_date
  WHERE EXISTS (SELECT 1 FROM home_faction_members m
    WHERE m.member_id = NEW.member_id AND m.faction_id = 8803
      AND m.is_current = 1 AND m.report_exempt = 0
      AND (m.current_join_date IS NULL OR NEW.snapshot_date >= m.current_join_date))
    AND NOT EXISTS (SELECT 1 FROM member_lifestyle_stat_snapshots s
      WHERE s.member_id = NEW.member_id AND s.snapshot_date = NEW.snapshot_date
        AND s.personal_ready = 1);
END;

CREATE TRIGGER daily_attention_snapshot_ready AFTER UPDATE OF personal_ready ON member_lifestyle_stat_snapshots
WHEN OLD.personal_ready IS NOT NEW.personal_ready
BEGIN
  DELETE FROM daily_stats_attention_gaps
  WHERE member_id = NEW.member_id AND snapshot_date = NEW.snapshot_date
    AND NEW.personal_ready = 1;
  INSERT OR IGNORE INTO daily_stats_attention_gaps (member_id, snapshot_date)
  SELECT NEW.member_id, NEW.snapshot_date
  WHERE EXISTS (SELECT 1 FROM home_faction_members m
    WHERE m.member_id = NEW.member_id AND m.faction_id = 8803
      AND m.is_current = 1 AND m.report_exempt = 0
      AND (m.current_join_date IS NULL OR NEW.snapshot_date >= m.current_join_date))
    AND NOT EXISTS (SELECT 1 FROM member_lifestyle_stat_snapshots s
      WHERE s.member_id = NEW.member_id AND s.snapshot_date = NEW.snapshot_date
        AND s.personal_ready = 1);
END;

CREATE TRIGGER daily_attention_snapshot_delete AFTER DELETE ON member_lifestyle_stat_snapshots
BEGIN
  INSERT OR IGNORE INTO daily_stats_attention_gaps (member_id, snapshot_date)
  SELECT OLD.member_id, OLD.snapshot_date
  WHERE EXISTS (SELECT 1 FROM home_faction_members m
    WHERE m.member_id = OLD.member_id AND m.faction_id = 8803
      AND m.is_current = 1 AND m.report_exempt = 0
      AND (m.current_join_date IS NULL OR OLD.snapshot_date >= m.current_join_date))
    AND NOT EXISTS (SELECT 1 FROM member_lifestyle_stat_snapshots s
      WHERE s.member_id = OLD.member_id AND s.snapshot_date = OLD.snapshot_date
        AND s.personal_ready = 1);
END;

CREATE TRIGGER daily_attention_acceptance_insert AFTER INSERT ON daily_stats_issue_acceptances
BEGIN
  INSERT OR IGNORE INTO daily_stats_attention_gaps (member_id, snapshot_date)
  SELECT NEW.member_id, NEW.snapshot_date
  WHERE EXISTS (SELECT 1 FROM home_faction_members m
    WHERE m.member_id = NEW.member_id AND m.faction_id = 8803
      AND m.is_current = 1 AND m.report_exempt = 0
      AND (m.current_join_date IS NULL OR NEW.snapshot_date >= m.current_join_date))
    AND NOT EXISTS (SELECT 1 FROM member_lifestyle_stat_snapshots s
      WHERE s.member_id = NEW.member_id AND s.snapshot_date = NEW.snapshot_date
        AND s.personal_ready = 1);
END;

-- Company recruitment (0210)
CREATE TABLE recruitment_scan (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','running','paused','completed','failed')),
  next_offset INTEGER NOT NULL DEFAULT 0,
  pages_saved INTEGER NOT NULL DEFAULT 0,
  players_saved INTEGER NOT NULL DEFAULT 0,
  calls_used INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  retry_at INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_value INTEGER
);
INSERT INTO recruitment_scan(id) VALUES(1);

CREATE TABLE recruitment_work_stats (
  player_id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  total_work_stats INTEGER NOT NULL,
  hof_position INTEGER NOT NULL,
  work_stats_checked_at INTEGER NOT NULL
);
CREATE INDEX idx_recruitment_stats ON recruitment_work_stats(total_work_stats DESC, player_id);

-- Reservations persist across ticks, retries, pauses and new scans.
CREATE TABLE recruitment_attempts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  attempted_at INTEGER NOT NULL,
  offset INTEGER NOT NULL
);
CREATE INDEX idx_recruitment_attempt_key ON recruitment_attempts(key_id, attempted_at);

CREATE TABLE recruitment_snapshots (
  id TEXT PRIMARY KEY,
  snapshot_date TEXT NOT NULL,
  imported_at INTEGER NOT NULL,
  total_players INTEGER NOT NULL,
  unemployed INTEGER NOT NULL,
  city_jobs INTEGER NOT NULL,
  excluded_fed INTEGER NOT NULL
);
CREATE TABLE recruitment_snapshot_players (
  snapshot_id TEXT NOT NULL REFERENCES recruitment_snapshots(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  city_job TEXT,
  level INTEGER NOT NULL,
  faction_id INTEGER,
  PRIMARY KEY(snapshot_id, player_id)
);
CREATE INDEX idx_recruitment_snapshot_job ON recruitment_snapshot_players(snapshot_id, city_job, player_id);
CREATE TABLE recruitment_current_snapshot (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  snapshot_id TEXT REFERENCES recruitment_snapshots(id)
);
INSERT INTO recruitment_current_snapshot(id) VALUES(1);

-- Cached recruitment results (0211)
-- Keep published stats stable until the manual scan has completed.
CREATE TABLE recruitment_scan_stats (
  run_id TEXT NOT NULL,
  player_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  total_work_stats INTEGER NOT NULL,
  hof_position INTEGER NOT NULL,
  work_stats_checked_at INTEGER NOT NULL,
  PRIMARY KEY(run_id, player_id)
);
INSERT INTO recruitment_scan_stats
SELECT s.run_id, w.* FROM recruitment_work_stats w, recruitment_scan s
WHERE s.status IN ('running','paused','failed') AND w.work_stats_checked_at >= s.started_at;
ALTER TABLE recruitment_scan ADD COLUMN results_pending INTEGER NOT NULL DEFAULT 0;

CREATE TABLE recruitment_result_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  stats_version TEXT NOT NULL DEFAULT 'initial',
  version INTEGER NOT NULL DEFAULT 0
);
INSERT INTO recruitment_result_state(id) VALUES(1);
CREATE TABLE recruitment_results (
  version INTEGER PRIMARY KEY,
  snapshot_id TEXT,
  stats_version TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  built_at INTEGER NOT NULL
);
-- Small JSON chunks avoid D1's per-row size limit for the full candidate list.
CREATE TABLE recruitment_result_chunks (
  version INTEGER NOT NULL REFERENCES recruitment_results(version) ON DELETE CASCADE,
  chunk_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY(version, chunk_id)
);
-- Bootstrap existing data once on the next scheduler tick, never on page reads.
UPDATE recruitment_scan SET results_pending = 1;
