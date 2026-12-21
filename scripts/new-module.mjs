// npm run new:module -- loyalty ["Loyalty"] ["الولاء"]
// Makes a working module: a table, endpoints, permissions and a screen, in both languages.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [id = '', givenName, givenArabic] = process.argv.slice(2);
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id) || id.length > 30) {
  stop(
    'Give the module a name in lower-case letters, digits and dashes:  npm run new:module -- loyalty "Loyalty" "الولاء"',
  );
}
if (id === 'dist') stop('"dist" is where modules are built. Choose another name.');
const folder = join(dirname(fileURLToPath(import.meta.url)), '..', 'modules', id);
if (existsSync(folder)) stop(`modules/${id} already exists.`);

const Pascal = id.replace(/(^|-)([a-z0-9])/g, (_, __, letter) => letter.toUpperCase());
const camel = Pascal[0].toLowerCase() + Pascal.slice(1);
const table = `${id.replaceAll('-', '_')}_items`;
const quote = (text) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
const en = quote(givenName ?? id[0].toUpperCase() + id.slice(1).replaceAll('-', ' '));
const ar = quote(givenArabic ?? givenName ?? id[0].toUpperCase() + id.slice(1).replaceAll('-', ' '));

const files = {
  'module.ts': `import { defineModule } from '@commerce/core';
import { ${Pascal}Controller, ${Pascal}Service } from './server/items.js';

export default defineModule({
  id: '${id}',
  name: { en: ${en}, ar: ${ar} },
  summary: { en: 'What this app does, in one line.', ar: 'ما يفعله هذا التطبيق في سطر واحد.' },
  area: 'tools',
  permissions: [
    { id: '${id}.view', label: { en: ${quote(`See ${id}`)}, ar: ${quote(`عرض ${id}`)} } },
    { id: '${id}.edit', label: { en: ${quote(`Change ${id}`)}, ar: ${quote(`تعديل ${id}`)} } },
  ],
  // The store sets these under Apps; the dashboard makes the form. Read them with ModuleSettings (server/items.ts).
  settings: {
    fields: [
      {
        key: 'maxItems',
        kind: 'number',
        whole: true,
        min: 1,
        max: 100000,
        default: 1000,
        label: { en: 'Most items', ar: 'الحد الأقصى للعناصر' },
        hint: { en: 'Adding stops at this many.', ar: 'تتوقف الإضافة عند هذا العدد.' },
      },
    ],
  },
  controllers: [${Pascal}Controller],
  providers: [${Pascal}Service],
});
`,
  'public.ts': `// What other modules may use. Nothing else in this folder is theirs to import.
export {};
`,
  'migrations/001_items.sql': `CREATE TABLE ${table} (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  store_id uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id)
);
`,
  'server/tables.ts': `import { createdAt, id, storeId } from '@commerce/core';
import { pgTable, text } from 'drizzle-orm/pg-core';

export const ${camel}Items = pgTable('${table}', {
  id: id(),
  storeId: storeId(),
  name: text().notNull(),
  createdAt: createdAt(),
});
`,
  'server/items.ts': `import {
  audit,
  conflict,
  contains,
  CurrentStaff,
  Database,
  Endpoint,
  Input,
  listQuery,
  ModuleSettings,
  page,
  pageOf,
  type ListQuery,
  type Staff,
} from '@commerce/core';
import { Controller, Get, Inject, Injectable, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, count, desc, ilike, lt } from 'drizzle-orm';
import { z } from 'zod';
import { ${camel}Items } from './tables.js';

const itemInput = z.object({ name: z.string().trim().min(1).max(120) });
const itemView = itemInput.extend({ id: z.string(), createdAt: z.date() });

@Injectable()
export class ${Pascal}Service {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleSettings) private readonly settings: ModuleSettings,
  ) {}

  list(storeId: string, { search, limit, after }: ListQuery) {
    return this.db.inStore(storeId, async (tx) => {
      const rows = await tx
        .select()
        .from(${camel}Items)
        .where(
          and(
            search ? ilike(${camel}Items.name, contains(search)) : undefined,
            after ? lt(${camel}Items.id, after) : undefined,
          ),
        )
        .orderBy(desc(${camel}Items.id))
        .limit(limit + 1);
      return page(rows, limit);
    });
  }

  add(by: Staff, input: z.output<typeof itemInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { maxItems } = await this.settings.of(tx, '${id}');
      const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(${camel}Items);
      if (total >= Number(maxItems)) throw conflict('TOO_MANY_ITEMS', \`This store already has \${total} items.\`);
      const [item] = await tx
        .insert(${camel}Items)
        .values({ ...input, storeId: by.storeId })
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: '${id}.added', subject: item!.name });
      return item!;
    });
  }
}

@ApiTags(${en})
@Controller('stores/:storeId/${id}')
export class ${Pascal}Controller {
  constructor(@Inject(${Pascal}Service) private readonly service: ${Pascal}Service) {}

  @Get()
  @Endpoint({
    summary: 'Items, newest first',
    access: { permission: '${id}.view' },
    risk: 'read',
    query: listQuery,
    returns: pageOf(itemView),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: ListQuery) {
    return this.service.list(staff.storeId, query);
  }

  @Post()
  @Endpoint({
    summary: 'Add an item',
    access: { permission: '${id}.edit' },
    risk: 'change',
    body: itemInput,
    returns: itemView,
    status: 201,
  })
  add(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof itemInput>) {
    return this.service.add(staff, input);
  }
}
`,
  'dashboard/index.tsx': `import {
  api,
  Button,
  defineDashboard,
  Dialog,
  Empty,
  Field,
  Form,
  List,
  Page,
  Panel,
  queryOf,
  SearchBox,
  useDashboard,
  useList,
  type Text,
} from '@commerce/ui';
import { Plus, Shapes } from 'lucide-react';
import { useState } from 'react';

interface Item {
  id: string;
  name: string;
  createdAt: string;
}

const text = {
  title: { en: ${en}, ar: ${ar} },
  add: { en: 'Add', ar: 'إضافة' },
  added: { en: 'Added', ar: 'تمت الإضافة' },
  name: { en: 'Name', ar: 'الاسم' },
  date: { en: 'Added on', ar: 'تاريخ الإضافة' },
  search: { en: 'Search', ar: 'بحث' },
  none: { en: 'Nothing here yet', ar: 'لا يوجد شيء بعد' },
  noMatch: { en: 'Nothing matches', ar: 'لا توجد نتائج مطابقة' },
} satisfies Record<string, Text>;

function ${Pascal}() {
  const { say, date, at, can, go, query, notify } = useDashboard();
  const search = query.get('search') ?? '';
  const items = useList<Item>(at(\`/${id}\${queryOf({ search })}\`));
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');

  const save = async () => {
    await api('POST', at('/${id}'), { name });
    setAdding(false);
    setName('');
    items.reload();
    notify(say(text.added));
  };

  return (
    <Page
      title={say(text.title)}
      actions={
        can('${id}.edit') ? (
          <Button look="main" onClick={() => setAdding(true)}>
            <Plus aria-hidden size={16} />
            {say(text.add)}
          </Button>
        ) : undefined
      }
    >
      <Panel>
        <div className="toolbar">
          <SearchBox
            label={say(text.search)}
            value={search}
            onChange={(value) => go(\`/${id}\${queryOf({ search: value })}\`, { replace: true })}
          />
        </div>
        <List
          label={say(text.title)}
          from={items}
          columns={[
            { label: say(text.name), show: (item) => <strong>{item.name}</strong> },
            { label: say(text.date), end: true, show: (item) => date(item.createdAt) },
          ]}
          empty={<Empty title={say(search ? text.noMatch : text.none)} />}
        />
      </Panel>
      {adding ? (
        <Dialog title={say(text.add)} onClose={() => setAdding(false)}>
          <Form save={save} saveLabel={say(text.add)} onCancel={() => setAdding(false)}>
            {(errors) => (
              <Field label={say(text.name)} error={errors['name']}>
                {(props) => (
                  <input {...props} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
                )}
              </Field>
            )}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}

export default defineDashboard({
  screens: [{ path: '/${id}', label: text.title, icon: Shapes, permission: '${id}.view', component: ${Pascal} }],
  activity: { '${id}.added': { en: 'added', ar: 'أضاف' } },
});
`,
};

for (const [name, content] of Object.entries(files)) {
  const file = join(folder, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}
execFileSync('npx', ['prettier', '--log-level', 'warn', '--write', folder], { stdio: 'inherit' });
console.log(`Made modules/${id}.

  1. Run ./setup to create its table and start it.
  2. Switch it on under Apps in the dashboard.
  3. Change its icon, area and texts in module.ts and dashboard/index.tsx.${givenArabic ? '' : '\n     The Arabic name is still a copy of the English one.'}`);
