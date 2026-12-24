-- A tax return for one period, kept once the accountant has touched it: the adjustments they added, each with a note,
-- and once filed, the boxes as they were filed, the authority's reference, and the entry that moved the period's
-- output and input tax into what is due. Periods nobody has touched yet are worked out on the fly.
CREATE TABLE tax_returns (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  scheme text NOT NULL CHECK (scheme IN ('ae_vat', 'sa_vat', 'in_gst')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  -- [{ "id": "…", "box": "9", "column": "adjustment", "amount": -1500, "note": "…" }]
  adjustments jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(adjustments) = 'array'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filed')),
  boxes jsonb,
  -- What is due (above nothing) or to be refunded (below nothing), in the smallest unit.
  net bigint,
  reference text NOT NULL DEFAULT '',
  filed_by text,
  filed_at timestamptz,
  entry_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, starts_on),
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, entry_id) REFERENCES journal_entries (store_id, id),
  CHECK (ends_on >= starts_on),
  CHECK ((status = 'filed') = (filed_at IS NOT NULL)),
  CHECK ((status = 'filed') = (boxes IS NOT NULL))
);
