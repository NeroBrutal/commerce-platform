-- What a tax invoice shows about the customer: their own tax number, when they are registered, and where they are
-- within their country (for India, the state's two-digit GST code, which decides between CGST and SGST, or IGST).
ALTER TABLE customers ADD COLUMN tax_number text;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN region text;
