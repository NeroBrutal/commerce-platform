import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { DashboardPart, DashboardView } from '../figures/dashboards.js';
import type { ScheduleView, Skipped } from '../figures/report-schedules.js';
import type { SettingValue } from '../settings/fields.js';

/** A text per language, such as { en: 'Candle', ar: 'شمعة' }. */
export type Translated = Record<string, string>;
export type StoreBrand = { logoUrl: string | null; color: string; tagline: Translated };

// The column kinds below are shared with modules, so every table in the platform is built the same way.

/** Time-ordered ids: sorting by id is sorting by creation, which is what list cursors rely on. */
export const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);
export const at = () => timestamp({ withTimezone: true });
export const createdAt = () => at().notNull().defaultNow();
export const storeId = () =>
  uuid()
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' });
/** An amount in the currency's smallest unit: 1050 is AED 10.50, and KWD 1.050. */
export const money = () => bigint({ mode: 'number' });

export const platformSettings = pgTable(
  'platform_settings',
  {
    id: integer().primaryKey().default(1),
    brandName: text().notNull(),
    brandColor: text().notNull(),
    logoUrl: text(),
    supportEmail: text(),
    updatedAt: createdAt(),
  },
  (t) => [check('platform_settings_single_row', sql`${t.id} = 1`)],
);

export const users = pgTable('users', {
  id: id(),
  /** The person's id at the sign-in service. Null until they first sign in. */
  subject: text().unique(),
  email: text().notNull().unique(),
  name: text().notNull(),
  /** Their WhatsApp number with its country code (+971…), for reports sent to them. Only they set it. */
  whatsapp: text(),
  isPlatformAdmin: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const stores = pgTable('stores', {
  id: id(),
  slug: text().notNull().unique(),
  name: text().notNull(),
  country: text().notNull(),
  currency: text().notNull(),
  /** Where the store's day starts and ends, such as "Asia/Dubai": reports count each sale on the store's own date. */
  timeZone: text().notNull(),
  languages: text().array().notNull(),
  brand: jsonb().$type<StoreBrand>().notNull(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});

export const roles = pgTable(
  'roles',
  {
    id: id(),
    storeId: storeId(),
    name: text().notNull(),
    permissions: text().array().notNull(),
    /** Built-in roles cannot be changed or deleted. */
    builtIn: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.storeId, t.name), unique().on(t.storeId, t.id)],
);

export const memberships = pgTable(
  'memberships',
  {
    storeId: storeId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.storeId, t.userId] }),
    // Both columns together, so a role of one store can never be given in another.
    foreignKey({ columns: [t.storeId, t.roleId], foreignColumns: [roles.storeId, roles.id] }),
    index().on(t.userId),
  ],
);

/** Which modules a store has switched on. No row means off. */
export const storeModules = pgTable(
  'store_modules',
  {
    storeId: storeId(),
    module: text().notNull(),
    enabled: boolean().notNull(),
    changedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.module] })],
);

export const websites = pgTable(
  'websites',
  {
    id: id(),
    storeId: storeId(),
    name: text().notNull(),
    url: text().notNull(),
    /** SHA-256 of the website's key. The key itself is never stored. */
    keyHash: text().notNull().unique(),
    revokedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.storeId)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    /** Null for changes to the platform itself. */
    storeId: uuid().references(() => stores.id, { onDelete: 'cascade' }),
    actorId: uuid(),
    /** Kept as it was, so the log still reads well after a person leaves. */
    actorName: text().notNull(),
    /** The change was made by an agent, with one of the store's keys: `actorId` is the key's id. */
    byAgent: boolean().notNull().default(false),
    action: text().notNull(),
    subject: text().notNull(),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** The API request that made the change (`x-request-id`), so an agent's call leads to what it changed. */
    requestId: text(),
    at: createdAt(),
  },
  (t) => [index().on(t.storeId, t.id), index().on(t.storeId, t.requestId)],
);

