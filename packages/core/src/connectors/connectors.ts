import { randomUUID } from 'node:crypto';
import { Controller, Delete, Get, Inject, Injectable, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { ownConnectors, storeConnectors, stores } from '../db/schema.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { BUCKET_FIELDS, StoreStorage } from '../files/store-storage.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { OutsideCalls } from '../http/outside-calls.js';
import { ModuleCatalog } from '../modules/catalog.js';
import type { ModuleDefinition } from '../modules/module.js';
import { SecretBox } from '../secrets.js';
import { fieldView, missing, readChange, settingsView, type SettingsView } from '../settings/fields.js';
import { SettingsStore } from '../settings/settings.js';
import { StoresService } from '../stores/stores.service.js';
import {
  apiConnector,
  apiFields,
  apiRecipe,
  apiRecipeDraft,
  runStep,
  sampleChange,
  sampleInput,
  STEPS,
  type ApiRecipe,
  type StepName,
  type StepTrace,
} from './api-recipe.js';
import {
  CONNECTOR_KINDS,
  OWN_SERVICE,
  serviceSettings,
  SERVICE_KINDS,
  withSettings,
  type Connector,
  type ConnectorKind,
  type ConnectorOf,
  type Ready,
  type Where,
} from './contracts.js';
import {
  newSigningKey,
  plainAddress,
  readManifest,
  remoteConnector,
  sayHello,
  type RemoteManifest,
  type RemoteService,
} from './remote.js';

const owner = serviceSettings;
const OWN = OWN_SERVICE;
/** Where a service's signing key is locked: copied to another row or store, it does not open. */
const keyPlace = (storeId: string, rowId: string) => `remote:${storeId}:${rowId}`;

const text = z.object({ en: z.string(), ar: z.string() });
export const connectorView = z.object({
  id: z.string(),
  kind: z.enum(CONNECTOR_KINDS),
  /** The app that brings it. Null for a service on a developer's own server. */
  app: z.string().nullable(),
  name: text,
  summary: text,
  test: z.boolean(),
  /** Made by the store from a template: it can be renamed and removed. */
  own: z.boolean(),
  /** A developer's service on its own server, called at this address. */
  remote: z.object({ url: z.string() }).nullable(),
  /** A service with an API connected without code: its steps, to change them. No keys are in it. */
  recipe: z.record(z.string(), z.unknown()).nullable(),
  countries: z.array(z.string()).nullable(),
  currencies: z.array(z.string()).nullable(),
  enabled: z.boolean(),
  /** Every required setting has a value, so it can be switched on. */
  ready: z.boolean(),
  settings: settingsView,
  /** For a storage: how many of the store's files it keeps. Null for other kinds. */
  files: z.number().nullable(),
});
type ConnectorView = z.output<typeof connectorView>;

export const templateView = z.object({
  id: z.string(),
  kind: z.enum(CONNECTOR_KINDS),
  /** The app that offers it. Null for the platform's own, such as a bucket of the store's own. */
  app: z.string().nullable(),
  name: text,
  summary: text,
  fields: z.array(fieldView),
});

const ownName = z
  .object({ en: z.string().trim().max(60, 'Use at most 60 characters'), ar: z.string().trim().max(60) })
  .refine((name) => name.en !== '' || name.ar !== '', { message: 'Give it a name', path: ['en'] });
export const newOwnConnector = z.object({
  template: z.string().max(40),
  name: ownName,
  settings: z.record(z.string(), z.unknown()).default({}),
});

export const newRemoteConnector = z.object({
  kind: z.enum(SERVICE_KINDS),
  url: z.string().trim().min(1, 'Fill this in').max(500, 'Use at most 500 characters'),
});
export const signingKeyView = z.object({
  /** Shown once: only the developer keeps it. */
  signingKey: z.string(),
});
export const newApiConnector = z.object({
  name: ownName,
  recipe: apiRecipe,
  /** Its key, token or password: `apiKey`. */
  settings: z.record(z.string(), z.unknown()).default({}),
});
const STEP_NAMES = ['rates', 'track', 'start', 'status', 'refund', 'send'] as const;
export const stepTest = z.object({
  /** The service being changed, whose saved key is used when none is given. Left out while adding one. */
  id: z.string().max(60).optional(),
  /** Only the step being tried needs to be there. */
  recipe: apiRecipeDraft,
  settings: z.record(z.string(), z.unknown()).default({}),
  step: z.enum(STEP_NAMES),
  sample: sampleChange,
});
export const stepTraceView = z.object({
  request: z.object({
    method: z.string(),
    url: z.string(),
    headers: z.record(z.string(), z.string()),
    body: z.string().optional(),
  }),
  answer: z.object({ status: z.number(), body: z.string() }).optional(),
  result: z.unknown().optional(),
  problem: z.string().optional(),
});
const KIND_WORDS: Record<ConnectorKind, string> = {
  payment: 'payment',
  courier: 'delivery',
  messaging: 'message',
  storage: 'file storage',
};
/** A storage keeps files at these: while it keeps any, they stay as they are. */
const STORAGE_PLACE = ['endpoint', 'publicBucket', 'privateBucket'] as const;

interface Found {
  connector: Connector;
  /** Null for a service no app brings: on a developer’s own server, or the platform’s own, such as a bucket. */
  module: ModuleDefinition | null;
  own: boolean;
  remote?: RemoteService;
  recipe?: ApiRecipe;
}

const isReady = (connector: Connector, view: SettingsView) => {
  const set = Object.entries(view.secrets).filter(([, isSet]) => isSet);
  return missing(connector.settings ?? [], { ...view.values, ...Object.fromEntries(set) }).length === 0;
};

/** The name a store gave its own service, in both languages: the one it left empty takes the other. */
const bothLanguages = (name: { en: string; ar: string }) => ({ en: name.en || name.ar, ar: name.ar || name.en });

/**
 * The outside services a store uses: payment gateways, couriers and message services, the ones modules bring and the
 * ones a store makes from a template. Business code asks for "the store's payment services for this order" and gets
 * them ready to use, best first. It never names one, and never holds a key.
 */
@Injectable()
export class Connectors {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(StoresService) private readonly stores: StoresService,
    @Inject(SettingsStore) private readonly settings: SettingsStore,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(OutsideCalls) private readonly outside: OutsideCalls,
    @Inject(StoreStorage) private readonly files: StoreStorage,
  ) {}

  /**
   * The store's switched-on services of one kind that are set up and work where asked, in the store's order, each with
   * its settings in place: `(await connectors.use(storeId, 'payment', { currency }))[0]?.start(payment)`.
   */
  use<K extends ConnectorKind>(storeId: string, kind: K, where: Where = {}): Promise<Ready<ConnectorOf[K]>[]> {
    return this.db.inStore(storeId, async (tx) => {
      const on = await this.stores.enabled(tx);
      const rows = await tx
        .select()
        .from(storeConnectors)
        .where(and(eq(storeConnectors.kind, kind), eq(storeConnectors.enabled, true)))
        .orderBy(asc(storeConnectors.position));
      const own = await this.ownOf(tx, kind);
      const usable: Ready<ConnectorOf[K]>[] = [];
      for (const row of rows) {
        const found = this.modules.connector(row.connector) ?? own.find((each) => each.connector.id === row.connector);
        if (!found || found.connector.kind !== kind || (found.module && !on.includes(found.module.id))) continue;
        const { connector } = found;
        if (where.country && connector.countries && !connector.countries.includes(where.country)) continue;
        if (where.currency && connector.currencies && !connector.currencies.includes(where.currency)) continue;
        const values = await this.settings.values(tx, owner(connector.id), connector.settings ?? []);
        if (missing(connector.settings ?? [], values).length > 0) continue;
        if (connector.accepts && !connector.accepts(values, where)) continue;
        usable.push(withSettings(connector as ConnectorOf[K], values));
      }
      return usable;
    });
  }

  /** Every service of a kind the store has: the switched-on ones first, in the store's order. */
  list(storeId: string, kind: ConnectorKind): Promise<ConnectorView[]> {
    return this.db.inStore(storeId, (tx) => this.listIn(tx, kind));
  }

  /** The templates the store's apps offer, to make its own services from. */
  templates(storeId: string, kind: ConnectorKind) {
    return this.db.inStore(storeId, async (tx) => {
      const on = await this.stores.enabled(tx);
      const offered: { template: Connector; module: ModuleDefinition | null }[] = [
        ...(kind === 'storage' ? [{ template: this.files.template, module: null }] : []),
        ...this.modules.templatesOf(kind).filter(({ module }) => on.includes(module.id)),
      ];
      return offered.map(({ template, module }) => ({
        id: template.id,
        kind: template.kind,
        app: module?.id ?? null,
        name: template.name,
        summary: template.summary,
        fields: template.settings ?? [],
      }));
    });
  }

  /** A template, and the app that offers it: none for the platform's own. */
  private templateOf(id: string): { template: Connector; module: ModuleDefinition | null } | undefined {
    return id === this.files.template.id ? { template: this.files.template, module: null } : this.modules.template(id);
  }

  /** Makes a service of the store's own from a template, with its settings. It starts switched off. */
  async create(by: Staff, input: z.output<typeof newOwnConnector>): Promise<ConnectorView> {
    const found = this.templateOf(input.template);
    if (!found) throw invalid({ template: 'There is no such template' });
    const { template, module } = found;
    const fields = template.settings ?? [];
    const change = readChange(fields, input.settings);
    const name = bothLanguages(input.name);
    const values = await this.db.inStore(by.storeId, async (tx) => {
      if (module) await this.appMustBeOn(tx, module);
      return this.settings.preview(tx, owner(`${OWN}new`), fields, change);
    });
    if (template.check) await template.check(values);
    const id = await this.db.inStore(by.storeId, async (tx) => {
      if (module) await this.appMustBeOn(tx, module);
      const [row] = await tx
        .insert(ownConnectors)
        .values({ storeId: by.storeId, template: template.id, kind: template.kind, name })
        .returning();
      const made = `${OWN}${row!.id}`;
      await this.settings.write(tx, by, owner(made), fields, change, null);
      await audit(tx, by, { storeId: by.storeId, action: 'connector.added', subject: name.en });
      return made;
    });
    return this.one(by.storeId, id);
  }

  /**
   * Connects a developer's service on its own server: reads what it is from its address, and makes the key its calls
   * are signed with. The key is in this answer only. It starts switched off.
   */
  async connect(
    by: Staff,
    input: z.output<typeof newRemoteConnector>,
  ): Promise<{ service: ConnectorView; signingKey: string }> {
    const url = plainAddress(input.url);
    const manifest = await readManifest(this.outside, url);
    if (manifest.kind !== input.kind) {
      throw invalid({
        url: `This is a ${KIND_WORDS[manifest.kind]} service, not a ${KIND_WORDS[input.kind]} service`,
      });
    }
    const signingKey = newSigningKey();
    const rowId = randomUUID();
    const made = `${OWN}${rowId}`;
    await this.db.inStore(by.storeId, async (tx) => {
      await tx.insert(ownConnectors).values({
        id: rowId,
        storeId: by.storeId,
        kind: manifest.kind,
        name: manifest.name,
        url,
        manifest,
        signingKey: this.box.lock(signingKey, keyPlace(by.storeId, rowId)),
      });
      const details = { url };
      await audit(tx, by, { storeId: by.storeId, action: 'connector.connected', subject: manifest.name.en, details });
    });
    return { service: await this.one(by.storeId, made), signingKey };
  }

  /**
   * Reads what a service on its own server is again, as its developer may have changed it, and says hello with the
   * signing key: an error says what is wrong.
   */
  async checkConnection(by: Staff, id: string): Promise<ConnectorView> {
    const { remote } = await this.db.inStore(by.storeId, (tx) => this.remoteIn(tx, id));
    const manifest = await readManifest(this.outside, remote.url);
    if (manifest.kind !== remote.manifest.kind) {
      throw conflict('SERVICE_CHANGED_KIND', `${remote.name.en} is now a different kind of service. Connect it again.`);
    }
    await this.db.inStore(by.storeId, async (tx) => {
      await this.remoteIn(tx, id);
      await tx
        .update(ownConnectors)
        .set({ manifest })
        .where(eq(ownConnectors.id, id.slice(OWN.length)));
    });
    await sayHello({ ...remote, manifest }, this.outside);
    return this.one(by.storeId, id);
  }

  /** A new signing key for a service on its own server. The old one stops working at once. */
  async newKey(by: Staff, id: string): Promise<{ signingKey: string }> {
    const signingKey = newSigningKey();
    await this.db.inStore(by.storeId, async (tx) => {
      const { remote } = await this.remoteIn(tx, id);
      const rowId = id.slice(OWN.length);
      await tx
        .update(ownConnectors)
        .set({ signingKey: this.box.lock(signingKey, keyPlace(by.storeId, rowId)) })
        .where(eq(ownConnectors.id, rowId));
      await audit(tx, by, { storeId: by.storeId, action: 'connector.key_changed', subject: remote.name.en });
    });
    return { signingKey };
  }

  /** Connects a service with an API, without code: its steps and its key. It starts switched off. */
  async createApi(by: Staff, input: z.output<typeof newApiConnector>): Promise<ConnectorView> {
    const { recipe } = input;
    this.mustBePublic(recipe);
    const fields = apiFields(recipe);
    const change = readChange(fields, input.settings);
    const name = bothLanguages(input.name);
    const id = await this.db.inStore(by.storeId, async (tx) => {
      const [row] = await tx
        .insert(ownConnectors)
        .values({ storeId: by.storeId, kind: recipe.kind, name, recipe })
        .returning();
      const made = `${OWN}${row!.id}`;
      await this.settings.write(tx, by, owner(made), fields, change, null);
      if (missing(fields, await this.settings.values(tx, owner(made), fields)).length > 0) {
        throw invalid({ apiKey: 'Fill this in' });
      }
      await audit(tx, by, { storeId: by.storeId, action: 'connector.added', subject: name.en });
      return made;
    });
    return this.one(by.storeId, id);
  }

  /** New steps for a service with an API. Its kind stays. */
  async changeSteps(by: Staff, id: string, recipe: ApiRecipe): Promise<ConnectorView> {
    this.mustBePublic(recipe);
    await this.db.inStore(by.storeId, async (tx) => {
      const found = await this.foundIn(tx, id);
      if (!found.recipe) throw conflict('NOT_API_SERVICE', `${found.connector.name.en} is not connected by its API.`);
      if (found.recipe.kind !== recipe.kind) throw invalid({ 'recipe.kind': 'The kind of a service stays as it is' });
      await tx
        .update(ownConnectors)
        .set({ recipe })
        .where(eq(ownConnectors.id, id.slice(OWN.length)));
      if (JSON.stringify(found.recipe) !== JSON.stringify(recipe)) {
        await audit(tx, by, {
          storeId: by.storeId,
          action: 'connector.steps_changed',
          subject: found.connector.name.en,
        });
      }
    });
    return this.one(by.storeId, id);
  }

  /**
   * Runs one step of a service with an API on made-up data in the store's country and currency, before or after it is
   * saved, and gives back what was sent and read. It is a real call: the service may really send or refund.
   */
  async testStep(by: Staff, input: z.output<typeof stepTest>): Promise<StepTrace> {
    const { recipe, step } = input;
    this.mustBePublic(recipe);
    if (!(step in STEPS[recipe.kind])) throw invalid({ step: 'This kind of service has no such step' });
    const fields = apiFields(recipe);
    const change = readChange(fields, input.settings);
    const { values, store } = await this.db.inStore(by.storeId, async (tx) => {
      if (input.id) {
        const found = await this.foundIn(tx, input.id);
        if (!found.recipe) throw conflict('NOT_API_SERVICE', `${found.connector.name.en} is not connected by its API.`);
      }
      const values = await this.settings.preview(tx, owner(input.id ?? `${OWN}new`), fields, change);
      const [store] = await tx
        .select({ country: stores.country, currency: stores.currency })
        .from(stores)
        .where(eq(stores.id, tx.storeId));
      return { values, store: store! };
    });
    if (missing(fields, values).length > 0) throw invalid({ apiKey: 'Fill this in' });
    return runStep(this.outside, recipe, values, step as StepName, sampleInput(step, store, input.sample));
  }

  private mustBePublic(recipe: ApiRecipe): void {
    const refused = this.outside.refuses(recipe.baseUrl);
    if (refused) throw invalid({ 'recipe.baseUrl': refused });
  }

  /** A new name, a switch on or off, or both. */
  async change(by: Staff, id: string, input: { enabled?: boolean; name?: { en: string; ar: string } }) {
    if (input.name) await this.rename(by, id, input.name);
    return input.enabled === undefined ? this.one(by.storeId, id) : this.switch(by, id, input.enabled);
  }

  async rename(by: Staff, id: string, given: { en: string; ar: string }): Promise<ConnectorView> {
    const name = bothLanguages(given);
    await this.db.inStore(by.storeId, async (tx) => {
      const found = await this.foundIn(tx, id);
      if (!found.own) throw conflict('NOT_OWN_SERVICE', 'Only a service this store made can be renamed.');
      await tx
        .update(ownConnectors)
        .set({ name })
        .where(eq(ownConnectors.id, id.slice(OWN.length)));
      if (found.connector.name.en !== name.en || found.connector.name.ar !== name.ar) {
        const details = { from: found.connector.name.en, to: name.en };
        await audit(tx, by, { storeId: by.storeId, action: 'connector.renamed', subject: name.en, details });
      }
    });
    return this.one(by.storeId, id);
  }

  /** Removes a service the store made, with its settings. Orders that used it keep what they recorded. */
  async remove(by: Staff, id: string): Promise<void> {
    await this.db.inStore(by.storeId, async (tx) => {
      const found = await this.foundIn(tx, id);
      if (!found.own) throw conflict('NOT_OWN_SERVICE', 'Only a service this store made can be removed.');
      if (found.connector.kind === 'storage') {
        const files = (await this.files.filesIn(tx)).get(id.slice(OWN.length)) ?? 0;
        if (files > 0) {
          throw conflict(
            'STORAGE_HOLDS_FILES',
            `${found.connector.name.en} still keeps ${files} ${files === 1 ? 'file' : 'files'}. Switch it off, and remove it once they have moved.`,
          );
        }
      }
      await tx.delete(storeConnectors).where(eq(storeConnectors.connector, id));
      await this.settings.remove(tx, owner(id));
      await tx.delete(ownConnectors).where(eq(ownConnectors.id, id.slice(OWN.length)));
      await audit(tx, by, { storeId: by.storeId, action: 'connector.removed', subject: found.connector.name.en });
    });
  }

  async switch(by: Staff, id: string, on: boolean): Promise<ConnectorView> {
    await this.db.inStore(by.storeId, async (tx) => {
      const { connector } = await this.foundIn(tx, id);
      const view = await this.settings.view(tx, owner(id), connector.settings ?? []);
      if (on && !isReady(connector, view)) {
        throw conflict('SERVICE_NOT_READY', `Fill in the settings of ${connector.name.en} first.`);
      }
      if (await this.turn(tx, connector, on)) {
        const action = on ? 'connector.switched_on' : 'connector.switched_off';
        await audit(tx, by, { storeId: by.storeId, action, subject: connector.name.en });
        // Files follow the storage: to it when it is switched on, back to the platform's when it is off.
        if (connector.kind === 'storage') await this.files.startMoving(tx);
      }
    });
    return this.one(by.storeId, id);
  }

  /** The service tries the new settings first, when it can: a key it refuses is never saved. */
  async configure(by: Staff, id: string, input: unknown): Promise<ConnectorView> {
    const { connector } = await this.db.inStore(by.storeId, (tx) => this.foundIn(tx, id));
    const fields = connector.settings ?? [];
    if (fields.length === 0) throw new AppError(404, 'NO_SETTINGS', `${connector.name.en} has no settings.`);
    const change = readChange(fields, input);
    if (connector.kind === 'storage') await this.storageStays(by.storeId, id, change);
    if (connector.check) {
      const next = await this.db.inStore(by.storeId, (tx) => this.settings.preview(tx, owner(id), fields, change));
      // Outside any transaction: the service may take a while to answer.
      await connector.check(next);
    }
    await this.db.inStore(by.storeId, async (tx) => {
      await this.foundIn(tx, id);
      await this.settings.write(tx, by, owner(id), fields, change, {
        action: 'connector.settings_changed',
        subject: connector.name.en,
      });
    });
    return this.one(by.storeId, id);
  }

  /**
   * A storage that keeps files keeps its address and buckets: its files would be lost there. Its keys and its public
   * address, such as a new CDN in front of the same bucket, may change.
   */
  private async storageStays(storeId: string, id: string, change: ReturnType<typeof readChange>): Promise<void> {
    await this.db.inStore(storeId, async (tx) => {
      const files = (await this.files.filesIn(tx)).get(id.slice(OWN.length)) ?? 0;
      if (files === 0) return;
      const before = await this.settings.values(tx, owner(id), BUCKET_FIELDS);
      const after = await this.settings.preview(tx, owner(id), BUCKET_FIELDS, change);
      const moved = STORAGE_PLACE.find((key) => before[key] !== after[key]);
      if (moved) {
        throw conflict(
          'STORAGE_HOLDS_FILES',
          `This storage keeps ${files} ${files === 1 ? 'file' : 'files'}, so its address and buckets stay as they are. To use another bucket, add it as a new storage and switch it on: the files move there.`,
        );
      }
    });
  }

  /** `ids` is every switched-on service of the kind, once each, the preferred one first. */
  async order(by: Staff, kind: ConnectorKind, ids: string[]): Promise<ConnectorView[]> {
    return this.db.inStore(by.storeId, async (tx) => {
      const all = await this.listIn(tx, kind);
      const on = all.filter((each) => each.enabled).map((each) => each.id);
      if (ids.length !== on.length || new Set(ids).size !== ids.length || !ids.every((id) => on.includes(id))) {
        throw invalid({ ids: 'List every switched-on service once' });
      }
      for (const [position, id] of ids.entries()) {
        await tx.update(storeConnectors).set({ position }).where(eq(storeConnectors.connector, id));
      }
      if (ids.some((id, index) => on[index] !== id)) {
        const subject = ids.map((id) => all.find((each) => each.id === id)!.name.en).join(', ');
        await audit(tx, by, { storeId: by.storeId, action: 'connector.reordered', subject });
      }
      return this.listIn(tx, kind);
    });
  }

  /** Switches a service on with nothing to record, for a demo store. Its required settings must already be set. */
  async turnOn(tx: StoreTx, id: string): Promise<void> {
    const found = this.modules.connector(id);
    if (!found) throw notFound('service');
    await this.turn(tx, found.connector, true);
  }

  /**
   * True when it changed. A service switched on goes last in the store's order. A storage switched on takes the place
   * of the one that was: a store keeps its files in one place.
   */
  private async turn(tx: StoreTx, connector: Connector, on: boolean): Promise<boolean> {
    const rows = await tx.select().from(storeConnectors).where(eq(storeConnectors.kind, connector.kind));
    const row = rows.find((each) => each.connector === connector.id);
    if ((row?.enabled ?? false) === on) return false;
    if (on && connector.kind === 'storage') {
      await tx
        .update(storeConnectors)
        .set({ enabled: false, position: 0, changedAt: new Date() })
        .where(and(eq(storeConnectors.kind, 'storage'), eq(storeConnectors.enabled, true)));
    }
    const position = on ? Math.max(-1, ...rows.filter((each) => each.enabled).map((each) => each.position)) + 1 : 0;
    await tx
      .insert(storeConnectors)
      .values({ storeId: tx.storeId, connector: connector.id, kind: connector.kind, enabled: on, position })
      .onConflictDoUpdate({
        target: [storeConnectors.storeId, storeConnectors.connector],
        set: { enabled: on, position, changedAt: new Date() },
      });
    return true;
  }

  private async listIn(tx: StoreTx, kind: ConnectorKind): Promise<ConnectorView[]> {
    const on = await this.stores.enabled(tx);
    const rows = await tx.select().from(storeConnectors).where(eq(storeConnectors.kind, kind));
    const all: Found[] = [
      ...this.modules.connectorsOf(kind).map((each) => ({ ...each, own: false })),
      ...(await this.ownOf(tx, kind)),
    ];
    const kept = kind === 'storage' ? await this.files.filesIn(tx) : undefined;
    const views: (ConnectorView & { position: number })[] = [];
    for (const { connector, module, own, remote, recipe } of all) {
      if (module && !on.includes(module.id)) continue;
      const row = rows.find((each) => each.connector === connector.id);
      const settings = await this.settings.view(tx, owner(connector.id), connector.settings ?? []);
      views.push({
        id: connector.id,
        kind: connector.kind,
        app: module?.id ?? null,
        name: connector.name,
        summary: connector.summary,
        test: connector.test ?? false,
        own,
        remote: remote ? { url: remote.url } : null,
        recipe: recipe ?? null,
        countries: connector.countries ?? null,
        currencies: connector.currencies ?? null,
        enabled: row?.enabled ?? false,
        ready: isReady(connector, settings),
        settings,
        files: kept ? (kept.get(connector.id.slice(OWN.length)) ?? 0) : null,
        position: row?.enabled ? row.position : Number.MAX_SAFE_INTEGER,
      });
    }
    // Sorting keeps the name order among the ones that are off.
    return views.sort((a, b) => a.position - b.position).map(({ position: _, ...view }) => view);
  }

  /**
   * The store's own services of a kind: made from a template, or on a developer's own server. One whose template is
   * gone is left out.
   */
  private async ownOf(tx: StoreTx, kind: ConnectorKind): Promise<Found[]> {
    const rows = await tx
      .select()
      .from(ownConnectors)
      .where(eq(ownConnectors.kind, kind))
      .orderBy(asc(ownConnectors.id));
    return rows.flatMap((row): Found[] => {
      const id = `${OWN}${row.id}`;
      if (row.url && row.manifest && row.signingKey) {
        const remote: RemoteService = {
          id,
          url: row.url,
          name: row.name,
          manifest: row.manifest as RemoteManifest,
          signingKey: this.box.open(row.signingKey, keyPlace(tx.storeId, row.id)),
        };
        return [{ connector: remoteConnector(remote, this.outside), module: null, own: true, remote }];
      }
      if (row.recipe) {
        const recipe = row.recipe as ApiRecipe;
        const connector = apiConnector({ id, name: row.name, recipe }, this.outside);
        return [{ connector, module: null, own: true, recipe }];
      }
      const found = row.template ? this.templateOf(row.template) : undefined;
      if (!found) return [];
      const connector = { ...found.template, id, name: row.name } as Connector;
      return [{ connector, module: found.module, own: true }];
    });
  }

  /** A service of this store on a developer's own server. */
  private async remoteIn(tx: StoreTx, id: string): Promise<Found & { remote: RemoteService }> {
    const found = await this.foundIn(tx, id);
    if (!found.remote) throw conflict('NOT_REMOTE_SERVICE', `${found.connector.name.en} is not on its own server.`);
    return found as Found & { remote: RemoteService };
  }

  /** A service of this store whose app is on. */
  private async foundIn(tx: StoreTx, id: string): Promise<Found> {
    const built = this.modules.connector(id);
    let found: Found | undefined = built ? { ...built, own: false } : undefined;
    if (!found && id.startsWith(OWN) && z.uuid().safeParse(id.slice(OWN.length)).success) {
      const [row] = await tx
        .select({ kind: ownConnectors.kind })
        .from(ownConnectors)
        .where(eq(ownConnectors.id, id.slice(OWN.length)));
      if (row) found = (await this.ownOf(tx, row.kind as ConnectorKind)).find((each) => each.connector.id === id);
    }
    if (!found) throw notFound('service');
    if (found.module) await this.appMustBeOn(tx, found.module);
    return found;
  }

  private async appMustBeOn(tx: StoreTx, module: ModuleDefinition): Promise<void> {
    if (!(await this.stores.enabled(tx)).includes(module.id)) {
      throw new AppError(403, 'APP_IS_OFF', `${module.name.en} is switched off in this store.`);
    }
  }

  private async one(storeId: string, id: string): Promise<ConnectorView> {
    return this.db.inStore(storeId, async (tx) => {
      const { connector } = await this.foundIn(tx, id);
      return (await this.listIn(tx, connector.kind)).find((each) => each.id === id)!;
    });
  }
}

