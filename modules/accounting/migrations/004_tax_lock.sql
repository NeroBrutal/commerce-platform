-- Once a tax return is filed, nothing dated in its period may change the tax accounts any more: the tax app moves this
-- day forward when a return is filed, and back when the filing is undone. It is apart from `locked_through`, which
-- locks every account.
ALTER TABLE accounting_books ADD COLUMN tax_locked_through date;
