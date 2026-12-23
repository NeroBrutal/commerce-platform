-- What a product comes in (Colour, Size), and what is really sold: one variant per choice of each option, or one for a
-- product without options. See docs/variants.md.
CREATE TABLE product_options (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 3),
  name jsonb NOT NULL,
  kind text NOT NULL DEFAULT 'plain' CHECK (kind IN ('plain', 'colour')),
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, product_id) REFERENCES products (store_id, id) ON DELETE CASCADE
);
CREATE INDEX ON product_options (store_id, product_id);

CREATE TABLE product_option_values (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  option_id uuid NOT NULL,
  position integer NOT NULL,
  name jsonb NOT NULL,
  swatch text CHECK (swatch ~ '^#[0-9a-f]{6}$'),
  picture_id uuid,
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, option_id) REFERENCES product_options (store_id, id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, picture_id) REFERENCES media (store_id, id)
);
CREATE INDEX ON product_option_values (store_id, option_id);

CREATE TABLE variants (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  "values" uuid[] NOT NULL DEFAULT '{}',
  title jsonb NOT NULL,
  position integer NOT NULL,
  sku text,
  barcode text,
  price bigint CHECK (price >= 0),
  picture_id uuid,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id),
  UNIQUE (product_id, "values"),
  FOREIGN KEY (store_id, product_id) REFERENCES products (store_id, id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, picture_id) REFERENCES media (store_id, id)
);
CREATE INDEX ON variants (store_id, product_id, position);
-- A SKU names one variant in the store, wherever it is. A removed variant gives its SKU up.
CREATE UNIQUE INDEX ON variants (store_id, sku) WHERE sku IS NOT NULL AND status <> 'removed';

-- Every product there is gets its one variant. Row security holds even the owner of the table, so it is lifted for
-- this one change and put back at once.
ALTER TABLE products NO FORCE ROW LEVEL SECURITY;
INSERT INTO variants (store_id, product_id, title, position) SELECT store_id, id, '{}'::jsonb, 1 FROM products;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
