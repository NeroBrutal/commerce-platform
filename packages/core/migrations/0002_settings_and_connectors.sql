CREATE TABLE "settings" (
	"store_id" uuid NOT NULL,
	"owner" text NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secrets" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_store_id_owner_pk" PRIMARY KEY("store_id","owner")
);
--> statement-breakpoint
CREATE TABLE "store_connectors" (
	"store_id" uuid NOT NULL,
	"connector" text NOT NULL,
	"kind" text NOT NULL,
	"enabled" boolean NOT NULL,
	"position" integer NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_connectors_store_id_connector_pk" PRIMARY KEY("store_id","connector")
);
--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_connectors" ADD CONSTRAINT "store_connectors_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_connectors_store_id_kind_index" ON "store_connectors" USING btree ("store_id","kind");--> statement-breakpoint
-- Hold both to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