export const events = pgTable(
  'events',
  {
    id: id(),
    storeId: storeId(),
    type: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    /** The agent key whose request announced it, if an agent's: a routine is never started by what it did itself. */
    agentKeyId: uuid(),
    occurredAt: createdAt(),
    sentAt: at(),
  },
  (t) => [
    index('events_waiting')
      .on(t.id)
      .where(sql`${t.sentAt} is null`),
  ],
);

/**
 * A store's settings for one module (`owner` is its id) or one outside service (`connector:<id>`), as the module or
 * service declares them. Secrets are kept apart, each one encrypted (packages/core/src/settings).
 */
export const settings = pgTable(
  'settings',
  {
    storeId: storeId(),
    owner: text().notNull(),
    values: jsonb().$type<Record<string, SettingValue>>().notNull().default({}),
    /** Each secret's key, and its locked value. */
    secrets: jsonb().$type<Record<string, string>>().notNull().default({}),
    updatedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.owner] })],
);

/** The outside services a store has switched on, such as a payment gateway, and the order it prefers them in. */
export const storeConnectors = pgTable(
  'store_connectors',
  {
    storeId: storeId(),
    connector: text().notNull(),
    kind: text().notNull(),
    enabled: boolean().notNull(),
    /** Lower comes first. */
    position: integer().notNull(),
    changedAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.storeId, t.connector] }),
    index().on(t.storeId, t.kind),
    // A store keeps its files in one place: at most one storage is switched on.
    uniqueIndex('store_connectors_one_storage')
      .on(t.storeId)
      .where(sql`${t.kind} = 'storage' and ${t.enabled}`),
  ],
);

/** Services a store made for itself from a module's template, such as its own delivery prices. */
export const ownConnectors = pgTable(
  'own_connectors',
  {
    id: id(),
    storeId: storeId(),
    /** The template's id, for one made from a template. */
    template: text(),
    kind: text().notNull(),
    name: jsonb().$type<Record<'en' | 'ar', string>>().notNull(),
    /** A developer's service on its own server: its address, what it said it is, and the key calls are signed with. */
    url: text(),
    manifest: jsonb().$type<Record<string, unknown>>(),
    /** Locked with SecretBox. */
    signingKey: text(),
    /** A service with an API, connected without code: its steps (connectors/api-recipe.ts). */
    recipe: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.storeId, t.kind),
    // For a store's files kept in its own bucket (`media.storage_id`).
    unique().on(t.storeId, t.id),
    // Exactly one way: a template, a developer's own server, or an API's steps.
    check(
      'own_connectors_one_way',
      sql`num_nonnulls(${t.template}, ${t.url}, ${t.recipe}) = 1 and (${t.url} is null) = (${t.manifest} is null) and (${t.url} is null) = (${t.signingKey} is null)`,
    ),
  ],
);

/** Keys that let an agent act in one store, with one of the store's roles. */
export const agentKeys = pgTable(
  'agent_keys',
  {
    id: id(),
    storeId: storeId(),
    /** Shown in Activity next to everything the agent does. */
    name: text().notNull(),
    roleId: uuid().notNull(),
    /**
     * SHA-256 of the key. The key itself is shown once and never stored. Empty for a key an app was given by signing in
     * (OAuth): it works only through that app's tokens (`agent_tokens`).
     */
    keyHash: text().unique(),
    /** For a key given by signing in: the app's client id, and its name as it was then. */
    appId: text(),
    appName: text(),
    /** The person who made it, as they were named then. */
    madeBy: text().notNull(),
    expiresAt: at().notNull(),
    cancelledAt: at(),
    lastUsedAt: at(),
    /** The risks it may take without a person's approval: none, `money`, `final` or both. Off unless chosen. */
    withoutApproval: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Calls a key may make in one hour, counted in `agent_key_calls`. */
    callsPerHour: integer().notNull().default(600),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.storeId),
    unique().on(t.storeId, t.id),
    // Both columns together, so a role of one store can never be given in another.
    foreignKey({ columns: [t.storeId, t.roleId], foreignColumns: [roles.storeId, roles.id] }),
    check('agent_keys_calls_per_hour', sql`${t.callsPerHour} between 1 and 100000`),
  ],
);

