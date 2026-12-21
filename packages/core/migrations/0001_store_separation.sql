-- Store separation. The API connects as commerce_api and can reach a row only through one of these policies, so a
-- query that forgets its store returns nothing instead of another store's data.
--
-- Each transaction says who it is for, in one of three ways (packages/core/src/db/database.ts):
--   app.store_id     work inside one store
--   app.user_id      a signed-in person looking up which stores are theirs
--   app.website_key  a website proving which store it belongs to

CREATE FUNCTION app_store_id() RETURNS uuid LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.store_id', true), '')::uuid;
--> statement-breakpoint
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.user_id', true), '')::uuid;
--> statement-breakpoint
CREATE FUNCTION app_website_key() RETURNS text LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.website_key', true), '');
--> statement-breakpoint

-- Holds every table with a store_id to the current store, to read and to write. It runs after each round of
-- migrations (packages/core/src/db/prepare.ts), modules' included, so a new table cannot be left open by accident.
CREATE FUNCTION protect_store_tables() RETURNS void LANGUAGE plpgsql AS $$
DECLARE name text;
BEGIN
  FOR name IN
    SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.column_name = 'store_id'
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = c.table_name AND p.policyname = 'own_store')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY own_store ON %I TO commerce_api USING (store_id = app_store_id()) WITH CHECK (store_id = app_store_id())',
      name
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO commerce_api', name);
  END LOOP;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION protect_store_tables FROM PUBLIC;
--> statement-breakpoint
SELECT protect_store_tables();
--> statement-breakpoint

ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE stores FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY own_store ON stores TO commerce_api USING (id = app_store_id()) WITH CHECK (id = app_store_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON stores TO commerce_api;
--> statement-breakpoint

-- A signed-in person sees their own memberships, and the stores and roles these lead to.
CREATE POLICY own_membership ON memberships FOR SELECT TO commerce_api USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY through_membership ON stores FOR SELECT TO commerce_api
  USING (id IN (SELECT store_id FROM memberships WHERE user_id = app_user_id()));
--> statement-breakpoint
CREATE POLICY through_membership ON roles FOR SELECT TO commerce_api
  USING (id IN (SELECT role_id FROM memberships WHERE user_id = app_user_id()));
--> statement-breakpoint

-- A website is found by its key alone.
CREATE POLICY by_key ON websites FOR SELECT TO commerce_api USING (key_hash = app_website_key());
--> statement-breakpoint

-- People: yourself, and the people who work in the current store. Writing goes through the two functions below.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY self_or_colleague ON users FOR SELECT TO commerce_api
  USING (id = app_user_id() OR id IN (SELECT user_id FROM memberships WHERE store_id = app_store_id()));
--> statement-breakpoint
GRANT SELECT ON users TO commerce_api;
--> statement-breakpoint

GRANT SELECT, UPDATE ON platform_settings TO commerce_api;
--> statement-breakpoint

-- The audit log is only ever added to. Rows without a store are changes to the platform itself: the API may add
-- them and never read them back.
REVOKE UPDATE, DELETE ON audit_log FROM commerce_api;
--> statement-breakpoint
CREATE POLICY platform_entry ON audit_log FOR INSERT TO commerce_api WITH CHECK (store_id IS NULL);
--> statement-breakpoint

-- The worker hands every store's events to the queue, and can reach nothing else through this role.
CREATE POLICY every_store ON events TO commerce_worker USING (true);
--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON events TO commerce_worker;
--> statement-breakpoint

-- Finds the person behind a verified sign-in, and records them on their first one. An account prepared by email
-- (find_or_create_user) is joined to the sign-in only when the sign-in service has verified that email.
CREATE FUNCTION sign_in(p_subject text, p_email text, p_email_verified boolean, p_name text)
RETURNS TABLE (user_id uuid, user_name text, user_email text, platform_admin boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE subject = p_subject) THEN
    IF p_email_verified IS NOT TRUE THEN
      RETURN;
    END IF;
    INSERT INTO users (subject, email, name) VALUES (p_subject, lower(p_email), p_name)
    ON CONFLICT (email) DO UPDATE SET subject = excluded.subject, name = excluded.name WHERE users.subject IS NULL;
  END IF;
  RETURN QUERY SELECT u.id, u.name, u.email, u.is_platform_admin FROM users u WHERE u.subject = p_subject;
END $$;
--> statement-breakpoint
CREATE FUNCTION find_or_create_user(p_email text, p_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE found uuid;
BEGIN
  INSERT INTO users (email, name) VALUES (lower(p_email), p_name) ON CONFLICT (email) DO NOTHING;
  SELECT id INTO found FROM users WHERE email = lower(p_email);
  RETURN found;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION sign_in, find_or_create_user FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sign_in, find_or_create_user TO commerce_api;

--> statement-breakpoint

-- Which of each module's own migrations have run (packages/core/src/db/prepare.ts).
CREATE TABLE module_migrations (
  module text NOT NULL,
  name text NOT NULL,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (module, name)
);
