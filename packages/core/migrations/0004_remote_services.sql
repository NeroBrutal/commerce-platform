ALTER TABLE "own_connectors" ALTER COLUMN "template" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "own_connectors" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "own_connectors" ADD COLUMN "manifest" jsonb;--> statement-breakpoint
ALTER TABLE "own_connectors" ADD COLUMN "signing_key" text;--> statement-breakpoint
ALTER TABLE "own_connectors" ADD CONSTRAINT "own_connectors_template_or_address" CHECK (("own_connectors"."template" is null) = ("own_connectors"."url" is not null) and ("own_connectors"."url" is null) = ("own_connectors"."manifest" is null) and ("own_connectors"."url" is null) = ("own_connectors"."signing_key" is null));