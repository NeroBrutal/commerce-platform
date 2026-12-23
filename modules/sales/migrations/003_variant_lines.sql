-- Each line names what was really sold: the variant, with its name and SKU as they were (docs/variants.md). Lines
-- written before point at their product's one variant. Row security holds even the owner of the tables, so it is
-- lifted for this one change and put back at once.
ALTER TABLE order_lines ADD COLUMN variant_id uuid;
ALTER TABLE order_lines ADD COLUMN variant_title jsonb;
ALTER TABLE order_lines ADD COLUMN sku text;
ALTER TABLE order_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE variants NO FORCE ROW LEVEL SECURITY;
UPDATE order_lines l SET variant_id = v.id FROM variants v WHERE v.product_id = l.product_id AND v."values" = '{}';
ALTER TABLE variants FORCE ROW LEVEL SECURITY;
ALTER TABLE order_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE order_lines ALTER COLUMN variant_id SET NOT NULL;
-- A variant orders name is never deleted: the catalog keeps it as removed instead.
ALTER TABLE order_lines ADD FOREIGN KEY (store_id, variant_id) REFERENCES variants (store_id, id);
CREATE INDEX ON order_lines (store_id, variant_id);
