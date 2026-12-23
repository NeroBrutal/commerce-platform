import { fileURLToPath } from 'node:url';
import { Database, Endpoint, PlatformModule, type CoreParts } from '@commerce/core';
import { Controller, Get, Inject, Module, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import helmet from 'helmet';
import { z } from 'zod';

@Controller()
class HealthController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('health')
  @Endpoint({
    summary: 'Running, and able to reach its database',
    access: 'public',
    returns: z.object({ ok: z.boolean() }),
  })
  async health() {
    await this.db.shared((tx) => tx.execute(sql`select 1`));
    return { ok: true };
  }
}

export interface AppOptions {
  docs?: boolean;
  quiet?: boolean;
}

export async function createApp(parts: CoreParts, options: AppOptions = {}): Promise<NestExpressApplication> {
  @Module({ imports: [PlatformModule.with(parts)], controllers: [HealthController] })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // A wrong start is thrown to whoever starts it, so it is reported once and ends the process cleanly.
    abortOnError: false,
    logger: options.quiet ? ['error', 'fatal'] : ['log', 'warn', 'error', 'fatal'],
  });
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.useBodyParser('json', { limit: '256kb' });
  app.useStaticAssets(fileURLToPath(new URL('../assets', import.meta.url)), {
    prefix: '/assets',
    maxAge: '1h',
    setHeaders: (response) => {
      // An SVG opened on its own is a document: this stops it running anything.
      response.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    },
  });
  app.setGlobalPrefix('v1', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      // Apps that sign in to a store look for these at the API's root (OAuth, agents/sign-in.controller.ts).
      { path: '.well-known/{*rest}', method: RequestMethod.GET },
      { path: 'oauth/{*rest}', method: RequestMethod.ALL },
    ],
  });
  app.enableShutdownHooks();

  if (options.docs) {
    const config = new DocumentBuilder()
      .setTitle('API')
      .setDescription('Staff endpoints take a bearer token. Website endpoints take the website’s key.')
      .setVersion('1')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Website-Key' }, 'website-key')
      .build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config));
  }
  return app;
}
