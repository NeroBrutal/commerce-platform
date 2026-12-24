-- The people and businesses the store buys from. Customers live in the customers app.
CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name text NOT NULL,
  email text,
  phone text,
  city text,
  country text,
  tax_number text,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id)
);
--> statement-breakpoint
CREATE INDEX suppliers_name ON suppliers (store_id, lower(name));
--> statement-breakpoint
-- Tax rates the store adds itself, such as "VAT 5%". Each has one part or more (India's GST 18% is CGST 9% and SGST
-- 9%), each part a rate in hundredths of a percent (500 is 5%) and the accounts its tax goes to:
-- [{ "name": "CGST", "rate": 900, "salesAccountId": "…", "purchasesAccountId": "…" }]
CREATE TABLE taxes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name jsonb NOT NULL,
  applies text NOT NULL CHECK (applies IN ('sales', 'purchases', 'both')),
  parts jsonb NOT NULL CHECK (jsonb_typeof(parts) = 'array' AND jsonb_array_length(parts) BETWEEN 1 AND 4),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id)
);
--> statement-breakpoint
-- Invoices and credit notes to customers; bills and credits from suppliers. Amounts are in the smallest unit of the
-- store's currency. `settled` is what payments and credits have taken off the total so far.
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('invoice', 'credit_note', 'bill', 'supplier_credit')),
  number text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'cancelled')),
  customer_id uuid,
  supplier_id uuid,
  date date NOT NULL,
  due_date date NOT NULL,
  -- The supplier's own number on a bill, or the customer's order number on an invoice.
  reference text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  currency text NOT NULL,
  subtotal bigint NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  tax bigint NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total bigint NOT NULL DEFAULT 0 CHECK (total >= 0),
  settled bigint NOT NULL DEFAULT 0,
  -- The invoice or bill a credit is against, if any.
  credits_id uuid,
  entry_id uuid,
  cancel_entry_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE (store_id, number),
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, customer_id) REFERENCES customers (store_id, id),
  FOREIGN KEY (store_id, supplier_id) REFERENCES suppliers (store_id, id),
  FOREIGN KEY (store_id, credits_id) REFERENCES documents (store_id, id),
  FOREIGN KEY (store_id, entry_id) REFERENCES journal_entries (store_id, id),
  FOREIGN KEY (store_id, cancel_entry_id) REFERENCES journal_entries (store_id, id),
  -- Customers on the sales side, suppliers on the purchases side.
  CHECK (CASE WHEN kind IN ('invoice', 'credit_note') THEN customer_id IS NOT NULL AND supplier_id IS NULL
              ELSE supplier_id IS NOT NULL AND customer_id IS NULL END),
  CHECK ((status = 'draft') = (number IS NULL)),
  CHECK ((status = 'draft') = (entry_id IS NULL)),
  CHECK ((status = 'cancelled') = (cancel_entry_id IS NOT NULL)),
  CHECK (subtotal + tax = total),
  CHECK (settled >= 0 AND settled <= total),
  CHECK (due_date >= date)
);
--> statement-breakpoint
CREATE INDEX documents_date ON documents (store_id, kind, date);
--> statement-breakpoint
CREATE INDEX documents_customer ON documents (store_id, customer_id);
--> statement-breakpoint
CREATE INDEX documents_supplier ON documents (store_id, supplier_id);
--> statement-breakpoint
CREATE TABLE document_lines (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  position smallint NOT NULL,
  description text NOT NULL,
  quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
  unit_price bigint NOT NULL CHECK (unit_price >= 0),
  account_id uuid NOT NULL,
  tax_id uuid,
  -- Worked out when the line is saved: quantity times price, and the tax on it, both rounded to the smallest unit.
  net bigint NOT NULL CHECK (net >= 0),
  tax bigint NOT NULL CHECK (tax >= 0),
  -- The tax rate's parts as they were when the line was saved: [{ "name", "rate", "accountId", "amount" }]. A posted
  -- document keeps them, whatever happens to the rate later.
  tax_parts jsonb NOT NULL DEFAULT '[]',
  FOREIGN KEY (store_id, document_id) REFERENCES documents (store_id, id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, account_id) REFERENCES accounts (store_id, id),
  FOREIGN KEY (store_id, tax_id) REFERENCES taxes (store_id, id)
);
--> statement-breakpoint
CREATE INDEX document_lines_document ON document_lines (store_id, document_id);
--> statement-breakpoint
-- The last number given to each kind of document in each year: INV/2026/0001, with no gaps.
CREATE TABLE document_numbers (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  kind text NOT NULL,
  year integer NOT NULL,
  last integer NOT NULL,
  PRIMARY KEY (store_id, kind, year)
);
--> statement-breakpoint
-- Money in or out against one document, through a bank or cash account. A payment against a credit is a refund.
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  date date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  account_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  cancel_entry_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  FOREIGN KEY (store_id, document_id) REFERENCES documents (store_id, id),
  FOREIGN KEY (store_id, account_id) REFERENCES accounts (store_id, id),
  FOREIGN KEY (store_id, entry_id) REFERENCES journal_entries (store_id, id),
  FOREIGN KEY (store_id, cancel_entry_id) REFERENCES journal_entries (store_id, id),
  CHECK ((cancel_entry_id IS NULL) = (cancelled_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX payments_document ON payments (store_id, document_id);
--> statement-breakpoint
-- A credit note taken off an invoice of the same customer, or a supplier's credit off a bill. Both sit in the same
-- receivable or payable account, so this moves nothing in the ledger.
CREATE TABLE credit_uses (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  credit_id uuid NOT NULL,
  document_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, credit_id) REFERENCES documents (store_id, id),
  FOREIGN KEY (store_id, document_id) REFERENCES documents (store_id, id),
  CHECK (credit_id <> document_id)
);
--> statement-breakpoint
CREATE INDEX credit_uses_credit ON credit_uses (store_id, credit_id);
--> statement-breakpoint
CREATE INDEX credit_uses_document ON credit_uses (store_id, document_id);
--> statement-breakpoint

-- The services check all of this first. These are the last guard.

-- A posted document keeps what it says. What changes later: how much is settled, and being cancelled.
CREATE FUNCTION keep_posted_documents() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Deleting the whole store takes everything with it.
    IF OLD.status <> 'draft' AND EXISTS (SELECT 1 FROM stores WHERE id = OLD.store_id) THEN
      RAISE EXCEPTION 'A posted document cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'cancelled' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'A cancelled document cannot be changed';
  END IF;
  IF OLD.status = 'posted' AND (
      (NEW.id, NEW.store_id, NEW.kind, NEW.number, NEW.customer_id, NEW.supplier_id, NEW.date, NEW.due_date,
       NEW.reference, NEW.notes, NEW.currency, NEW.subtotal, NEW.tax, NEW.total, NEW.credits_id, NEW.entry_id,
       NEW.created_at, NEW.posted_at)
      IS DISTINCT FROM
      (OLD.id, OLD.store_id, OLD.kind, OLD.number, OLD.customer_id, OLD.supplier_id, OLD.date, OLD.due_date,
       OLD.reference, OLD.notes, OLD.currency, OLD.subtotal, OLD.tax, OLD.total, OLD.credits_id, OLD.entry_id,
       OLD.created_at, OLD.posted_at)
      OR (NEW.status = 'cancelled' AND NEW.settled <> 0)
      OR NEW.status = 'draft') THEN
    RAISE EXCEPTION 'A posted document cannot be changed';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER keep_posted_documents BEFORE UPDATE OR DELETE ON documents
  FOR EACH ROW EXECUTE FUNCTION keep_posted_documents();
--> statement-breakpoint
-- Only a draft's lines change.
CREATE FUNCTION keep_posted_document_lines() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE document uuid;
BEGIN
  FOR document IN SELECT DISTINCT unnest(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.document_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.document_id END
  ]) LOOP
    IF document IS NOT NULL AND EXISTS (SELECT 1 FROM documents WHERE id = document AND status <> 'draft')
      AND EXISTS (SELECT 1 FROM stores WHERE id = coalesce(NEW.store_id, OLD.store_id)) THEN
      RAISE EXCEPTION 'The lines of a posted document cannot be changed';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER keep_posted_document_lines BEFORE INSERT OR UPDATE OR DELETE ON document_lines
  FOR EACH ROW EXECUTE FUNCTION keep_posted_document_lines();
