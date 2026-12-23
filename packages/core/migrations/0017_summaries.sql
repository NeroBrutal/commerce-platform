CREATE TABLE "summary_changes" (
	"store_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"day" date NOT NULL,
	CONSTRAINT "summary_changes_store_id_summary_day_pk" PRIMARY KEY("store_id","summary","day")
);
--> statement-breakpoint
CREATE TABLE "summary_states" (
	"store_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"zone" text NOT NULL,
	"through" date,
	CONSTRAINT "summary_states_store_id_summary_pk" PRIMARY KEY("store_id","summary")
);
--> statement-breakpoint
ALTER TABLE "summary_changes" ADD CONSTRAINT "summary_changes_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "summary_states" ADD CONSTRAINT "summary_states_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Hold them to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- The worker finds the stores whose summaries need work, seeing only which stores, their time zones and how far each
-- summary is kept; the work itself is done inside each store.
CREATE POLICY summaries ON stores FOR SELECT TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT (id, time_zone) ON stores TO commerce_worker;
--> statement-breakpoint
CREATE POLICY summaries ON summary_states FOR SELECT TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT ON summary_states TO commerce_worker;
--> statement-breakpoint
CREATE POLICY summaries ON summary_changes FOR SELECT TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT (store_id, summary) ON summary_changes TO commerce_worker;
