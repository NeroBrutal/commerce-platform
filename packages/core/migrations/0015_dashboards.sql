CREATE TABLE "dashboards" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"shared" boolean NOT NULL,
	"owner_id" uuid NOT NULL,
	"parts" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dashboards" ADD CONSTRAINT "dashboards_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dashboards_store_id_shared_owner_id_index" ON "dashboards" USING btree ("store_id","shared","owner_id");--> statement-breakpoint
-- Hold it to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- The built-in Manager may make and change the dashboards everyone sees (dashboards.edit), as in a store made from now
-- on. Row security holds even the owner of the table, so it is lifted for this one change and put back at once.
ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE roles SET permissions = array_append(permissions, 'dashboards.edit')
  WHERE built_in AND name = 'Manager' AND NOT ('dashboards.edit' = ANY (permissions));
--> statement-breakpoint
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
