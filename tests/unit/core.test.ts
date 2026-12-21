import { randomBytes } from 'node:crypto';
import { can, canGive, defineModule, ModuleCatalog, readConfig, SecretBox } from '@commerce/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const module = (id: string, requires: string[] = []) =>
  defineModule({ id, requires, name: { en: id, ar: id }, summary: { en: id, ar: id }, area: 'tools' });

describe('permissions', () => {
  it('let an owner do everything and others only what they hold', () => {
    expect(can(['*'], 'orders.edit')).toBe(true);
    expect(can(['orders.view'], 'orders.edit')).toBe(false);
  });
  it('can only be handed out by someone who holds them', () => {
    expect(canGive(['orders.view'], ['orders.view'])).toBe(true);
    expect(canGive(['orders.view'], ['orders.view', 'orders.edit'])).toBe(false);
    expect(canGive(['orders.view'], ['*'])).toBe(false);
  });
});

describe('modules', () => {
  const catalog = new ModuleCatalog([
    module('sales', ['catalog', 'customers']),
    module('catalog'),
    module('customers'),
  ]);
  it('come after what they require', () => {
    expect(catalog.all.map((each) => each.id)).toEqual(['catalog', 'customers', 'sales']);
    expect(catalog.withRequired('sales')).toEqual(['catalog', 'customers', 'sales']);
    expect(catalog.requiring('catalog')).toEqual(['sales']);
  });
  it('are refused when one is missing or two need each other', () => {
    expect(() => new ModuleCatalog([module('a', ['b'])])).toThrow('not installed');
    expect(() => new ModuleCatalog([module('a', ['b']), module('b', ['a'])])).toThrow('require each other');
  });
});

describe('saved secrets', () => {
  const box = new SecretBox(randomBytes(32).toString('base64'));
  it('open only where they were saved, unchanged, with the same key', () => {
    const locked = box.lock('sk-test', 'store-a/ai');
    expect(locked).not.toContain('sk-test');
    expect(box.open(locked, 'store-a/ai')).toBe('sk-test');
    expect(() => box.open(locked, 'store-b/ai')).toThrow();
    expect(() => new SecretBox(randomBytes(32).toString('base64')).open(locked, 'store-a/ai')).toThrow();
  });
});

describe('settings', () => {
  it('are all listed when missing, without showing any value', () => {
    const schema = z.object({ ONE: z.string(), TWO: z.string().min(16) });
    expect(() => readConfig(schema, { ONE: '', TWO: 'short-secret' })).toThrow(/ONE[\s\S]*TWO/);
    try {
      readConfig(schema, { TWO: 'short-secret' });
    } catch (error) {
      expect((error as Error).message).not.toContain('short-secret');
    }
  });
});
