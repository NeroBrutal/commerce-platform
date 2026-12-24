-- A store's bank accounts. Each is one bank or cash account of the chart (`account_id`), so what the books say it holds
-- is that account's balance. Only the end of the account number is kept, to tell accounts apart.
-- `mapping` is how this bank's CSV files are read, kept from the last import.
CREATE TABLE bank_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  bank text NOT NULL DEFAULT '' CHECK (length(bank) <= 80),
  number_end text NOT NULL DEFAULT '' CHECK (number_end ~ '^[0-9A-Za-z]{0,4}$'),
  mapping jsonb,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id),
  UNIQUE (store_id, account_id),
  FOREIGN KEY (store_id, account_id) REFERENCES accounts (store_id, id)
);
--> statement-breakpoint
-- A file sent to be imported, kept until it is imported (or for a day) so its preview can be read again as the person
-- changes how its columns are read.
CREATE TABLE bank_uploads (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  bank_account_id uuid NOT NULL,
  file_name text NOT NULL DEFAULT '',
  body bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, bank_account_id) REFERENCES bank_accounts (store_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX bank_uploads_created ON bank_uploads (store_id, created_at);
--> statement-breakpoint
-- An imported file. Its lines are the ones new to the account; lines imported before were skipped.
CREATE TABLE bank_statements (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  bank_account_id uuid NOT NULL,
  file_name text NOT NULL DEFAULT '',
  first_date date NOT NULL,
  last_date date NOT NULL,
  lines integer NOT NULL CHECK (lines > 0),
  skipped integer NOT NULL DEFAULT 0 CHECK (skipped >= 0),
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, bank_account_id) REFERENCES bank_accounts (store_id, id),
  CHECK (first_date <= last_date)
);
--> statement-breakpoint
CREATE INDEX bank_statements_account ON bank_statements (store_id, bank_account_id);
--> statement-breakpoint
-- A line of a statement: money in (above zero) or out (below). `position` counts up as time goes on, whichever way the
-- bank's file was sorted. `fingerprint` is the same for the same line in a later file, so it is imported once.
-- A line is matched once ledger lines on the bank account add up to it (bank_matches).
CREATE TABLE bank_lines (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  bank_account_id uuid NOT NULL,
  statement_id uuid NOT NULL,
  position integer NOT NULL,
  date date NOT NULL,
  description text NOT NULL DEFAULT '',
  reference text NOT NULL DEFAULT '',
  amount bigint NOT NULL CHECK (amount <> 0),
  balance bigint,
  fingerprint text NOT NULL,
  matched_at timestamptz,
  UNIQUE (store_id, id),
  UNIQUE (store_id, bank_account_id, fingerprint),
  FOREIGN KEY (store_id, bank_account_id) REFERENCES bank_accounts (store_id, id),
  FOREIGN KEY (store_id, statement_id) REFERENCES bank_statements (store_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX bank_lines_open ON bank_lines (store_id, bank_account_id, date) WHERE matched_at IS NULL;
--> statement-breakpoint
CREATE INDEX bank_lines_statement ON bank_lines (store_id, statement_id);
--> statement-breakpoint
-- What a statement line was matched to: ledger lines on the bank account, each matched once. `made` says whether the
-- ledger line was there already (`ledger`) or the match made it: a payment of an invoice or bill (`payment`, with the
-- payment in `made_id`), money paid in advance (`advance`), or an entry to other accounts (`entry`). Unmatching undoes
-- what the match made.
CREATE TABLE bank_matches (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  line_id uuid NOT NULL,
  ledger_line_id uuid NOT NULL,
  made text NOT NULL CHECK (made IN ('ledger', 'payment', 'advance', 'entry')),
  made_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, ledger_line_id),
  FOREIGN KEY (store_id, line_id) REFERENCES bank_lines (store_id, id),
  FOREIGN KEY (store_id, ledger_line_id) REFERENCES journal_lines (store_id, id),
  CHECK ((made = 'ledger') = (made_id IS NULL))
);
--> statement-breakpoint
CREATE INDEX bank_matches_line ON bank_matches (store_id, line_id);
--> statement-breakpoint
-- Lines whose description has some words get a suggestion: post it to an account. Only a suggestion: a person still
-- confirms each match. For one bank account, or every one (`bank_account_id` null).
CREATE TABLE bank_rules (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  bank_account_id uuid,
  contains text NOT NULL CHECK (length(contains) BETWEEN 2 AND 100),
  direction text NOT NULL CHECK (direction IN ('in', 'out', 'both')),
  account_id uuid NOT NULL,
  memo text NOT NULL DEFAULT '' CHECK (length(memo) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, bank_account_id) REFERENCES bank_accounts (store_id, id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, account_id) REFERENCES accounts (store_id, id)
);
