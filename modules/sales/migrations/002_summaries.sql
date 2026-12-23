-- Orders by day on the store's clock, kept by the worker so figures over years stay fast (docs/summaries.md).
-- Their store protection comes from protect_store_tables(), which runs after every round of migrations.
CREATE TABLE sales_days (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day date NOT NULL,
  country text NOT NULL,
  city text NOT NULL,
  payment_method text NOT NULL,
  status text NOT NULL,
  sales bigint NOT NULL,
  orders integer NOT NULL,
  items bigint NOT NULL,
  PRIMARY KEY (store_id, day, country, city, payment_method, status)
);

CREATE TABLE sales_product_days (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day date NOT NULL,
  product_id uuid NOT NULL,
  sales bigint NOT NULL,
  orders integer NOT NULL,
  items bigint NOT NULL,
  title jsonb NOT NULL,
  last_at timestamptz NOT NULL,
  PRIMARY KEY (store_id, day, product_id)
);
-- A product's latest name, found from its latest day.
CREATE INDEX ON sales_product_days (store_id, product_id, day);

CREATE TABLE sales_product_detail_days (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day date NOT NULL,
  product_id uuid NOT NULL,
  country text NOT NULL,
  city text NOT NULL,
  payment_method text NOT NULL,
  status text NOT NULL,
  sales bigint NOT NULL,
  orders integer NOT NULL,
  items bigint NOT NULL,
  PRIMARY KEY (store_id, day, product_id, country, city, payment_method, status)
);
