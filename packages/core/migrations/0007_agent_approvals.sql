CREATE TABLE "agent_key_calls" (
	"store_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"calls" integer NOT NULL,
	CONSTRAINT "agent_key_calls_key_id_hour_pk" PRIMARY KEY("key_id","hour")
);
--> statement-breakpoint
CREATE TABLE "agent_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"action" text NOT NULL,
	"summary" text NOT NULL,
	"risk" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"query" jsonb,
	"body" jsonb,
	"status" text DEFAULT 'waiting' NOT NULL,
	"token_hash" text,
	"decided_by" text,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"answer_status" integer,
	"answer" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_requests_tokenHash_unique" UNIQUE("token_hash"),
	CONSTRAINT "agent_requests_status" CHECK ("agent_requests"."status" in ('waiting', 'running', 'done', 'failed', 'declined')),
	CONSTRAINT "agent_requests_risk" CHECK ("agent_requests"."risk" in ('money', 'final'))
);
--> statement-breakpoint
ALTER TABLE "agent_keys" ADD COLUMN "without_approval" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_keys" ADD COLUMN "calls_per_hour" integer DEFAULT 600 NOT NULL;--> statement-breakpoint
-- Requests and call counts point at a key together with its store, so they can never cross stores.
ALTER TABLE "agent_keys" ADD CONSTRAINT "agent_keys_storeId_id_unique" UNIQUE("store_id","id");--> statement-breakpoint
ALTER TABLE "agent_key_calls" ADD CONSTRAINT "agent_key_calls_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_key_calls" ADD CONSTRAINT "agent_key_calls_store_id_key_id_agent_keys_store_id_id_fk" FOREIGN KEY ("store_id","key_id") REFERENCES "public"."agent_keys"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_requests" ADD CONSTRAINT "agent_requests_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_requests" ADD CONSTRAINT "agent_requests_store_id_key_id_agent_keys_store_id_id_fk" FOREIGN KEY ("store_id","key_id") REFERENCES "public"."agent_keys"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_requests_store_id_status_index" ON "agent_requests" USING btree ("store_id","status");--> statement-breakpoint
CREATE INDEX "agent_requests_key_id_index" ON "agent_requests" USING btree ("key_id");--> statement-breakpoint
ALTER TABLE "agent_keys" ADD CONSTRAINT "agent_keys_calls_per_hour" CHECK ("agent_keys"."calls_per_hour" between 1 and 100000);--> statement-breakpoint
-- Hold them to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- The built-in Manager may now approve what agents ask (agents.approve), as in a store made from now on. Row security
-- holds even the owner of the table, so it is lifted for this one change and put back at once.
ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE roles SET permissions = array_append(permissions, 'agents.approve')
  WHERE built_in AND name = 'Manager' AND NOT ('agents.approve' = ANY (permissions));
--> statement-breakpoint
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
