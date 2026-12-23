-- Each store keeps its own time zone, so reports count a sale on the store's own date. Stores made before this get
-- their country's zone; a country with several zones, or one not listed, starts on UTC and is changed in Settings.
ALTER TABLE "stores" ADD COLUMN "time_zone" text;
--> statement-breakpoint
-- Row security holds even the owner of the table, so it is lifted for this one change and put back at once.
ALTER TABLE "stores" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE "stores" SET "time_zone" = CASE "country"
  WHEN 'AE' THEN 'Asia/Dubai'
  WHEN 'SA' THEN 'Asia/Riyadh'
  WHEN 'KW' THEN 'Asia/Kuwait'
  WHEN 'QA' THEN 'Asia/Qatar'
  WHEN 'BH' THEN 'Asia/Bahrain'
  WHEN 'OM' THEN 'Asia/Muscat'
  WHEN 'JO' THEN 'Asia/Amman'
  WHEN 'LB' THEN 'Asia/Beirut'
  WHEN 'EG' THEN 'Africa/Cairo'
  WHEN 'IN' THEN 'Asia/Kolkata'
  WHEN 'PK' THEN 'Asia/Karachi'
  WHEN 'GB' THEN 'Europe/London'
  ELSE 'UTC'
END;
--> statement-breakpoint
ALTER TABLE "stores" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stores" ALTER COLUMN "time_zone" SET NOT NULL;
