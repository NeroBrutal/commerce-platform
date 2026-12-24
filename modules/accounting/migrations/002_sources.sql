-- Entries other apps post for their documents (an invoice, a payment): kind 'document', with where they came from.
-- `source` names it in each language ("Invoice INV/2026/0001"), `source_path` is its dashboard address.
ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_kind_check;
--> statement-breakpoint
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_kind_check
  CHECK (kind IN ('manual', 'reversal', 'closing', 'document'));
--> statement-breakpoint
ALTER TABLE journal_entries ADD COLUMN source jsonb, ADD COLUMN source_path text;
--> statement-breakpoint
-- As in 001, with the source kept as it was posted too, and with deleting the whole store taking its books with it.
CREATE OR REPLACE FUNCTION keep_posted_entries() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE locked date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' AND EXISTS (SELECT 1 FROM stores WHERE id = OLD.store_id) THEN
      RAISE EXCEPTION 'A posted entry cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    IF OLD.reversed_by IS NOT NULL
      OR (NEW.id, NEW.store_id, NEW.journal_id, NEW.number, NEW.status, NEW.kind, NEW.date, NEW.memo, NEW.currency,
          NEW.reverses, NEW.created_at, NEW.posted_at, NEW.source, NEW.source_path)
        IS DISTINCT FROM
         (OLD.id, OLD.store_id, OLD.journal_id, OLD.number, OLD.status, OLD.kind, OLD.date, OLD.memo, OLD.currency,
          OLD.reverses, OLD.created_at, OLD.posted_at, OLD.source, OLD.source_path)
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
CREATE OR REPLACE FUNCTION keep_posted_lines() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry uuid;
BEGIN
  FOR entry IN SELECT DISTINCT unnest(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.entry_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.entry_id END
  ]) LOOP
    IF entry IS NOT NULL AND EXISTS (SELECT 1 FROM journal_entries WHERE id = entry AND status = 'posted')
      AND EXISTS (SELECT 1 FROM stores WHERE id = coalesce(NEW.store_id, OLD.store_id)) THEN
      RAISE EXCEPTION 'The lines of a posted entry cannot be changed';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
