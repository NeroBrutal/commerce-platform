CREATE TABLE "report_schedules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"report_id" text NOT NULL,
	"view" jsonb NOT NULL,
	"every" text NOT NULL,
	"time" text NOT NULL,
	"weekdays" integer[] DEFAULT '{}' NOT NULL,
	"channels" text[] NOT NULL,
	"recipients" uuid[] NOT NULL,
	"language" text NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"paused_why" text,
	"next_at" timestamp with time zone NOT NULL,
	"made_by" uuid NOT NULL,
	"made_by_name" text NOT NULL,
	"made_by_agent" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_sends" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"try_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered" text[] DEFAULT '{}' NOT NULL,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_sends_scheduleId_dueAt_unique" UNIQUE("schedule_id","due_at")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "whatsapp" text;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_sends" ADD CONSTRAINT "report_sends_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_sends" ADD CONSTRAINT "report_sends_schedule_id_report_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."report_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_schedules_next_at_index" ON "report_schedules" USING btree ("next_at");--> statement-breakpoint
CREATE INDEX "report_sends_state_try_at_index" ON "report_sends" USING btree ("state","try_at");--> statement-breakpoint
CREATE INDEX "report_sends_created_at_index" ON "report_sends" USING btree ("created_at");--> statement-breakpoint
-- Hold them to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- A person sets only their own WhatsApp number: nobody can point a colleague's reports at another phone.
GRANT UPDATE (whatsapp) ON users TO commerce_api;
--> statement-breakpoint
CREATE POLICY own_whatsapp ON users FOR UPDATE TO commerce_api USING (id = app_user_id()) WITH CHECK (id = app_user_id());
--> statement-breakpoint
-- The worker finds what is due and what waits in every store, seeing only when and which; the sending itself is done
-- inside each store. Sends are kept 90 days.
CREATE POLICY due ON report_schedules FOR SELECT TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT (id, store_id, paused, next_at) ON report_schedules TO commerce_worker;
--> statement-breakpoint
CREATE POLICY waiting ON report_sends FOR SELECT TO commerce_worker USING (true);
--> statement-breakpoint
CREATE POLICY forget_old ON report_sends FOR DELETE TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT (id, store_id, state, try_at, created_at), DELETE ON report_sends TO commerce_worker;
--> statement-breakpoint
-- The built-in Manager may send reports on a schedule (reports.schedule), as in a store made from now on. Row security
-- holds even the owner of the table, so it is lifted for this one change and put back at once.
ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE roles SET permissions = array_append(permissions, 'reports.schedule')
  WHERE built_in AND name = 'Manager' AND NOT ('reports.schedule' = ANY (permissions));
--> statement-breakpoint
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
