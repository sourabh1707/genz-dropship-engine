CREATE TABLE IF NOT EXISTS cj_api_tokens (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  open_id TEXT NOT NULL DEFAULT '',
  access_token_ciphertext TEXT NOT NULL,
  refresh_token_ciphertext TEXT NOT NULL DEFAULT '',
  access_expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
