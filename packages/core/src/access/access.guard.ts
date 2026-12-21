import { createHash } from 'node:crypto';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Database } from '../db/database.js';
import { memberships, roles, storeModules, websites } from '../db/schema.js';
import { forbidden, notFound, signInNeeded, AppError } from '../errors.js';
import { ENDPOINT, type CommerceRequest, type EndpointOptions } from '../http/endpoint.js';
import { TokenVerifier } from '../identity/token-verifier.js';
import { ModuleCatalog } from '../modules/catalog.js';
import type { Person, Shop, Staff } from './callers.js';
import { can } from './permissions.js';

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** The one gate in front of every endpoint. An endpoint that does not say who may call it answers nobody. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Database) private readonly db: Database,
    @Inject(TokenVerifier) private readonly tokens: TokenVerifier,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const endpoint = this.reflector.get<EndpointOptions | undefined>(ENDPOINT, context.getHandler());
    if (!endpoint) throw new Error(`${context.getHandler().name} has no @Endpoint`);
    const request = context.switchToHttp().getRequest<CommerceRequest>();
    const { access } = endpoint;

    if (access === 'public') return true;
    if (access === 'website') {
      request.shop = await this.shop(request);
      await this.moduleIsOn(context, request.shop.storeId);
      return true;
    }
    const person = await this.person(request);
    request.person = person;
    if (access === 'signed-in') return true;
    if (access === 'platform-admin') {
      if (!person.isPlatformAdmin) throw forbidden();
      return true;
    }
    const staff = await this.staff(person, request.params['storeId']);
    if (access !== 'store-member' && !can(staff.permissions, access.permission)) throw forbidden();
    await this.moduleIsOn(context, staff.storeId);
    request.staff = staff;
    return true;
  }

  private async shop(request: CommerceRequest): Promise<Shop> {
    const key = request.header('x-website-key');
    const keyHash = key ? hashKey(key) : '';
    const [website] = key
      ? await this.db.asWebsite(keyHash, (tx) =>
          tx
            .select({ storeId: websites.storeId, websiteId: websites.id })
            .from(websites)
            .where(and(eq(websites.keyHash, keyHash), isNull(websites.revokedAt))),
        )
      : [];
    if (!website) throw new AppError(401, 'WEBSITE_KEY_NOT_ACCEPTED', 'Send a valid key in X-Website-Key.');
    return website;
  }

  private async person(request: CommerceRequest): Promise<Person> {
    const token = /^Bearer (\S+)$/i.exec(request.header('authorization') ?? '')?.[1];
    const identity = token ? await this.tokens.verify(token) : null;
    if (!identity) throw signInNeeded();
    const { rows } = await this.db.shared((tx) =>
      tx.execute<{ user_id: string; user_name: string; user_email: string; platform_admin: boolean }>(
        sql`select * from sign_in(${identity.sub}, ${identity.email}, ${identity.email_verified}, ${identity.name ?? identity.email})`,
      ),
    );
    const user = rows[0];
    if (!user) throw forbidden('This email address is not verified, or belongs to another account.');
    return {
      userId: user.user_id,
      name: user.user_name,
      email: user.user_email,
      isPlatformAdmin: user.platform_admin,
    };
  }

  private async staff(person: Person, storeId: unknown): Promise<Staff> {
    // A store that is not yours answers exactly like one that does not exist.
    if (!z.uuid().safeParse(storeId).success) throw notFound('store');
    const id = storeId as string;
    const [role] = await this.db.asUser(person.userId, (tx) =>
      tx
        .select({ permissions: roles.permissions })
        .from(memberships)
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(and(eq(memberships.storeId, id), eq(memberships.userId, person.userId))),
    );
    if (!role) throw notFound('store');
    return { ...person, storeId: id, permissions: role.permissions };
  }

  /** A module's endpoints answer only in stores that have it switched on. */
  private async moduleIsOn(context: ExecutionContext, storeId: string): Promise<void> {
    const module = this.modules.owning(context.getClass());
    if (!module) return;
    const [row] = await this.db.inStore(storeId, (tx) =>
      tx.select({ enabled: storeModules.enabled }).from(storeModules).where(eq(storeModules.module, module.id)),
    );
    if (!row?.enabled) throw new AppError(403, 'APP_IS_OFF', `${module.name.en} is switched off in this store.`);
  }
}
