-- The store's books: which chart it started from, the month its financial year starts, and the date up to which
-- nothing can be posted or changed. One row per store, made when the app is switched on.
CREATE TABLE accounting_books (
  store_id uuid PRIMARY KEY REFERENCES stores (id) ON DELETE CASCADE,
  chart text NOT NULL,
  year_starts smallint NOT NULL DEFAULT 1 CHECK (year_starts BETWEEN 1 AND 12),
  locked_through date,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  code text NOT NULL,
  name jsonb NOT NULL,
  type text NOT NULL CHECK (type IN (
    'bank_cash', 'receivable', 'current_asset', 'fixed_asset', 'payable', 'current_liability', 'tax', 'equity',
    'income', 'cost_of_sales', 'expense'
  )),
  -- What the platform uses it for, such as 'retained_earnings', so it is found after staff rename it. Null for most.
  role text,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, code),
  UNIQUE (store_id, role),
  UNIQUE (store_id, id)
);
--> statement-breakpoint
CREATE TABLE journals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  code text NOT NULL,
  name jsonb NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sales', 'purchases', 'bank', 'cash', 'general')),
  role text,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, code),
  UNIQUE (store_id, role),
  UNIQUE (store_id, id)
);
--> statement-breakpoint
CREATE TABLE journal_entries (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  journal_id uuid NOT NULL,
  -- Given when it is posted, such as GEN/2026/0001; null while it is a draft.
  number text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted')),
  kind text NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual', 'reversal', 'closing')),
  date date NOT NULL,
  memo text NOT NULL DEFAULT '',
  currency text NOT NULL,
  reverses uuid,
  reversed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz,
  FOREIGN KEY (store_id, journal_id) REFERENCES journals (store_id, id),
  FOREIGN KEY (store_id, reverses) REFERENCES journal_entries (store_id, id),
  FOREIGN KEY (store_id, reversed_by) REFERENCES journal_entries (store_id, id),
  CHECK ((status = 'posted') = (number IS NOT NULL AND posted_at IS NOT NULL)),
  UNIQUE (store_id, number),
  UNIQUE (store_id, id)
);
--> statement-breakpoint
CREATE INDEX journal_entries_date ON journal_entries (store_id, date);
--> statement-breakpoint
CREATE TABLE journal_lines (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  entry_id uuid NOT NULL,
  account_id uuid NOT NULL,
  position smallint NOT NULL,
  debit bigint NOT NULL DEFAULT 0,
  credit bigint NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  FOREIGN KEY (store_id, entry_id) REFERENCES journal_entries (store_id, id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, account_id) REFERENCES accounts (store_id, id),
  -- One side only, and something on it.
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0))
);
--> statement-breakpoint
CREATE INDEX journal_lines_entry ON journal_lines (store_id, entry_id);
--> statement-breakpoint
CREATE INDEX journal_lines_account ON journal_lines (store_id, account_id);
--> statement-breakpoint
-- The last number given in each journal and year, so numbers have no gaps.
CREATE TABLE entry_numbers (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  journal_id uuid NOT NULL,
  year integer NOT NULL,
  last integer NOT NULL,
  PRIMARY KEY (store_id, journal_id, year)
);
--> statement-breakpoint
-- The financial years closed, each with the entry that moved its income and expenses into retained earnings (none
-- when they came to nothing).
CREATE TABLE year_closings (
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  year_ends date NOT NULL,
  entry_id uuid,
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, year_ends),
  FOREIGN KEY (store_id, entry_id) REFERENCES journal_entries (store_id, id)
);
--> statement-breakpoint

-- The services check all of this first and say what is wrong. These are the last guard, for any code that forgets.

-- A posted entry is never changed or deleted. The one thing written to it later is the entry that reverses it.
CREATE FUNCTION keep_posted_entries() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE locked date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' THEN RAISE EXCEPTION 'A posted entry cannot be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    IF OLD.reversed_by IS NOT NULL
      OR (NEW.id, NEW.store_id, NEW.journal_id, NEW.number, NEW.status, NEW.kind, NEW.date, NEW.memo, NEW.currency,
          NEW.reverses, NEW.created_at, NEW.posted_at)
        IS DISTINCT FROM
         (OLD.id, OLD.store_id, OLD.journal_id, OLD.number, OLD.status, OLD.kind, OLD.date, OLD.memo, OLD.currency,
          OLD.reverses, OLD.created_at, OLD.posted_at)
    THEN
      RAISE EXCEPTION 'A posted entry cannot be changed';
    END IF;
    RETURN NEW;
  END IF;
  -- A year-end close is posted on the year's last day even when the lock date has moved past it.
  IF NEW.status = 'posted' AND NEW.kind <> 'closing' THEN
    SELECT locked_through INTO locked FROM accounting_books WHERE store_id = NEW.store_id;
    IF locked IS NOT NULL AND NEW.date <= locked THEN
      RAISE EXCEPTION 'The books are locked through %', locked;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER keep_posted_entries BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION keep_posted_entries();
--> statement-breakpoint

-- The lines of a posted entry are never added to, changed or deleted.
CREATE FUNCTION keep_posted_lines() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry uuid;
BEGIN
  FOR entry IN SELECT DISTINCT unnest(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.entry_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.entry_id END
  ]) LOOP
    IF entry IS NOT NULL AND EXISTS (SELECT 1 FROM journal_entries WHERE id = entry AND status = 'posted') THEN
      RAISE EXCEPTION 'The lines of a posted entry cannot be changed';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER keep_posted_lines BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION keep_posted_lines();
--> statement-breakpoint

-- A posted entry has at least two lines, and its debits and credits are equal. Checked when the transaction ends, after
-- its lines are written.
CREATE FUNCTION balanced_entries() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lines integer; debits bigint; credits bigint;
BEGIN
  IF NEW.status <> 'posted' THEN RETURN NULL; END IF;
  SELECT count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO lines, debits, credits
    FROM journal_lines WHERE entry_id = NEW.id;
  IF lines < 2 OR debits <> credits THEN
    RAISE EXCEPTION 'Entry % does not balance: debits %, credits %', NEW.number, debits, credits;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER balanced_entries AFTER INSERT OR UPDATE ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION balanced_entries();
