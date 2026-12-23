import { randomUUID } from 'node:crypto';
import { Module, type DynamicModule, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { acting } from './access/acting.js';
import { AccessGuard } from './access/access.guard.js';
import { ActionCatalog } from './agents/actions.js';
import { AgentCalls, AgentCallsController } from './agents/agent-calls.js';
import { AgentKeys, AgentKeysController } from './agents/agent-keys.js';
import { AgentRequests, AgentRequestsController } from './agents/agent-requests.js';
import { McpController } from './agents/mcp.js';
import { AgentSignIn } from './agents/sign-in.js';
import { SignInController, SignInPageController } from './agents/sign-in.controller.js';
import { BrandingController, BrandingService } from './branding/branding.js';
import { Connectors, ConnectorsController } from './connectors/connectors.js';
import { Database } from './db/database.js';
import { Dashboards, DashboardsController } from './figures/dashboards.js';
import { Figures, FiguresController } from './figures/figures.service.js';
import { ReportSchedules, ReportSchedulesController } from './figures/report-schedules.js';
import { Reports, ReportsController } from './figures/reports.js';
import { MediaController, MediaLibrary } from './files/media-library.js';
import { Pictures, PicturesController } from './files/pictures.js';
import { Storage } from './files/storage.js';
import { StoreStorage, StoreStorageController } from './files/store-storage.js';
import { ErrorFilter } from './http/error.filter.js';
import { InputInterceptor } from './http/input.interceptor.js';
import { OutsideCalls } from './http/outside-calls.js';
import { PublicAddress } from './http/public-address.js';
import { Accounts } from './identity/accounts.js';
import { TokenVerifier } from './identity/token-verifier.js';
import { ModuleCatalog } from './modules/catalog.js';
import { SecretBox } from './secrets.js';
import { ModuleSettings, SettingsController, SettingsStore } from './settings/settings.js';
import { StoresController } from './stores/stores.controller.js';
import { StoresService } from './stores/stores.service.js';
import { TeamController, TeamService } from './team/team.js';

export interface CoreParts {
  db: Database;
  tokens: TokenVerifier;
  accounts: Accounts;
  modules: ModuleCatalog;
  secrets: SecretBox;
  address: PublicAddress;
  /** Calls to the addresses stores and developers give, such as their own services. */
  outside: OutsideCalls;
  /** Files, in a bucket: modules use this and never a storage SDK. */
  storage: Storage;
}

/** The platform with its installed modules. Every endpoint passes the same gate, checks and error answers. */
@Module({})
export class PlatformModule implements NestModule {
  static with(parts: CoreParts): DynamicModule {
    const controllers = [
      BrandingController,
      StoresController,
      TeamController,
      SettingsController,
      ConnectorsController,
      AgentKeysController,
      AgentRequestsController,
      AgentCallsController,
      McpController,
      SignInController,
      SignInPageController,
      PicturesController,
      MediaController,
      StoreStorageController,
      FiguresController,
      DashboardsController,
      ReportsController,
      ReportSchedulesController,
      ...parts.modules.all.flatMap((module) => module.controllers ?? []),
    ];
    return {
      module: PlatformModule,
      controllers,
      providers: [
        { provide: Database, useValue: parts.db },
        { provide: TokenVerifier, useValue: parts.tokens },
        { provide: Accounts, useValue: parts.accounts },
        { provide: ModuleCatalog, useValue: parts.modules },
        { provide: SecretBox, useValue: parts.secrets },
        { provide: PublicAddress, useValue: parts.address },
        { provide: OutsideCalls, useValue: parts.outside },
        { provide: Storage, useValue: parts.storage },
        // Read here, so a staff endpoint without a risk mark stops the start.
        { provide: ActionCatalog, useValue: new ActionCatalog(controllers, parts.modules) },
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_INTERCEPTOR, useClass: InputInterceptor },
        { provide: APP_FILTER, useClass: ErrorFilter },
        BrandingService,
        StoresService,
        TeamService,
        SettingsStore,
        ModuleSettings,
        Connectors,
        AgentKeys,
        AgentRequests,
        AgentCalls,
        AgentSignIn,
        StoreStorage,
        Pictures,
        MediaLibrary,
        Figures,
        Dashboards,
        Reports,
        ReportSchedules,
        ...parts.modules.all.flatMap((module) => module.providers ?? []),
      ],
      exports: [
        Database,
        StoresService,
        ModuleSettings,
        Connectors,
        ActionCatalog,
        Storage,
        StoreStorage,
        Pictures,
        MediaLibrary,
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((request: Request & { requestId: string }, response: Response, next: NextFunction) => {
        request.requestId = randomUUID();
        response.setHeader('x-request-id', request.requestId);
        // Everything the request does from here runs with it: the gate fills in who it acts for.
        acting.run({}, next);
      })
      .forRoutes('{*path}');
  }
}
