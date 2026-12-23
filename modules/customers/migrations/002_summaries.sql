-- New customers by day on the store's clock, kept by the worker so figures over years stay fast (docs/summaries.md).
-- Its store protection comes from protect_store_tables(), which runs after every round of migrations.
CREATE TABLE customer_days (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day date NOT NULL,
  country text NOT NULL,
  city text NOT NULL,
  customers integer NOT NULL,
  PRIMARY KEY (store_id, day, country, city)
);
