import { Controller, Delete, Get, Inject, Injectable, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { ownConnectors, storeConnectors } from '../db/schema.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { ModuleCatalog } from '../modules/catalog.js';
import type { ModuleDefinition } from '../modules/module.js';
import { fieldView, missing, readChange, settingsView, type SettingsView } from '../settings/fields.js';
import { SettingsStore } from '../settings/settings.js';
import { StoresService } from '../stores/stores.service.js';
import {
  CONNECTOR_KINDS,
  withSettings,
  type Connector,
  type ConnectorKind,
  type ConnectorOf,
  type Ready,
  type Where,
} from './contracts.js';

/** A service's settings live in the `settings` table beside the modules', under this owner. */
const owner = (id: string) => `connector:${id}`;
/** A store's own services are called own-<their row's id>. */
const OWN = 'own-';

const text = z.object({ en: z.string(), ar: z.string() });
export const connectorView = z.object({
  id: z.string(),
  kind: z.enum(CONNECTOR_KINDS),
  /** The app that brings it. */
  app: z.string(),
  name: text,
  summary: text,
  test: z.boolean(),
  /** Made by the store from a template: it can be renamed and removed. */
  own: z.boolean(),
  countries: z.array(z.string()).nullable(),
  currencies: z.array(z.string()).nullable(),
  enabled: z.boolean(),
  /** Every required setting has a value, so it can be switched on. */
  ready: z.boolean(),
  settings: settingsView,
});
type ConnectorView = z.output<typeof connectorView>;

export const templateView = z.object({
  id: z.string(),
  kind: z.enum(CONNECTOR_KINDS),
  app: z.string(),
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

interface Found {
  connector: Connector;
  module: ModuleDefinition;
  own: boolean;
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
        if (!found || found.connector.kind !== kind || !on.includes(found.module.id)) continue;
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
      return this.modules
        .templatesOf(kind)
        .filter(({ module }) => on.includes(module.id))
        .map(({ template, module }) => ({
          id: template.id,
          kind: template.kind,
          app: module.id,
          name: template.name,
          summary: template.summary,
          fields: template.settings ?? [],
        }));
    });
  }

  /** Makes a service of the store's own from a template, with its settings. It starts switched off. */
  async create(by: Staff, input: z.output<typeof newOwnConnector>): Promise<ConnectorView> {
    const found = this.modules.template(input.template);
    if (!found) throw invalid({ template: 'There is no such template' });
    const { template, module } = found;
    const fields = template.settings ?? [];
    const change = readChange(fields, input.settings);
    const name = bothLanguages(input.name);
    const values = await this.db.inStore(by.storeId, async (tx) => {
      await this.appMustBeOn(tx, module);
      return this.settings.preview(tx, owner(`${OWN}new`), fields, change);
    });
    if (template.check) await template.check(values);
    const id = await this.db.inStore(by.storeId, async (tx) => {
      await this.appMustBeOn(tx, module);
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

  /** True when it changed. A service switched on goes last in the store's order. */
  private async turn(tx: StoreTx, connector: Connector, on: boolean): Promise<boolean> {
    const rows = await tx.select().from(storeConnectors).where(eq(storeConnectors.kind, connector.kind));
    const row = rows.find((each) => each.connector === connector.id);
    if ((row?.enabled ?? false) === on) return false;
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
    const views: (ConnectorView & { position: number })[] = [];
    for (const { connector, module, own } of all) {
      if (!on.includes(module.id)) continue;
      const row = rows.find((each) => each.connector === connector.id);
      const settings = await this.settings.view(tx, owner(connector.id), connector.settings ?? []);
      views.push({
        id: connector.id,
        kind: connector.kind,
        app: module.id,
        name: connector.name,
        summary: connector.summary,
        test: connector.test ?? false,
        own,
        countries: connector.countries ?? null,
        currencies: connector.currencies ?? null,
        enabled: row?.enabled ?? false,
        ready: isReady(connector, settings),
        settings,
        position: row?.enabled ? row.position : Number.MAX_SAFE_INTEGER,
      });
    }
    // Sorting keeps the name order among the ones that are off.
    return views.sort((a, b) => a.position - b.position).map(({ position: _, ...view }) => view);
  }

  /** The store's own services of a kind, each made from its template. One whose template is gone is left out. */
  private async ownOf(tx: StoreTx, kind: ConnectorKind): Promise<Found[]> {
    const rows = await tx
      .select()
      .from(ownConnectors)
      .where(eq(ownConnectors.kind, kind))
      .orderBy(asc(ownConnectors.id));
    return rows.flatMap((row) => {
      const found = this.modules.template(row.template);
      if (!found) return [];
      const connector = { ...found.template, id: `${OWN}${row.id}`, name: row.name } as Connector;
      return [{ connector, module: found.module, own: true }];
    });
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
    await this.appMustBeOn(tx, found.module);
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
    summary: 'The payment, delivery or message services this store can use, the switched-on ones first, in order',
    access: EDIT,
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
    body: newOwnConnector,
    returns: connectorView,
    status: 201,
  })
  create(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newOwnConnector>) {
    return this.connectors.create(staff, input);
  }

  @Put()
  @Endpoint({
    summary: 'Put the switched-on services of a kind in order. The first one that suits is used first',
    access: EDIT,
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
    body: z.record(z.string(), z.unknown()),
    returns: connectorView,
  })
  configure(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('body') input: Record<string, unknown>) {
    return this.connectors.configure(staff, id, input);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Remove a service the store made, with its settings', access: EDIT })
  remove(@CurrentStaff() staff: Staff, @Param('id') id: string) {
    return this.connectors.remove(staff, id);
  }
}
