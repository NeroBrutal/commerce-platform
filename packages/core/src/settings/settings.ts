import { Controller, Get, Inject, Injectable, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { settings, storeModules } from '../db/schema.js';
import { AppError, forbidden, invalid } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { SecretBox } from '../secrets.js';
import {
  applyChange,
  missing,
  readChange,
  settingsView,
  withDefaults,
  type SettingChange,
  type SettingField,
  type SettingsView,
  type SettingValue,
  type SettingValues,
} from './fields.js';

/** Each secret is tied to its store, its owner and its key: a locked value copied anywhere else does not open. */
const place = (storeId: string, owner: string, key: string) => `settings:${storeId}:${owner}:${key}`;

const isSecret = (field: SettingField) => field.kind === 'secret';

/** Reads and writes the `settings` table for modules and services. Only core uses it; modules use `ModuleSettings`. */
@Injectable()
export class SettingsStore {
  constructor(@Inject(SecretBox) private readonly box: SecretBox) {}

  /** Every value, defaults filled in and secrets opened. Only for the server code that needs them. */
  async values(tx: StoreTx, owner: string, fields: readonly SettingField[]): Promise<SettingValues> {
    const row = await this.row(tx, owner);
    return withDefaults(fields, { ...row?.values, ...this.open(tx.storeId, owner, fields, row?.secrets ?? {}) });
  }

  /** What may be shown: values without secrets, and which secrets are set. */
  async view(tx: StoreTx, owner: string, fields: readonly SettingField[]): Promise<SettingsView> {
    const row = await this.row(tx, owner);
    const plain = fields.filter((field) => !isSecret(field));
    return {
      fields: [...fields],
      values: withDefaults(plain, row?.values ?? {}),
      secrets: Object.fromEntries(fields.filter(isSecret).map((field) => [field.key, !!row?.secrets[field.key]])),
    };
  }

  /** The values a change would lead to, secrets opened, without saving it: for a service to try them first. */
  async preview(tx: StoreTx, owner: string, fields: readonly SettingField[], change: SettingChange) {
    const row = await this.row(tx, owner);
    const saved = { ...row?.values, ...this.open(tx.storeId, owner, fields, row?.secrets ?? {}) };
    return this.complete(fields, applyChange(saved, change));
  }

  /** Saves a change and records it, without any secret's value. */
  async write(
    tx: StoreTx,
    by: Staff,
    owner: string,
    fields: readonly SettingField[],
    change: SettingChange,
    /** Null when the caller records the change itself. */
    record: { action: string; subject: string } | null,
  ): Promise<void> {
    const [row] = await tx.select().from(settings).where(eq(settings.owner, owner)).for('update');
    const before = { values: row?.values ?? {}, secrets: row?.secrets ?? {} };
    const plainChange = only(change, fields, (field) => !isSecret(field));
    const secretChange = only(change, fields, isSecret);
    const values = applyChange(before.values, plainChange);
    const secrets = { ...before.secrets };
    for (const [key, value] of Object.entries(secretChange)) {
      if (value === null || value === '') delete secrets[key];
      else if (typeof value === 'string') secrets[key] = this.box.lock(value, place(tx.storeId, owner, key));
    }
    this.complete(fields, { ...values, ...secrets });

    const details: Record<string, unknown> = {};
    for (const field of fields) {
      if (isSecret(field)) {
        if (secretChange[field.key] === null && before.secrets[field.key]) details[field.key] = 'removed';
        else if (typeof secretChange[field.key] === 'string') details[field.key] = 'changed';
      } else if (JSON.stringify(before.values[field.key]) !== JSON.stringify(values[field.key])) {
        // A list can be long: the log says it changed, and how many rows it has now.
        details[field.key] =
          field.kind === 'list'
            ? { rows: (values[field.key] as unknown[] | undefined)?.length ?? 0 }
            : { from: before.values[field.key] ?? null, to: values[field.key] ?? null };
      }
    }
    if (Object.keys(details).length === 0) return;
    await tx
      .insert(settings)
      .values({ storeId: tx.storeId, owner, values, secrets })
      .onConflictDoUpdate({
        target: [settings.storeId, settings.owner],
        set: { values, secrets, updatedAt: new Date() },
      });
    if (record) await audit(tx, by, { storeId: tx.storeId, ...record, details });
  }

  /** Defaults filled in, or a message on each required setting that has no value. */
  private complete(fields: readonly SettingField[], values: Record<string, SettingValue>): SettingValues {
    const all = withDefaults(fields, values);
    const empty = missing(fields, all);
    if (empty.length > 0) throw invalid(Object.fromEntries(empty.map((key) => [key, 'Fill this in'])));
    return all;
  }

  /** Forgets everything saved for an owner, such as a service the store removed. */
  async remove(tx: StoreTx, owner: string): Promise<void> {
    await tx.delete(settings).where(eq(settings.owner, owner));
  }

  private open(storeId: string, owner: string, fields: readonly SettingField[], locked: Record<string, string>) {
    const opened: Record<string, string> = {};
    for (const field of fields.filter(isSecret)) {
      const value = locked[field.key];
      if (value) opened[field.key] = this.box.open(value, place(storeId, owner, field.key));
    }
    return opened;
  }

  private async row(tx: StoreTx, owner: string) {
    const [row] = await tx.select().from(settings).where(eq(settings.owner, owner));
    return row;
  }
}

const only = (change: SettingChange, fields: readonly SettingField[], keep: (field: SettingField) => boolean) =>
  Object.fromEntries(Object.entries(change).filter(([key]) => fields.some((f) => f.key === key && keep(f))));

/**
 * A module's settings, as the store set them. A module reads its own:
 *
 *   const { firstNumber } = await this.settings.of(tx, 'sales');
 */
@Injectable()
export class ModuleSettings {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(SettingsStore) private readonly store: SettingsStore,
  ) {}

  /** Defaults filled in. */
  of(tx: StoreTx, moduleId: string): Promise<SettingValues> {
    return this.store.values(tx, moduleId, this.fieldsOf(moduleId));
  }

  view(staff: Staff, moduleId: string): Promise<SettingsView> {
    const fields = this.allowed(staff, moduleId);
    return this.db.inStore(staff.storeId, async (tx) => {
      await this.mustBeOn(tx, moduleId);
      return this.store.view(tx, moduleId, fields);
    });
  }

  async save(staff: Staff, moduleId: string, input: unknown): Promise<SettingsView> {
    const fields = this.allowed(staff, moduleId);
    const change = readChange(fields, input);
    await this.db.inStore(staff.storeId, async (tx) => {
      await this.mustBeOn(tx, moduleId);
      const subject = this.modules.get(moduleId)!.name.en;
      await this.store.write(tx, staff, moduleId, fields, change, { action: 'settings.changed', subject });
    });
    return this.view(staff, moduleId);
  }

  private fieldsOf(moduleId: string): SettingField[] {
    return this.modules.get(moduleId)?.settings?.fields ?? [];
  }

  /** A module without settings answers like one that is not there. */
  private allowed(staff: Staff, moduleId: string): SettingField[] {
    const declared = this.modules.get(moduleId)?.settings;
    if (!declared) throw new AppError(404, 'NO_SETTINGS', 'This app has no settings.');
    if (!can(staff.permissions, declared.permission ?? 'store.edit')) throw forbidden();
    return declared.fields;
  }

  private async mustBeOn(tx: StoreTx, moduleId: string): Promise<void> {
    const [row] = await tx
      .select({ enabled: storeModules.enabled })
      .from(storeModules)
      .where(and(eq(storeModules.module, moduleId), eq(storeModules.enabled, true)));
    if (!row) {
      const name = this.modules.get(moduleId)!.name.en;
      throw new AppError(403, 'APP_IS_OFF', `${name} is switched off in this store.`);
    }
  }
}

@ApiTags('Apps')
@Controller('stores/:storeId/apps/:id/settings')
export class SettingsController {
  constructor(@Inject(ModuleSettings) private readonly settings: ModuleSettings) {}

  @Get()
  @Endpoint({
    summary: "An app's settings in this store, and what each one is. Secrets only say whether they are set",
    // The app's own permission, `store.edit` unless it names another, is checked in ModuleSettings.
    access: 'store-member',
    risk: 'read',
    returns: settingsView,
  })
  read(@CurrentStaff() staff: Staff, @Param('id') id: string) {
    return this.settings.view(staff, id);
  }

  @Put()
  @Endpoint({
    summary: "Change an app's settings. Only the settings named change; null takes one back to its default",
    access: 'store-member',
    risk: 'change',
    body: z.record(z.string(), z.unknown()),
    returns: settingsView,
  })
  save(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('body') input: Record<string, unknown>) {
    return this.settings.save(staff, id, input);
  }
}
