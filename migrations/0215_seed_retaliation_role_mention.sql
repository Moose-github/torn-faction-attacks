-- Notify the retaliation role on new opportunities through the existing mention settings.
INSERT INTO discord_admin_alert_subscriptions (alert_key, subscription_type, discord_id, enabled)
VALUES ('retaliation_board', 'role', '1119319338864869398', 1)
ON CONFLICT(alert_key, subscription_type, discord_id) DO UPDATE SET
  enabled = 1,
  updated_at = unixepoch();
