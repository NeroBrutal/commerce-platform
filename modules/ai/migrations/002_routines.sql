-- Routines: standing instructions the AI carries out on its own, on a schedule or when something happens. Each works
-- with its own agent key, so it passes the same gate as any agent (its role, approvals, recorded calls).
CREATE TABLE routines (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 48),
  instructions text NOT NULL CHECK (char_length(instructions) BETWEEN 1 AND 2000),
  -- hour: at `minute` past every hour; day: at `time`; week: at `time` on `weekdays` (0 is Sunday); event: on `event`.
  trigger text NOT NULL CHECK (trigger IN ('hour', 'day', 'week', 'event')),
  minute integer CHECK (minute BETWEEN 0 AND 59),
  time text CHECK (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekdays integer[],
  event text,
  time_zone text NOT NULL,
  key_id uuid NOT NULL,
  -- Its key, encrypted with ENCRYPTION_KEY and tied to the key's id (packages/core/src/secrets.ts).
  locked_key text NOT NULL,
  paused boolean NOT NULL DEFAULT false,
  made_by text NOT NULL,
  -- When a scheduled routine runs next. Empty for one that runs on an event.
  next_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id),
  UNIQUE (store_id, name),
  FOREIGN KEY (store_id, key_id) REFERENCES agent_keys (store_id, id),
  CHECK (
    (trigger = 'hour' AND minute IS NOT NULL)
    OR (trigger = 'day' AND time IS NOT NULL)
    OR (trigger = 'week' AND time IS NOT NULL AND cardinality(weekdays) > 0)
    OR (trigger = 'event' AND event IS NOT NULL)
  )
);
CREATE INDEX ON routines (next_at) WHERE trigger <> 'event' AND NOT paused;
CREATE INDEX ON routines (store_id, event) WHERE trigger = 'event';

CREATE TABLE routine_runs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  routine_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('schedule', 'event', 'now')),
  -- The person who pressed Run now.
  started_by text,
  -- The events it answers, ids only: [{ "id", "type", "payload" }], at most 20. `event_count` counts them all.
  events jsonb NOT NULL DEFAULT '[]',
  event_count integer NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'running', 'done', 'failed')),
  run_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  ended_at timestamptz,
  -- The tools it used, in order: [{ "tool", "title", "failed" }].
  steps jsonb NOT NULL DEFAULT '[]',
  answer text,
  code text,
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, routine_id) REFERENCES routines (store_id, id) ON DELETE CASCADE
);
-- One waiting run a routine at most: what happens meanwhile joins it.
CREATE UNIQUE INDEX routine_runs_one_waiting ON routine_runs (routine_id) WHERE state = 'waiting';
CREATE INDEX ON routine_runs (store_id, routine_id, id);
CREATE INDEX ON routine_runs (run_at) WHERE state = 'waiting';
CREATE INDEX ON routine_runs (started_at) WHERE state = 'running';
CREATE INDEX ON routine_runs (created_at);

-- The worker finds what is due in every store, seeing only when and which; the work itself is done inside each store.
CREATE POLICY due ON routines FOR SELECT TO commerce_worker USING (true);
GRANT SELECT (id, store_id, trigger, paused, next_at) ON routines TO commerce_worker;
CREATE POLICY due ON routine_runs FOR SELECT TO commerce_worker USING (true);
-- Runs are kept 90 days.
CREATE POLICY forget_old ON routine_runs FOR DELETE TO commerce_worker USING (true);
GRANT SELECT (id, store_id, routine_id, state, run_at, started_at, created_at), DELETE ON routine_runs TO commerce_worker;
