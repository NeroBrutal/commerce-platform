import {
  actionInput,
  actionName,
  ActionCatalog,
  AGENT_KEY,
  allowedToAgents,
  defineModule,
  Endpoint,
  makeAgentKey,
  ModuleCatalog,
  type EndpointOptions,
} from '@commerce/core';
import { Controller, Delete, Get, Patch, Post } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

type Route = (path?: string) => MethodDecorator;

/** A controller made the way Nest's decorators make one, without decorator syntax. */
function controller(path: string, methods: Record<string, [Route, string, EndpointOptions]>) {
  class Made {}
  const prototype = Made.prototype as Record<string, unknown>;
  for (const [name, [route, subpath, options]] of Object.entries(methods)) {
    prototype[name] = function () {};
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name)!;
    route(subpath)(prototype, name, descriptor);
    Endpoint(options)(prototype, name, descriptor);
  }
  Controller(path)(Made);
  return Made;
}

const VIEW = { permission: 'things.view' };
const EDIT = { permission: 'things.edit' };
const thing = z.object({ name: z.string().min(1), note: z.string().optional() });
const things = controller('stores/:storeId/things', {
  list: [
    Get,
    '',
    { summary: 'Things', access: VIEW, risk: 'read', query: z.object({ search: z.string().optional() }) },
  ],
  add: [Post, '', { summary: 'Add a thing', access: EDIT, risk: 'change', body: thing }],
  rename: [Patch, ':id', { summary: 'Rename a thing', access: EDIT, risk: 'change', body: thing.partial() }],
  sell: [Post, ':id/sell', { summary: 'Sell a thing', access: EDIT, risk: 'money' }],
  remove: [Delete, ':id', { summary: 'Remove a thing', access: EDIT, risk: 'final' }],
  share: [Post, ':id/link', { summary: 'A link to a thing', access: EDIT, risk: 'change', peopleOnly: true }],
  open: [Get, 'open', { summary: 'For anyone', access: 'public' }],
});
const modules = new ModuleCatalog([
  defineModule({
    id: 'things',
    name: { en: 'Things', ar: 'أشياء' },
    summary: { en: 'Things', ar: 'أشياء' },
    area: 'tools',
    controllers: [things],
  }),
]);

describe('actions', () => {
  const catalog = new ActionCatalog([things], modules);

  it('are the staff endpoints, named from their method and address', () => {
    expect(catalog.all.map((action) => action.name)).toEqual([
      'delete_things_by_id',
      'get_things',
      'patch_things_by_id',
      'post_things',
      'post_things_by_id_link',
      'post_things_by_id_sell',
    ]);
    expect(catalog.named('patch_things_by_id')).toMatchObject({
      method: 'PATCH',
      path: 'stores/:storeId/things/:id',
      params: ['id'],
      permission: 'things.edit',
      module: 'things',
    });
    expect(actionName('GET', 'stores/:storeId')).toBe('get_store');
    expect(actionName('POST', 'stores/:storeId/connectors/:id/test-step')).toBe('post_connectors_by_id_test_step');
    expect(actionName('DELETE', 'stores/:storeId/members/:userId')).toBe('delete_members_by_user_id');
  });

  it('stop the start when a staff endpoint has no risk mark', () => {
    const unmarked = controller('stores/:storeId/odd', { look: [Get, '', { summary: 'Look', access: VIEW }] });
    expect(() => new ActionCatalog([unmarked], modules)).toThrow('no risk mark');
    const outside = controller('elsewhere', { look: [Get, '', { summary: 'Look', access: VIEW, risk: 'read' }] });
    expect(() => new ActionCatalog([outside], modules)).toThrow('outside stores/:storeId');
    expect(() => new ActionCatalog([things, things], modules)).toThrow('Two endpoints');
  });

  it('take what the endpoint takes: the address’s blanks, the query and the body', () => {
    expect(actionInput(catalog.named('post_things')!)).toMatchObject({
      type: 'object',
      properties: { body: { type: 'object', required: ['name'] } },
      required: ['body'],
      additionalProperties: false,
    });
    // Every field of a change is optional, so the body may be left out.
    expect(actionInput(catalog.named('patch_things_by_id')!)).toMatchObject({ required: ['id'] });
    expect(actionInput(catalog.named('get_things')!)).toMatchObject({
      properties: { query: { properties: { search: { type: 'string' } } } },
      required: [],
    });
  });

  it('go to agents only within their role, in apps that are on, and never when a person is needed', () => {
    const allowed = (permissions: string[], on = ['things']) =>
      catalog.all.filter((action) => allowedToAgents(action, permissions, new Set(on))).map((action) => action.name);
    expect(allowed(['*'])).toEqual(['get_things', 'patch_things_by_id', 'post_things']);
    expect(allowed(['things.view'])).toEqual(['get_things']);
    expect(allowed(['*'], [])).toEqual([]);
  });
});

describe('agent keys', () => {
  it('are long, random and recognisable', () => {
    const key = makeAgentKey();
    expect(key).toMatch(AGENT_KEY);
    expect(makeAgentKey()).not.toBe(key);
  });
});