const EDIT = { permission: 'connectors.edit' };
const kindQuery = z.object({ kind: z.enum(CONNECTOR_KINDS) });

@ApiTags('Services')
@Controller('stores/:storeId/connectors')
export class ConnectorsController {
  constructor(@Inject(Connectors) private readonly connectors: Connectors) {}

  @Get()
  @Endpoint({
    summary:
      'The payment, delivery, message or file storage services this store can use, the switched-on ones first, in order',
    access: EDIT,
    risk: 'read',
    query: kindQuery,
    returns: z.array(connectorView),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: { kind: ConnectorKind }) {
    return this.connectors.list(staff.storeId, query.kind);
  }

  @Get('templates')
  @Endpoint({
    summary: 'What this store can make its own services from, such as its own delivery prices',
    access: EDIT,
    risk: 'read',
    query: kindQuery,
    returns: z.array(templateView),
  })
  templates(@CurrentStaff() staff: Staff, @Input('query') query: { kind: ConnectorKind }) {
    return this.connectors.templates(staff.storeId, query.kind);
  }

  @Post()
  @Endpoint({
    summary: 'Make a service of the store’s own from a template. It starts switched off',
    access: EDIT,
    risk: 'change',
    body: newOwnConnector,
    returns: connectorView,
    status: 201,
  })
  create(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newOwnConnector>) {
    return this.connectors.create(staff, input);
  }

  @Post('remote')
  @Endpoint({
    summary:
      'Connect a developer’s service on its own server by its address. The answer has the key its calls are signed with, once',
    access: EDIT,
    risk: 'change',
    peopleOnly: true,
    body: newRemoteConnector,
    returns: z.object({ service: connectorView, signingKey: z.string() }),
    status: 201,
  })
  connect(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newRemoteConnector>) {
    return this.connectors.connect(staff, input);
  }

  @Post('api')
  @Endpoint({
    summary: 'Connect a service with an API without code: for each step, the request to send and where the answer is',
    access: EDIT,
    risk: 'change',
    body: newApiConnector,
    returns: connectorView,
    status: 201,
  })
  createApi(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newApiConnector>) {
    return this.connectors.createApi(staff, input);
  }

  @Post('test-step')
  @Endpoint({
    summary:
      'Try one step of a service with an API on made-up data, and see what was sent and read. It is a real call to the service',
    access: EDIT,
    risk: 'money',
    body: stepTest,
    returns: stepTraceView,
  })
  testStep(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof stepTest>) {
    return this.connectors.testStep(staff, input);
  }

  @Put(':id/steps')
  @Endpoint({
    summary: 'Change the steps of a service with an API',
    access: EDIT,
    risk: 'change',
    body: z.object({ recipe: apiRecipe }),
    returns: connectorView,
  })
  changeSteps(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('body') input: { recipe: ApiRecipe }) {
    return this.connectors.changeSteps(staff, id, input.recipe);
  }

  @Post(':id/check')
  @Endpoint({
    summary: 'Read again what a service on its own server is, and check that it answers calls signed with its key',
    access: EDIT,
    risk: 'change',
    returns: connectorView,
  })
  checkConnection(@CurrentStaff() staff: Staff, @Param('id') id: string) {
    return this.connectors.checkConnection(staff, id);
  }

  @Post(':id/key')
  @Endpoint({
    summary: 'Make a new signing key for a service on its own server. The old one stops working at once',
    access: EDIT,
    risk: 'final',
    peopleOnly: true,
    returns: signingKeyView,
  })
  newKey(@CurrentStaff() staff: Staff, @Param('id') id: string) {
    return this.connectors.newKey(staff, id);
  }

  @Put()
  @Endpoint({
    summary: 'Put the switched-on services of a kind in order. The first one that suits is used first',
    access: EDIT,
    risk: 'change',
    body: z.object({ kind: z.enum(CONNECTOR_KINDS), ids: z.array(z.string()).max(100) }),
    returns: z.array(connectorView),
  })
  order(@CurrentStaff() staff: Staff, @Input('body') input: { kind: ConnectorKind; ids: string[] }) {
    return this.connectors.order(staff, input.kind, input.ids);
  }

  @Put(':id')
  @Endpoint({
    summary: 'Switch a service on or off (it must be set up first), or rename one the store made',
    access: EDIT,
    risk: 'change',
    body: z
      .object({ enabled: z.boolean().optional(), name: ownName.optional() })
      .refine((change) => change.enabled !== undefined || change.name !== undefined, 'Say what to change'),
    returns: connectorView,
  })
  change(
    @CurrentStaff() staff: Staff,
    @Param('id') id: string,
    @Input('body') input: { enabled?: boolean; name?: { en: string; ar: string } },
  ) {
    return this.connectors.change(staff, id, input);
  }

  @Put(':id/settings')
  @Endpoint({
    summary: "Change a service's settings, such as its keys. The service checks them first, when it can",
    access: EDIT,
    risk: 'change',
    body: z.record(z.string(), z.unknown()),
    returns: connectorView,
  })
  configure(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('body') input: Record<string, unknown>) {
    return this.connectors.configure(staff, id, input);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Remove a service the store made, with its settings', access: EDIT, risk: 'final' })
  remove(@CurrentStaff() staff: Staff, @Param('id') id: string) {
    return this.connectors.remove(staff, id);
  }
}
