CREATE TABLE "agent_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"app_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"redirect_uri" text,
	"code_challenge" text,
	"resource" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_tokens_tokenHash_unique" UNIQUE("token_hash"),
	CONSTRAINT "agent_tokens_kind" CHECK ("agent_tokens"."kind" in ('code', 'access', 'refresh'))
);
--> statement-breakpoint
CREATE TABLE "oauth_clients" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"redirect_uris" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agent_keys" ALTER COLUMN "key_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_keys" ADD COLUMN "app_id" text;--> statement-breakpoint
ALTER TABLE "agent_keys" ADD COLUMN "app_name" text;--> statement-breakpoint
ALTER TABLE "agent_tokens" ADD CONSTRAINT "agent_tokens_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tokens" ADD CONSTRAINT "agent_tokens_store_id_key_id_agent_keys_store_id_id_fk" FOREIGN KEY ("store_id","key_id") REFERENCES "public"."agent_keys"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_tokens_store_id_key_id_index" ON "agent_tokens" USING btree ("store_id","key_id");--> statement-breakpoint
CREATE INDEX "agent_tokens_expires_at_index" ON "agent_tokens" USING btree ("expires_at");--> statement-breakpoint
-- Hold the tokens to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- Apps that registered to sign in belong to no store. The API adds them, reads them, notes when one is used, and
-- forgets those never used.
GRANT SELECT, INSERT, DELETE ON oauth_clients TO commerce_api;
--> statement-breakpoint
GRANT UPDATE (last_used_at) ON oauth_clients TO commerce_api;
