CREATE TABLE IF NOT EXISTS supplier_products (
  product_id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  product_url TEXT NOT NULL DEFAULT '',
  main_image_url TEXT NOT NULL DEFAULT '',
  supplier_shop_url TEXT NOT NULL DEFAULT '',
  supplier_id TEXT NOT NULL DEFAULT '',
  sale_price TEXT NOT NULL DEFAULT '',
  sale_currency TEXT NOT NULL DEFAULT '',
  evaluation_rate TEXT NOT NULL DEFAULT '',
  latest_volume INTEGER,
  ship_to_days TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  source_json TEXT NOT NULL,
  retrieved_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_retrieved
ON supplier_products (retrieved_at DESC);
