import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREAS, loadModules } from '@commerce/core';
import { describe, expect, it } from 'vitest';
import { areas } from '../../apps/dashboard/src/app/text.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'modules');
const { all } = await loadModules(join(folder, 'dist'));

const filesOf = (path: string): string[] =>
  readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));

const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((match) => match[1]!);

describe.each(all.map((module) => [module.id, module] as const))('the module %s', (id, module) => {
  const files = filesOf(join(folder, id));

  it("uses only its own files and other modules' public.ts, from modules it requires", () => {
    for (const file of files) {
      for (const from of importsOf(file).filter((path) => path.startsWith('.'))) {
        const [owner, ...inside] = relative(folder, resolve(dirname(file), from)).split('/');
        if (owner === id) continue;
        expect(module.requires ?? [], `${relative(root, file)} uses ${owner}`).toContain(owner);
        expect(inside.join('/'), `${relative(root, file)} reaches inside ${owner}`).toBe('public.js');
      }
    }
  });

  it('keeps the server out of the browser', () => {
    for (const file of files.filter((each) => each.includes('/dashboard/'))) {
      for (const from of importsOf(file)) {
        expect(from, relative(root, file)).not.toMatch(/@commerce\/core|@nestjs|drizzle|\/server\//);
      }
    }
  });

  it('says what it is in both languages, and names its permissions after an area of its own', () => {
    for (const text of [module.name, module.summary, ...(module.permissions ?? []).map((each) => each.label)]) {
      expect(text.en).not.toBe('');
      expect(text.ar).not.toBe('');
    }
    for (const permission of module.permissions ?? []) expect(permission.id).toMatch(/^[a-z][a-z0-9-]*\.[a-z_]+$/);
  });
});

describe('the platform', () => {
  it('has a menu heading for every business area', () => {
    expect(Object.keys(areas)).toEqual([...AREAS]);
  });

  it('declares who may use it on every route', () => {
    const files = [join(root, 'packages/core/src'), join(root, 'apps/api/src'), folder].flatMap(filesOf);
    for (const file of files.filter((each) => !each.includes('/dist/'))) {
      const source = readFileSync(file, 'utf8');
      const routes = source.match(/^ {2}@(Get|Post|Put|Patch|Delete)\(/gm)?.length ?? 0;
      const declared = source.match(/^ {2}@Endpoint\(/gm)?.length ?? 0;
      expect(declared, relative(root, file)).toBe(routes);
    }
  });
});
