import { Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Person, Shop, Staff } from '../access/callers.js';
import { CurrentShop, CurrentStaff, Endpoint, Input, SignedIn } from '../http/endpoint.js';
import { pageOf } from '../http/lists.js';
import { AREAS } from '../modules/module.js';
import {
  activityQuery,
  newStore,
  newWebsite,
  StoresService,
  storeChange,
  storeView,
  websiteView,
} from './stores.service.js';

const text = z.object({ en: z.string(), ar: z.string() });

@ApiTags('Stores')
@Controller()
export class StoresController {
  constructor(@Inject(StoresService) private readonly service: StoresService) {}

  @Get('me')
  @Endpoint({
    summary: 'The signed-in person, their stores, and what they may do in each',
    access: 'signed-in',
    returns: z.object({
      name: z.string(),
      email: z.string(),
      isPlatformAdmin: z.boolean(),
      /** Their WhatsApp number, for reports sent to them; null without one. */
      whatsapp: z.string().nullable(),
      stores: z.array(
        storeView.extend({
          role: z.string(),
          permissions: z.array(z.string()),
          modules: z.array(z.object({ id: z.string(), area: z.enum(AREAS) })),
        }),
      ),
    }),
  })
  async me(@SignedIn() person: Person) {
    return { ...person, whatsapp: await this.service.whatsappOf(person), stores: await this.service.mine(person) };
  }

  @Patch('me')
  @Endpoint({
    summary: 'Change your own WhatsApp number, where reports sent to you on WhatsApp go. Null takes it away',
    access: 'signed-in',
    peopleOnly: true,
    body: z.object({
      whatsapp: z
        .string()
        .transform((typed) => typed.replace(/[\s().-]/g, ''))
        .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Give the number with its country code, such as +971 50 123 4567'))
        .nullable(),
    }),
  })
  async changeMe(@SignedIn() person: Person, @Input('body') input: { whatsapp: string | null }) {
    await this.service.setWhatsapp(person, input.whatsapp);
  }

  @Post('stores')
  @Endpoint({ summary: 'Create a store', access: 'platform-admin', body: newStore, returns: storeView, status: 201 })
  create(@SignedIn() by: Person, @Input('body') input: z.output<typeof newStore>) {
    return this.service.create(by, input);
  }

  @Get('stores/:storeId')
  @Endpoint({ summary: 'A store and its settings', access: 'store-member', risk: 'read', returns: storeView })
  read(@CurrentStaff() staff: Staff) {
    return this.service.read(staff.storeId);
  }

  @Patch('stores/:storeId')
  @Endpoint({
    summary: "Change a store's settings",
    access: { permission: 'store.edit' },
    risk: 'change',
    body: storeChange,
    returns: storeView,
  })
  change(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof storeChange>) {
    return this.service.change(staff, input);
  }

  @Get('stores/:storeId/apps')
  @Endpoint({
    summary: 'Every app, and whether this store has it on',
    access: { permission: 'store.edit' },
    risk: 'read',
    returns: z.array(
      z.object({
        id: z.string(),
        name: text,
        summary: text,
        area: z.string(),
        requires: z.array(z.string()),
        enabled: z.boolean(),
        hasSettings: z.boolean(),
      }),
    ),
  })
  apps(@CurrentStaff() staff: Staff) {
    return this.service.apps(staff.storeId);
  }

  @Put('stores/:storeId/apps/:id')
  @Endpoint({
    summary: 'Switch an app on or off',
    access: { permission: 'store.edit' },
    risk: 'change',
    body: z.object({ enabled: z.boolean() }),
  })
  switchApp(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('body') input: { enabled: boolean }) {
    return this.service.switchApp(staff, id, input.enabled);
  }

  @Get('stores/:storeId/websites')
  @Endpoint({
    summary: "The store's websites",
    access: { permission: 'store.edit' },
    risk: 'read',
    returns: z.array(websiteView),
  })
  websites(@CurrentStaff() staff: Staff) {
    return this.service.websites(staff.storeId);
  }

  @Post('stores/:storeId/websites')
  @Endpoint({
    summary: 'Add a website. The answer has its key, which is never shown again',
    access: { permission: 'store.edit' },
    risk: 'change',
    peopleOnly: true,
    body: newWebsite,
    returns: websiteView.extend({ key: z.string() }),
    status: 201,
  })
  addWebsite(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newWebsite>) {
    return this.service.addWebsite(staff, input);
  }

  @Delete('stores/:storeId/websites/:id')
  @Endpoint({ summary: 'Remove a website and cancel its key', access: { permission: 'store.edit' }, risk: 'final' })
  removeWebsite(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeWebsite(staff, id);
  }

  @Get('stores/:storeId/activity')
  @Endpoint({
    summary: 'Who changed what, newest first',
    access: { permission: 'activity.view' },
    risk: 'read',
    query: activityQuery,
    returns: pageOf(
      z.object({
        id: z.string(),
        actorName: z.string(),
        byAgent: z.boolean(),
        action: z.string(),
        subject: z.string(),
        details: z.record(z.string(), z.unknown()),
        at: z.date(),
      }),
    ),
  })
  activity(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof activityQuery>) {
    return this.service.activity(staff.storeId, query);
  }

  @Get('shop')
  @Endpoint({
    summary: "The website's store: name, look, currency and languages",
    access: 'website',
    returns: storeView,
  })
  shop(@CurrentShop() shop: Shop) {
    return this.service.read(shop.storeId);
  }
}
