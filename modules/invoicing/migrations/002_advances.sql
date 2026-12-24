-- Money paid before there is an invoice or bill to put it against: a customer paying in advance (sales), or the store
-- paying a supplier in advance (purchases). Its entry takes it off what the customer or supplier owes, so until it is
-- used on invoices or bills it is theirs, like a credit. `used` is how much of it has been used so far.
CREATE TABLE advances (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('sales', 'purchases')),
  customer_id uuid,
  supplier_id uuid,
  date date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  used bigint NOT NULL DEFAULT 0,
  account_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  cancel_entry_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, customer_id) REFERENCES customers (store_id, id),
  FOREIGN KEY (store_id, supplier_id) REFERENCES suppliers (store_id, id),
  FOREIGN KEY (store_id, account_id) REFERENCES accounts (store_id, id),
  FOREIGN KEY (store_id, entry_id) REFERENCES journal_entries (store_id, id),
  FOREIGN KEY (store_id, cancel_entry_id) REFERENCES journal_entries (store_id, id),
  CHECK ((side = 'sales') = (customer_id IS NOT NULL)),
  CHECK ((side = 'purchases') = (supplier_id IS NOT NULL)),
  CHECK (used >= 0 AND used <= amount),
  CHECK ((cancel_entry_id IS NULL) = (cancelled_at IS NULL)),
  -- An advance that has been used is put back from its invoices before it is cancelled.
  CHECK (cancelled_at IS NULL OR used = 0)
);
--> statement-breakpoint
CREATE INDEX advances_customer ON advances (store_id, customer_id);
--> statement-breakpoint
CREATE INDEX advances_supplier ON advances (store_id, supplier_id);
--> statement-breakpoint
-- An advance taken off an invoice or bill.
CREATE TABLE advance_uses (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  advance_id uuid NOT NULL,
  document_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, advance_id) REFERENCES advances (store_id, id),
  FOREIGN KEY (store_id, document_id) REFERENCES documents (store_id, id)
);
--> statement-breakpoint
CREATE INDEX advance_uses_advance ON advance_uses (store_id, advance_id);
--> statement-breakpoint
CREATE INDEX advance_uses_document ON advance_uses (store_id, document_id);
--> statement-breakpoint
-- What an advance was keeps; what changes is how much is used, and being cancelled.
CREATE FUNCTION keep_advances() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM stores WHERE id = OLD.store_id) THEN
      RAISE EXCEPTION 'An advance cannot be deleted. Cancel it instead';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.cancelled_at IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'A cancelled advance cannot be changed';
  END IF;
  IF (NEW.id, NEW.store_id, NEW.side, NEW.customer_id, NEW.supplier_id, NEW.date, NEW.amount, NEW.account_id,
      NEW.entry_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.store_id, OLD.side, OLD.customer_id, OLD.supplier_id, OLD.date, OLD.amount, OLD.account_id,
      OLD.entry_id, OLD.created_at) THEN
    RAISE EXCEPTION 'An advance cannot be changed';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER keep_advances BEFORE UPDATE OR DELETE ON advances
  FOR EACH ROW EXECUTE FUNCTION keep_advances();
