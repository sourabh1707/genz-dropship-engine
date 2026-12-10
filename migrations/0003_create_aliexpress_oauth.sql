CREATE TABLE IF NOT EXISTS aliexpress_oauth_states (
  state_hash TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aliexpress_oauth_states_expiry
ON aliexpress_oauth_states (expires_at);

CREATE TABLE IF NOT EXISTS aliexpress_oauth_tokens (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token_ciphertext TEXT NOT NULL,
  refresh_ciphertext TEXT NOT NULL,
  access_expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER NOT NULL,
  seller_id TEXT NOT NULL DEFAULT '',
  account TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