/**
 * The tokens an app gets by signing in (OAuth) for one of the store's agent keys: a one-time code, an access token that
 * works for an hour, and a refresh token that works once, for the next pair. Only their SHA-256 is kept. Each token
 * carries its store, so it is found inside that store only.
 */
export const agentTokens = pgTable(
  'agent_tokens',
  {
    id: id(),
    storeId: storeId(),
    keyId: uuid().notNull(),
    kind: text().notNull(),
    tokenHash: text().notNull().unique(),
    /** The app's client id, as the code was given to it. */
    appId: text().notNull(),
    expiresAt: at().notNull(),
    /** A code or refresh token is used once: a second use stops the key. */
    usedAt: at(),
    /** For a code: where the app asked to be sent back, its PKCE challenge, and the address it is for. */
    redirectUri: text(),
    codeChallenge: text(),
    resource: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.storeId, t.keyId),
    index().on(t.expiresAt),
    foreignKey({ columns: [t.storeId, t.keyId], foreignColumns: [agentKeys.storeId, agentKeys.id] }).onDelete(
      'cascade',
    ),
    check('agent_tokens_kind', sql`${t.kind} in ('code', 'access', 'refresh')`),
  ],
);

/**
 * Apps that registered themselves to sign in (OAuth dynamic client registration). They belong to no store: an app
 * gets into a store only when a person there allows it. One never used is forgotten after a day.
 */
export const oauthClients = pgTable('oauth_clients', {
  id: id(),
  name: text().notNull(),
  redirectUris: text().array().notNull(),
  createdAt: createdAt(),
  lastUsedAt: at(),
});

/** How many calls each key made in each hour. Only the last hours are kept. */
export const agentKeyCalls = pgTable(
  'agent_key_calls',
  {
    storeId: storeId(),
    keyId: uuid().notNull(),
    hour: at().notNull(),
    calls: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.keyId, t.hour] }),
    foreignKey({ columns: [t.storeId, t.keyId], foreignColumns: [agentKeys.storeId, agentKeys.id] }).onDelete(
      'cascade',
    ),
  ],
);

/**
 * Every call an agent makes with one of the store's keys, and how it ended: who, what, when and the result. Only the
 * action and the ids in its address are kept, never what was sent or answered. Kept 90 days (the worker forgets older
 * ones); what a call changed stays in the audit log for good.
 */
export const agentCalls = pgTable(
  'agent_calls',
  {
    id: id(),
    storeId: storeId(),
    keyId: uuid().notNull(),
    /** The action's name, such as `get_orders`. */
    action: text().notNull(),
    risk: text().notNull(),
    /** The ids in the action's address, such as `{ id: <order id> }`. */
    params: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** done, refused (its role, people only, an app off, approval needed, its hourly limit), failed, or waiting. */
    result: text().notNull(),
    /** The HTTP status it was answered with; none for a request saved to wait for a person. */
    status: integer(),
    /** The error's code when it did not succeed. */
    code: text(),
    /** The API request's id (`x-request-id`), the same one its changes carry in the audit log. */
    requestId: text(),
    /** The request for a person's approval it saved, or that it ran once approved. */
    agentRequestId: uuid(),
    ms: integer().notNull(),
    at: createdAt(),
  },
  (t) => [
    index().on(t.storeId, t.id),
    index().on(t.storeId, t.keyId, t.id),
    index().on(t.at),
    foreignKey({ columns: [t.storeId, t.keyId], foreignColumns: [agentKeys.storeId, agentKeys.id] }).onDelete(
      'cascade',
    ),
    check('agent_call_result', sql`${t.result} in ('done', 'refused', 'failed', 'waiting')`),
  ],
);

/**
 * What an agent asked to do that waits for a person: an action that moves money or cannot be undone. It keeps exactly
 * what was asked, so an approval runs that and nothing else, once.
 */
