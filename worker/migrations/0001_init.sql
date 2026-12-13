-- Schema v1 for Minimal Beta Tester Authorization System
-- All timestamps are UTC epoch milliseconds (INTEGER).

CREATE TABLE IF NOT EXISTS testers (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  activated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_testers_status_expires
  ON testers (status, expires_at);

CREATE TABLE IF NOT EXISTS activation_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('unused', 'consumed', 'revoked')),
  created_at INTEGER NOT NULL,
  consumed_at INTEGER,
  tester_id TEXT REFERENCES testers (id)
);

CREATE INDEX IF NOT EXISTS idx_activation_codes_hash
  ON activation_codes (code_hash);

CREATE INDEX IF NOT EXISTS idx_activation_codes_status
  ON activation_codes (status);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  tester_id TEXT NOT NULL REFERENCES testers (id),
  installation_id_hash TEXT NOT NULL,
  access_token_hash TEXT NOT NULL UNIQUE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  access_expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_validated_at INTEGER,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_sessions_tester
  ON sessions (tester_id);

CREATE INDEX IF NOT EXISTS idx_sessions_access_hash
  ON sessions (access_token_hash);

CREATE INDEX IF NOT EXISTS idx_sessions_refresh_hash
  ON sessions (refresh_token_hash);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
