-- The built-in Manager may upload pictures and files (media.edit), as in a store made from now on. Row security holds
-- even the owner of the table, so it is lifted for this one change and put back at once.
ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE roles SET permissions = array_append(permissions, 'media.edit')
  WHERE built_in AND name = 'Manager' AND NOT ('media.edit' = ANY (permissions));
--> statement-breakpoint
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
