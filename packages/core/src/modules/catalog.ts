import { readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CORE_PERMISSIONS, PermissionCatalog } from '../access/permissions.js';
import { CONNECTOR_KINDS, type Connector, type ConnectorKind } from '../connectors/contracts.js';
import { checkFields } from '../settings/fields.js';
import type { ModuleDefinition } from './module.js';

/** The installed modules, each after the ones it requires. */
export class ModuleCatalog {
  readonly all: readonly ModuleDefinition[];
  readonly permissions: PermissionCatalog;
  private readonly byId: Map<string, ModuleDefinition>;
  private readonly byController = new Map<unknown, ModuleDefinition>();
  private readonly connectorsById = new Map<string, { connector: Connector; module: ModuleDefinition }>();

  constructor(modules: readonly ModuleDefinition[]) {
    this.byId = new Map(modules.map((module) => [module.id, module]));
    if (this.byId.size !== modules.length) throw new Error('Two modules have the same id');
    this.all = this.sorted(modules);
    this.permissions = new PermissionCatalog([
      ...CORE_PERMISSIONS,
      ...this.all.flatMap((module) => module.permissions ?? []),
    ]);
    for (const module of modules) {
      for (const controller of module.controllers ?? []) this.byController.set(controller, module);
      if (module.settings) checkFields(`module "${module.id}"`, module.settings.fields);
      for (const connector of module.connectors ?? []) this.addConnector(connector, module);
    }
  }

  /** An outside service, and the module that brings it. */
  connector(id: string): { connector: Connector; module: ModuleDefinition } | undefined {
    return this.connectorsById.get(id);
  }

  /** Every installed service of one kind, by name. */
  connectorsOf(kind: ConnectorKind): { connector: Connector; module: ModuleDefinition }[] {
    return [...this.connectorsById.values()]
      .filter((each) => each.connector.kind === kind)
      .sort((a, b) => a.connector.name.en.localeCompare(b.connector.name.en));
  }

  private addConnector(connector: Connector, module: ModuleDefinition): void {
    const where = `Service "${connector.id}" of module "${module.id}"`;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(connector.id)) throw new Error(`${where}: use lower-case letters and dashes`);
    if (this.connectorsById.has(connector.id)) throw new Error(`${where}: another module has a service with this id`);
    if (!CONNECTOR_KINDS.includes(connector.kind))
      throw new Error(`${where}: "${connector.kind as string}" is no kind`);
    checkFields(where, connector.settings ?? []);
    this.connectorsById.set(connector.id, { connector, module });
  }

  get(id: string): ModuleDefinition | undefined {
    return this.byId.get(id);
  }

  /** The module an endpoint's class belongs to; undefined for the platform's own. */
  owning(controller: unknown): ModuleDefinition | undefined {
    return this.byController.get(controller);
  }

  /** The module and everything it requires, the required ones first. */
  withRequired(id: string): string[] {
    const wanted = new Set<string>();
    const add = (each: string) => {
      this.byId.get(each)?.requires?.forEach(add);
      wanted.add(each);
    };
    add(id);
    return [...wanted];
  }

  /** The modules that stop working without this one. */
  requiring(id: string): string[] {
    return this.all.filter((m) => m.id !== id && this.withRequired(m.id).includes(id)).map((m) => m.id);
  }

  private sorted(modules: readonly ModuleDefinition[]): ModuleDefinition[] {
    const done: ModuleDefinition[] = [];
    const visit = (module: ModuleDefinition, path: string[]) => {
      if (done.includes(module)) return;
      if (path.includes(module.id)) throw new Error(`Modules require each other: ${[...path, module.id].join(' > ')}`);
      for (const id of module.requires ?? []) {
        const required = this.byId.get(id);
        if (!required) throw new Error(`Module "${module.id}" requires "${id}", which is not installed`);
        visit(required, [...path, module.id]);
      }
      done.push(module);
    };
    [...modules].sort((a, b) => a.id.localeCompare(b.id)).forEach((module) => visit(module, []));
    return done;
  }
}

/** Finds every module in a folder of built modules: each sub-folder with a module.js is one. */
export async function loadModules(builtFolder: string): Promise<ModuleCatalog> {
  const entries = await readdir(builtFolder, { withFileTypes: true });
  const modules: ModuleDefinition[] = [];
  for (const entry of entries) {
    const file = join(builtFolder, entry.name, 'module.js');
    if (!entry.isDirectory() || !existsSync(file)) continue;
    const { default: definition } = (await import(pathToFileURL(file).href)) as { default?: ModuleDefinition };
    if (definition?.id !== entry.name) {
      throw new Error(`modules/${entry.name}/module.ts must export default a module whose id is "${entry.name}"`);
    }
    modules.push(definition);
  }
  return new ModuleCatalog(modules);
}
