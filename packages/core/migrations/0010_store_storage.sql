ALTER TABLE "own_connectors" ADD CONSTRAINT "own_connectors_storeId_id_unique" UNIQUE("store_id","id");--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "storage_id" uuid;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_store_id_storage_id_own_connectors_store_id_id_fk" FOREIGN KEY ("store_id","storage_id") REFERENCES "public"."own_connectors"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_store_id_storage_id_index" ON "media" USING btree ("store_id","storage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "store_connectors_one_storage" ON "store_connectors" USING btree ("store_id") WHERE "store_connectors"."kind" = 'storage' and "store_connectors"."enabled";
