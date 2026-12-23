import { readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CORE_PERMISSIONS, PermissionCatalog } from '../access/permissions.js';
import { BUCKET_TEMPLATE, CONNECTOR_KINDS, type Connector, type ConnectorKind } from '../connectors/contracts.js';
import { checkFields } from '../settings/fields.js';
import type { BreakdownDefinition, FigureDefinition, FilterDefinition } from '../figures/figures.js';
import type { ReportDefinition } from '../figures/reports.js';
import { touchSubscriptions, type SummaryDefinition } from '../figures/summaries.js';
import type { Subscription } from '../events/events.js';
import type { ModuleDefinition } from './module.js';

/** The installed modules, each after the ones it requires. */
export class ModuleCatalog {
  readonly all: readonly ModuleDefinition[];
  readonly permissions: PermissionCatalog;
  private readonly byId: Map<string, ModuleDefinition>;
  private readonly byController = new Map<unknown, ModuleDefinition>();
  private readonly connectorsById = new Map<string, { connector: Connector; module: ModuleDefinition }>();
  private readonly templatesById = new Map<string, { template: Connector; module: ModuleDefinition }>();
  /** Every module's figures and breakdowns, by their full id (`sales.sales`), in the order the modules declare them. */
  readonly figures = new Map<string, { figure: FigureDefinition; module: ModuleDefinition }>();
  readonly breakdowns = new Map<string, { breakdown: BreakdownDefinition; module: ModuleDefinition }>();
  readonly filters = new Map<string, { filter: FilterDefinition; module: ModuleDefinition }>();
  readonly reports = new Map<string, { report: ReportDefinition; module: ModuleDefinition }>();
  /** Every module's summaries, by their full id (`sales.orders`). */
  readonly summaries = new Map<string, { summary: SummaryDefinition; module: ModuleDefinition }>();
  /** What marks summarised days as changed when an event says their records have changed. */
  readonly summaryTouches: Subscription[] = [];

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
      for (const template of module.templates ?? []) this.addTemplate(template, module);
      for (const figure of module.figures ?? [])
        this.figures.set(this.figureId('Figure', figure.id, module), { figure, module });
      for (const breakdown of module.breakdowns ?? [])
        this.breakdowns.set(this.figureId('Breakdown', breakdown.id, module), { breakdown, module });
      for (const filter of module.filters ?? []) {
        const full = `${module.id}.${filter.id}`;
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(filter.id))
          throw new Error(`Filter "${full}": use lower-case letters and dashes`);
        if (this.filters.has(full)) throw new Error(`Filter "${full}" is declared twice`);
        this.filters.set(full, { filter, module });
      }
      for (const summary of module.summaries ?? []) {
        const full = `${module.id}.${summary.id}`;
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(summary.id))
          throw new Error(`Summary "${full}": use lower-case letters and dashes`);
        if (this.summaries.has(full)) throw new Error(`Summary "${full}" is declared twice`);
        this.summaries.set(full, { summary, module });
        this.summaryTouches.push(...touchSubscriptions(full, summary));
      }
    }
    for (const module of modules) {
      for (const report of module.reports ?? []) {
        const full = `${module.id}.${report.id}`;
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(report.id))
          throw new Error(`Report "${full}": use lower-case letters and dashes`);
        if (this.reports.has(full)) throw new Error(`Report "${full}" is declared twice`);
        if (report.groups.length === 0 || report.measures.length === 0) {
          throw new Error(`Report "${full}" needs at least one group and one number`);
        }
        this.reports.set(full, { report, module });
      }
    }
    // A figure may take another module's filter, but only one that is there.
    for (const [id, each] of [...this.figures, ...this.breakdowns, ...this.reports]) {
      const taken =
        'figure' in each ? each.figure.filters : 'breakdown' in each ? each.breakdown.filters : each.report.filters;
      const missing = (taken ?? []).find((filter) => !this.filters.has(filter));
      if (missing) throw new Error(`"${id}" takes the filter "${missing}", which no installed module declares`);
    }
    // A report says which figures and breakdowns it is the detail of; each must be there.
    for (const [id, { report }] of this.reports) {
      for (const figure of report.measures.flatMap((measure) => (measure.figure ? [measure.figure] : []))) {
        if (!this.figures.has(figure))
          throw new Error(`Report "${id}" names the figure "${figure}", which is not there`);
      }
      for (const breakdown of report.groups.flatMap((group) => (group.breakdown ? [group.breakdown] : []))) {
        if (!this.breakdowns.has(breakdown)) {
          throw new Error(`Report "${id}" names the breakdown "${breakdown}", which is not there`);
        }
      }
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

  /** A template a store makes its own services from. */
  template(id: string): { template: Connector; module: ModuleDefinition } | undefined {
    return this.templatesById.get(id);
  }

  templatesOf(kind: ConnectorKind): { template: Connector; module: ModuleDefinition }[] {
    return [...this.templatesById.values()].filter((each) => each.template.kind === kind);
  }

  private addConnector(connector: Connector, module: ModuleDefinition): void {
    const where = this.checkService('Service', connector, module);
    if (connector.kind === 'storage') throw new Error(`${where}: only the platform offers storage`);
    if (this.connectorsById.has(connector.id)) throw new Error(`${where}: another module has a service with this id`);
    this.connectorsById.set(connector.id, { connector, module });
  }

  private addTemplate(template: Connector, module: ModuleDefinition): void {
    const where = this.checkService('Template', template, module);
    if (template.id === BUCKET_TEMPLATE) throw new Error(`${where}: this id is the platform's own`);
    // Where a store keeps its files is the platform's: an app that could be switched off would take them away.
    if (template.kind === 'storage') throw new Error(`${where}: only the platform offers storage`);
    if (this.templatesById.has(template.id)) throw new Error(`${where}: another module has a template with this id`);
    this.templatesById.set(template.id, { template, module });
  }

  private figureId(what: string, id: string, module: ModuleDefinition): string {
    const full = `${module.id}.${id}`;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(id)) throw new Error(`${what} "${full}": use lower-case letters and dashes`);
    if (this.figures.has(full) || this.breakdowns.has(full)) throw new Error(`${what} "${full}" is declared twice`);
    return full;
  }

  private checkService(what: string, connector: Connector, module: ModuleDefinition): string {
    const where = `${what} "${connector.id}" of module "${module.id}"`;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(connector.id)) throw new Error(`${where}: use lower-case letters and dashes`);
    // A store's own services are called own-<id>.
    if (connector.id.startsWith('own-')) throw new Error(`${where}: ids starting with own- are taken`);
    if (!CONNECTOR_KINDS.includes(connector.kind))
      throw new Error(`${where}: "${connector.kind as string}" is no kind`);
    checkFields(where, connector.settings ?? []);
    return where;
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
