-- Sales by variant and by option value (docs/variants.md). Each order line keeps its variant's values with their
-- options' names, as they were when it was ordered. Lines already ordered as a variant with values get them from that
-- variant now; a line ordered while its product had no options keeps none, even if the product has options since.
-- Row security holds even the owner of the tables, so it is lifted for this one change and put back at once.
ALTER TABLE order_lines ADD COLUMN choices jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE order_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE variants NO FORCE ROW LEVEL SECURITY;
ALTER TABLE product_options NO FORCE ROW LEVEL SECURITY;
ALTER TABLE product_option_values NO FORCE ROW LEVEL SECURITY;
UPDATE order_lines l SET choices = c.choices
FROM (
  SELECT v.id, jsonb_agg(jsonb_build_object('option', o.name, 'value', ov.name) ORDER BY o.position) AS choices
  FROM variants v
  CROSS JOIN LATERAL unnest(v."values") AS x(value_id)
  JOIN product_option_values ov ON ov.id = x.value_id
  JOIN product_options o ON o.id = ov.option_id
  GROUP BY v.id
) c
WHERE c.id = l.variant_id AND l.variant_title IS NOT NULL;
ALTER TABLE product_option_values FORCE ROW LEVEL SECURITY;
ALTER TABLE product_options FORCE ROW LEVEL SECURITY;
ALTER TABLE variants FORCE ROW LEVEL SECURITY;
ALTER TABLE order_lines FORCE ROW LEVEL SECURITY;

-- Their store protection comes from protect_store_tables(), which runs after every round of migrations.
CREATE TABLE sales_variant_days (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day date NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  sales bigint NOT NULL,
  orders integer NOT NULL,
  items bigint NOT NULL,
  title jsonb NOT NULL,
  variant_title jsonb,
  last_at timestamptz NOT NULL,
  PRIMARY KEY (store_id, day, variant_id)
);
CREATE INDEX ON sales_variant_days (store_id, variant_id, day);

CREATE TABLE sales_option_days (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day date NOT NULL,
  key text NOT NULL,
  sales bigint NOT NULL,
  orders integer NOT NULL,
  items bigint NOT NULL,
  option jsonb NOT NULL,
  value jsonb NOT NULL,
  last_at timestamptz NOT NULL,
  PRIMARY KEY (store_id, day, key)
);
CREATE INDEX ON sales_option_days (store_id, key, day);
