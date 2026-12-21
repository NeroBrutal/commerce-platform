CREATE TABLE "own_connectors" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"template" text NOT NULL,
	"kind" text NOT NULL,
	"name" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "own_connectors" ADD CONSTRAINT "own_connectors_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "own_connectors_store_id_kind_index" ON "own_connectors" USING btree ("store_id","kind");--> statement-breakpoint
-- Hold it to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