export const agentRequests = pgTable(
  'agent_requests',
  {
    id: id(),
    storeId: storeId(),
    keyId: uuid().notNull(),
    /** The action's name and summary as they were when asked. */
    action: text().notNull(),
    summary: text().notNull(),
    risk: text().notNull(),
    method: text().notNull(),
    /** The address, without the version, with every blank filled in: `stores/<id>/orders/<id>/move`. */
    path: text().notNull(),
    params: jsonb().$type<Record<string, string>>().notNull().default({}),
    query: jsonb().$type<Record<string, unknown>>(),
    body: jsonb().$type<unknown>(),
    /** waiting → running → done or failed; or waiting → declined. A waiting one past its end, or whose key stopped, has ended. */
    status: text().notNull().default('waiting'),
    /** SHA-256 of the one-time token its approved run is sent with. Cleared when used. */
    tokenHash: text().unique(),
    decidedBy: text(),
    decidedById: uuid(),
    decidedAt: at(),
    /** The action's answer: its HTTP status and body, cut to a size an agent can read. */
    answerStatus: integer(),
    answer: text(),
    expiresAt: at().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.storeId, t.status),
    index().on(t.keyId),
    foreignKey({ columns: [t.storeId, t.keyId], foreignColumns: [agentKeys.storeId, agentKeys.id] }).onDelete(
      'cascade',
    ),
    check('agent_requests_status', sql`${t.status} in ('waiting', 'running', 'done', 'failed', 'declined')`),
    check('agent_requests_risk', sql`${t.risk} in ('money', 'final')`),
  ],
);

/** Every picture and file a store keeps, in its media library. The file itself is in the bucket, under `key`. */
export const media = pgTable(
  'media',
  {
    id: id(),
    storeId: storeId(),
    /** `picture` for now; documents later. */
    kind: text().notNull(),
    /** A picture's folder (`stores/<store id>/pictures/<random id>`), with a file per width; a file's own key. */
    key: text().notNull().unique(),
    /** What people call it, such as the file's name on their computer. */
    name: text().notNull(),
    contentType: text().notNull(),
    /** All its files together. */
    bytes: bigint({ mode: 'number' }).notNull(),
    width: integer(),
    height: integer(),
    /** The person or agent who uploaded it, as they were named then. */
    uploadedBy: text().notNull(),
    /**
     * Where the file is: the store's own storage service (a row of `own_connectors`), or null for the platform's bucket.
     * Changed only once the file is copied to its new place.
     */
    storageId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.storeId, t.id),
    index().on(t.storeId, t.id),
    index().on(t.storeId, t.storageId),
    check('media_kind', sql`${t.kind} in ('picture')`),
    // A store's file in a store's own storage. A storage that still holds files cannot be removed.
    foreignKey({ columns: [t.storeId, t.storageId], foreignColumns: [ownConnectors.storeId, ownConnectors.id] }),
  ],
);

/**
 * Where each of a store's files is used, such as a product's picture or the store's logo. A file is deleted only while
 * nothing uses it, so a page never loses its picture.
 */
export const mediaUses = pgTable(
  'media_uses',
  {
    storeId: storeId(),
    mediaId: uuid().notNull(),
    /** The app that uses it (its id), or `core` for the platform's own. */
    owner: text().notNull(),
    /** What uses it, in the owner's words: `product:<id>`, `store`. */
    subject: text().notNull(),
    /** Where on it: `main`, `logo`. */
    place: text().notNull(),
    /** The subject's name when it was used, for people: "Stoneware mug". */
    label: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.mediaId, t.owner, t.subject, t.place] }),
    index().on(t.storeId, t.owner, t.subject),
    // A store's use of a store's own file. Deleting a file that is used is refused here too.
    foreignKey({ columns: [t.storeId, t.mediaId], foreignColumns: [media.storeId, media.id] }),
  ],
);

