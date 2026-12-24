-- What a tax rate is, for the tax return: `standard` charges tax; `zero` is zero-rated (0%, but counted as taxed);
-- `exempt` and `out_of_scope` charge none; `reverse_charge` is for bills from suppliers abroad, where the store
-- accounts for the tax itself, both as due and as recoverable, and pays the supplier only the net.
ALTER TABLE taxes ADD COLUMN kind text NOT NULL DEFAULT 'standard'
  CHECK (kind IN ('standard', 'zero', 'exempt', 'out_of_scope', 'reverse_charge'));
--> statement-breakpoint
-- The parts used instead when a supply crosses a state border: India's GST 18% is CGST 9% and SGST 9% within the
-- store's state, and IGST 18% to another state.
ALTER TABLE taxes ADD COLUMN inter_state jsonb CHECK (inter_state IS NULL OR jsonb_typeof(inter_state) = 'array');
--> statement-breakpoint
-- A rate that charges no tax has no parts.
ALTER TABLE taxes DROP CONSTRAINT taxes_parts_check;
--> statement-breakpoint
ALTER TABLE taxes ADD CONSTRAINT taxes_parts_check CHECK (
  jsonb_typeof(parts) = 'array' AND jsonb_array_length(parts) <= 4
  AND (jsonb_array_length(parts) >= 1) = (kind IN ('standard', 'reverse_charge'))
);
--> statement-breakpoint
ALTER TABLE suppliers ADD COLUMN region text;
--> statement-breakpoint
-- India: the state the supply is made in, as its two-digit GST code; null when it is outside India.
ALTER TABLE documents ADD COLUMN place text;
--> statement-breakpoint
-- The rate's kind when the line was saved, and the line's HSN or SAC code (India).
ALTER TABLE document_lines ADD COLUMN kind text
  CHECK (kind IS NULL OR kind IN ('standard', 'zero', 'exempt', 'out_of_scope', 'reverse_charge'));
--> statement-breakpoint
ALTER TABLE document_lines ADD COLUMN code text;
--> statement-breakpoint
-- The store's own tax registration, one per store: what a tax invoice shows about the seller, and how the tax app
-- builds the returns. `scheme` is the return it files: the UAE's VAT 201, Saudi Arabia's VAT return, or India's GST
-- returns. `place` is the emirate the store is established in (UAE) or its state's GST code (India). Returns run in
-- steps of one or three months from `starts_on`, the first day of the first tax period.
CREATE TABLE tax_registrations (
  store_id uuid PRIMARY KEY REFERENCES stores (id) ON DELETE CASCADE,
  scheme text NOT NULL CHECK (scheme IN ('ae_vat', 'sa_vat', 'in_gst')),
  tax_number text NOT NULL,
  legal_name text NOT NULL,
  address text NOT NULL,
  place text,
  period text NOT NULL CHECK (period IN ('monthly', 'quarterly')),
  starts_on date NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scheme = 'sa_vat') = (place IS NULL))
);
