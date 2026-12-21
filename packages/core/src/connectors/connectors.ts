import { Controller, Get, Inject, Injectable, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { storeConnectors } from '../db/schema.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { missing, readChange, settingsView, type SettingsView } from '../settings/fields.js';
import { SettingsStore } from '../settings/settings.js';
import { StoresService } from '../stores/stores.service.js';
import {
  CONNECTOR_KINDS,
  withSettings,
  type Connector,
  type ConnectorKind,
  type ConnectorOf,
  type Ready,
} from './contracts.js';

/** A service's settings live in the `settings` table beside the modules', under this owner. */
const owner = (id: string) => `connector:${id}`;

const text = z.object({ en: z.string(), ar: z.string() });
export const connectorView = z.object({
  id: z.string(),
  kind: z.enum(CONNECTOR_KINDS),
  /** The app that brings it. */
  app: z.string(),
  name: text,
  summary: text,
  test: z.boolean(),
  countries: z.array(z.string()).nullable(),
  currencies: z.array(z.string()).nullable(),
  enabled: z.boolean(),
  /** Every required setting has a value, so it can be switched on. */
  ready: z.boolean(),
  settings: settingsView,
});
type ConnectorView = z.output<typeof connectorView>;

const isReady = (connector: Connector, view: SettingsView) => {
  const set = Object.entries(view.secrets).filter(([, isSet]) => isSet);
  return missing(connector.settings ?? [], { ...view.values, ...Object.fromEntries(set) }).length === 0;
};

/**
 * The outside services a store uses: payment gateways, couriers and message services. Business code asks for "the
 * store's payment services for this order" and gets them ready to use, best first. It never names one, and never
 * holds a key.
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
  use<K extends ConnectorKind>(
    storeId: string,
    kind: K,
    where: { country?: string; currency?: string } = {},
  ): Promise<Ready<ConnectorOf[K]>[]> {
    return this.db.inStore(storeId, async (tx) => {
      const on = await this.stores.enabled(tx);
      const rows = await tx
        .select()
        .from(storeConnectors)
        .where(and(eq(storeConnectors.kind, kind), eq(storeConnectors.enabled, true)))
        .orderBy(asc(storeConnectors.position));
      const usable: Ready<ConnectorOf[K]>[] = [];
      for (const row of rows) {
        const found = this.modules.connector(row.connector);
        if (!found || found.connector.kind !== kind || !on.includes(found.module.id)) continue;
        const { connector } = found;
        if (where.country && connector.countries && !connector.countries.includes(where.country)) continue;
        if (where.currency && connector.currencies && !connector.currencies.includes(where.currency)) continue;
        const values = await this.settings.values(tx, owner(connector.id), connector.settings ?? []);
        if (missing(connector.settings ?? [], values).length > 0) continue;
        usable.push(withSettings(connector as ConnectorOf[K], values));
      }
      return usable;
    });
  }

  /** Every service of a kind the store's apps bring: the switched-on ones first, in the store's order. */
  list(storeId: string, kind: ConnectorKind): Promise<ConnectorView[]> {
    return this.db.inStore(storeId, (tx) => this.listIn(tx, kind));
  }

  async switch(by: Staff, id: string, on: boolean): Promise<ConnectorView> {
    const { connector } = this.find(id);
    await this.db.inStore(by.storeId, async (tx) => {
      await this.mustBeOffered(tx, id);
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
    const { connector } = this.find(id);
    const fields = connector.settings ?? [];
    if (fields.length === 0) throw new AppError(404, 'NO_SETTINGS', `${connector.name.en} has no settings.`);
    const change = readChange(fields, input);
    if (connector.check) {
      const next = await this.db.inStore(by.storeId, async (tx) => {
        await this.mustBeOffered(tx, id);
        return this.settings.preview(tx, owner(id), fields, change);
      });
      // Outside any transaction: the service may take a while to answer.
      await connector.check(next);
    }
    await this.db.inStore(by.storeId, async (tx) => {
      await this.mustBeOffered(tx, id);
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
      const on = (await this.listIn(tx, kind)).filter((each) => each.enabled).map((each) => each.id);
      if (ids.length !== on.length || new Set(ids).size !== ids.length || !ids.every((id) => on.includes(id))) {
        throw invalid({ ids: 'List every switched-on service once' });
      }
      for (const [position, id] of ids.entries()) {
        await tx.update(storeConnectors).set({ position }).where(eq(storeConnectors.connector, id));
      }
      if (ids.some((id, index) => on[index] !== id)) {
        const subject = ids.map((id) => this.find(id).connector.name.en).join(', ');
        await audit(tx, by, { storeId: by.storeId, action: 'connector.reordered', subject });
      }
      return this.listIn(tx, kind);
    });
  }

  /** Switches a service on with nothing to record, for a demo store. Its required settings must already be set. */
  async turnOn(tx: StoreTx, id: string): Promise<void> {
    await this.turn(tx, this.find(id).connector, true);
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
    const views: (ConnectorView & { position: number })[] = [];
    for (const { connector, module } of this.modules.connectorsOf(kind)) {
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

  private async one(storeId: string, id: string): Promise<ConnectorView> {
    const { connector } = this.find(id);
    return (await this.list(storeId, connector.kind)).find((each) => each.id === id)!;
  }

  private find(id: string) {
    const found = this.modules.connector(id);
    if (!found) throw notFound('service');
    return found;
  }

  /** Only a service whose app is on can be changed. */
  private async mustBeOffered(tx: StoreTx, id: string): Promise<void> {
    const { module } = this.find(id);
    if (!(await this.stores.enabled(tx)).includes(module.id)) {
      throw new AppError(403, 'APP_IS_OFF', `${module.name.en} is switched off in this store.`);
    }
  }
}

const EDIT = { permission: 'connectors.edit' };

@ApiTags('Services')
@Controller('stores/:storeId/connectors')
export class ConnectorsController {
  constructor(@Inject(Connectors) private readonly connectors: Connectors) {}

  @Get()
  @Endpoint({
    summary: 'The payment, delivery or message services this store can use, the switched-on ones first, in order',
    access: EDIT,
    query: z.object({ kind: z.enum(CONNECTOR_KINDS) }),
    returns: z.array(connectorView),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: { kind: ConnectorKind }) {
    return this.connectors.list(staff.storeId, query.kind);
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
    summary: 'Switch a service on or off. It must be set up first',
    access: EDIT,
    body: z.object({ enabled: z.boolean() }),
    returns: connectorView,
  })
  switch(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('body') input: { enabled: boolean }) {
    return this.connectors.switch(staff, id, input.enabled);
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
}
