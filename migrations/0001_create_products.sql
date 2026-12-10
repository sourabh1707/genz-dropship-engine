CREATE TABLE IF NOT EXISTS products (
  slug TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL CHECK (price >= 0),
  currency TEXT NOT NULL DEFAULT 'GBP',
  image TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  button_text TEXT NOT NULL DEFAULT 'Coming soon',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_active_updated
ON products (active, updated_at DESC);
