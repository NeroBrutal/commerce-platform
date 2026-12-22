CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"uploaded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_key_unique" UNIQUE("key"),
	CONSTRAINT "media_storeId_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "media_kind" CHECK ("media"."kind" in ('picture'))
);
--> statement-breakpoint
CREATE TABLE "media_uses" (
	"store_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"owner" text NOT NULL,
	"subject" text NOT NULL,
	"place" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_uses_media_id_owner_subject_place_pk" PRIMARY KEY("media_id","owner","subject","place")
);
--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_uses" ADD CONSTRAINT "media_uses_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_uses" ADD CONSTRAINT "media_uses_store_id_media_id_media_store_id_id_fk" FOREIGN KEY ("store_id","media_id") REFERENCES "public"."media"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_store_id_id_index" ON "media" USING btree ("store_id","id");--> statement-breakpoint
CREATE INDEX "media_uses_store_id_owner_subject_index" ON "media_uses" USING btree ("store_id","owner","subject");--> statement-breakpoint
-- Hold them to one store, like every other store table (0001_store_separation.sql).
SELECT protect_store_tables();
--> statement-breakpoint
-- The built-in Manager and Viewer may see the store's pictures and files (media.view), as in a store made from now on.
-- Row security holds even the owner of the table, so it is lifted for this one change and put back at once.
ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE roles SET permissions = array_append(permissions, 'media.view')
  WHERE built_in AND name IN ('Manager', 'Viewer') AND NOT ('media.view' = ANY (permissions));
--> statement-breakpoint
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