/**
 * Dashboards a store's people arrange themselves from the modules' figures. Shared ones are the whole store's; the
 * others only their owner sees.
 */
export const dashboards = pgTable(
  'dashboards',
  {
    id: id(),
    storeId: storeId(),
    name: text().notNull(),
    shared: boolean().notNull(),
    /** Who made it, a person or an agent key; for one that is not shared, the only one who sees it. */
    ownerId: uuid().notNull(),
    /** What is on it, in order: see `dashboardPart` in figures/dashboards.ts. */
    parts: jsonb().$type<DashboardPart[]>().notNull(),
    /** The period, comparison and filters it opens with. */
    view: jsonb().$type<DashboardView>().notNull(),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [index().on(t.storeId, t.shared, t.ownerId)],
);

/** A report sent to people in the team on a schedule: see docs/report-schedules.md. */
export const reportSchedules = pgTable(
  'report_schedules',
  {
    id: id(),
    storeId: storeId(),
    name: text().notNull(),
    /** The report, by its full id, such as `sales.sales`. */
    reportId: text().notNull(),
    /** How it is shown: its group, the numbers in it and its filters. */
    view: jsonb().$type<ScheduleView>().notNull(),
    every: text().$type<'day' | 'week' | 'month'>().notNull(),
    /** The time it goes, on the store's clock, as "08:00". */
    time: text().notNull(),
    /** For a weekly one, the days it goes: 0 is Sunday. */
    weekdays: integer()
      .array()
      .notNull()
      .default(sql`'{}'`),
    channels: text().array().$type<('email' | 'whatsapp')[]>().notNull(),
    /** The people in the team it goes to, by user id. */
    recipients: uuid().array().notNull(),
    language: text().$type<'en' | 'ar'>().notNull(),
    paused: boolean().notNull().default(false),
    /** Why the platform paused it, when it did: the person who made it can no longer read the report. */
    pausedWhy: text(),
    nextAt: at().notNull(),
    /** Who made it: a person, or an agent key. Each send reads the report with their rights as they are then. */
    madeBy: uuid().notNull(),
    madeByName: text().notNull(),
    madeByAgent: boolean().notNull(),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [index().on(t.nextAt)],
);

/** One send of a schedule: when it was due, and what came of it. Kept 90 days. */
export const reportSends = pgTable(
  'report_sends',
  {
    id: id(),
    storeId: storeId(),
    scheduleId: uuid()
      .notNull()
      .references(() => reportSchedules.id, { onDelete: 'cascade' }),
    /** The moment it was due: one send per schedule and moment, however many workers look. */
    dueAt: at().notNull(),
    reason: text().$type<'schedule' | 'now'>().notNull(),
    state: text().$type<'waiting' | 'sent' | 'failed'>().notNull().default('waiting'),
    tries: integer().notNull().default(0),
    /** When a worker may take it (again). Taking it moves this on, so another worker leaves it alone. */
    tryAt: at().notNull().defaultNow(),
    /** The messages that went, by their idempotency keys: a retry sends only the rest. */
    delivered: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** The people who got nothing, and why. */
    skipped: jsonb().$type<Skipped[]>().notNull().default([]),
    error: text(),
    sentAt: at(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.scheduleId, t.dueAt), index().on(t.state, t.tryAt), index().on(t.createdAt)],
);

/**
 * How far each of a store's summaries is kept (docs/summaries.md): the days before `through`, counted on the store's
 * clock as `zone` says. Without `through` it is being built, and figures read the records instead.
 */
export const summaryStates = pgTable(
  'summary_states',
  {
    storeId: storeId(),
    /** The summary, by its full id, such as `sales.orders`. */
    summary: text().notNull(),
    zone: text().notNull(),
    through: date({ mode: 'string' }),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.summary] })],
);

/** Days already summarised whose records have changed since: the worker works each out again. */
export const summaryChanges = pgTable(
  'summary_changes',
  {
    storeId: storeId(),
    summary: text().notNull(),
    day: date({ mode: 'string' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.summary, t.day] })],
);
