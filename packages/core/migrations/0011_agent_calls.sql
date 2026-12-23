CREATE TABLE "agent_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"action" text NOT NULL,
	"risk" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" text NOT NULL,
	"status" integer,
	"code" text,
	"request_id" text,
	"agent_request_id" uuid,
	"ms" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_call_result" CHECK ("agent_calls"."result" in ('done', 'refused', 'failed', 'waiting'))
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "request_id" text;--> statement-breakpoint
ALTER TABLE "agent_calls" ADD CONSTRAINT "agent_calls_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_calls" ADD CONSTRAINT "agent_calls_store_id_key_id_agent_keys_store_id_id_fk" FOREIGN KEY ("store_id","key_id") REFERENCES "public"."agent_keys"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_calls_store_id_id_index" ON "agent_calls" USING btree ("store_id","id");--> statement-breakpoint
CREATE INDEX "agent_calls_store_id_key_id_id_index" ON "agent_calls" USING btree ("store_id","key_id","id");--> statement-breakpoint
CREATE INDEX "agent_calls_at_index" ON "agent_calls" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_store_id_request_id_index" ON "audit_log" USING btree ("store_id","request_id");--> statement-breakpoint
-- Hold it to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- The API only adds calls and reads them: it can never change or remove one.
REVOKE UPDATE, DELETE ON agent_calls FROM commerce_api;
--> statement-breakpoint
-- The worker forgets calls older than 90 days, in every store. It can see only when each was made, and delete.
CREATE POLICY forget_old ON agent_calls FOR SELECT TO commerce_worker USING (true);
--> statement-breakpoint
CREATE POLICY forget_old_delete ON agent_calls FOR DELETE TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT (at), DELETE ON agent_calls TO commerce_worker;
