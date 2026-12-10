ALTER TABLE products ADD COLUMN supplier_id TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_sku TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_cost TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_currency TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_warehouse TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_stock TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_product_url TEXT NOT NULL DEFAULT '';
