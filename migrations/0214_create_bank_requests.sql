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
