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
