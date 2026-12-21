CREATE TABLE ai_connections (
  store_id uuid PRIMARY KEY REFERENCES stores (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('anthropic', 'openai')),
  model text NOT NULL,
  -- Encrypted with ENCRYPTION_KEY and tied to this store (packages/core/src/secrets.ts).
  locked_key text NOT NULL,
  key_ending text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
