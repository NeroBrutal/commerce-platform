import { Controller, Get, Inject, Injectable, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Person } from '../access/callers.js';
import { audit, changes } from '../audit/audit.js';
import { hexColor } from '../config.js';
import { Database } from '../db/database.js';
import { platformSettings } from '../db/schema.js';
import { Endpoint, Input, SignedIn } from '../http/endpoint.js';

/** The platform's own name and look. Nothing in the code names the product: every screen reads it from here. */
export const branding = z.object({
  brandName: z.string().trim().min(1).max(60),
  brandColor: hexColor,
  logoUrl: z.url({ protocol: /^https$/, error: 'Use an https address' }).nullable(),
  supportEmail: z.email().nullable(),
});
const brandingChange = branding.partial();

@Injectable()
export class BrandingService {
  constructor(@Inject(Database) private readonly db: Database) {}

  read() {
    return this.db.shared(async (tx) => {
      const [row] = await tx.select().from(platformSettings);
      if (!row) throw new Error('The platform is not set up yet: run the setup command');
      return row;
    });
  }

  change(by: Person, input: z.output<typeof brandingChange>) {
    return this.db.shared(async (tx) => {
      const [before] = await tx.select().from(platformSettings).for('update');
      const [after] = await tx
        .update(platformSettings)
        .set({ ...input, updatedAt: new Date() })
        .returning();
      await audit(tx, by, {
        storeId: null,
        action: 'platform.changed',
        subject: after!.brandName,
        details: changes(before!, input),
      });
      return after!;
    });
  }
}

@ApiTags('Platform')
@Controller()
export class BrandingController {
  constructor(@Inject(BrandingService) private readonly service: BrandingService) {}

  @Get('branding')
  @Endpoint({ summary: "The platform's name, colour and logo", access: 'public', returns: branding })
  read() {
    return this.service.read();
  }

  @Patch('platform/branding')
  @Endpoint({
    summary: "Change the platform's name, colour or logo",
    access: 'platform-admin',
    body: brandingChange,
    returns: branding,
  })
  change(@SignedIn() by: Person, @Input('body') input: z.output<typeof brandingChange>) {
    return this.service.change(by, input);
  }
}
