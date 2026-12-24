-- Other apps point at single ledger lines (a bank statement line matched to the bank side of a payment), within the
-- same store.
ALTER TABLE journal_lines ADD CONSTRAINT journal_lines_store_id_id_key UNIQUE (store_id, id);
