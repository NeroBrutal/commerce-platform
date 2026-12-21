import { Controller, Delete, Get, Inject, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { canGive, EVERYTHING } from '../access/permissions.js';
import { audit, changes } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { agentKeys, memberships, roles, users } from '../db/schema.js';
import { conflict, forbidden, invalid, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { Accounts, makePassword } from '../identity/accounts.js';
import { ModuleCatalog } from '../modules/catalog.js';

const roleInput = z.object({
  name: z.string().trim().min(1).max(40),
  permissions: z.array(z.string()).max(200),
});
const roleView = roleInput.extend({ id: z.string(), builtIn: z.boolean() });
const memberView = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  roleId: z.string(),
  roleName: z.string(),
});
const newMember = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().max(200).toLowerCase(),
  roleId: z.uuid(),
});

/** Who works in a store. Nobody can give, change or take away more than they hold themselves. */
@Injectable()
export class TeamService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Accounts) private readonly accounts: Accounts,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
  ) {}

  members(storeId: string) {
    return this.db.inStore(storeId, (tx) =>
      tx
        .select({
          userId: users.id,
          name: users.name,
          email: users.email,
          roleId: roles.id,
          roleName: roles.name,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .orderBy(asc(users.name)),
    );
  }

  /** Someone new to the platform gets a first password, returned once for the person adding them to pass on. */
  async addMember(by: Staff, input: z.output<typeof newMember>) {
    await this.db.inStore(by.storeId, async (tx) => {
      this.mayGive(by, await this.role(tx, input.roleId));
    });
    const password = makePassword();
    const isNew = await this.accounts.create({ ...input, password, temporary: true });
    await this.db.inStore(by.storeId, async (tx) => {
      const role = await this.role(tx, input.roleId);
      this.mayGive(by, role);
      const { rows } = await tx.execute<{ id: string }>(
        sql`select find_or_create_user(${input.email}, ${input.name}) as id`,
      );
      const added = await tx
        .insert(memberships)
        .values({ storeId: by.storeId, userId: rows[0]!.id, roleId: role.id })
        .onConflictDoNothing()
        .returning();
      if (added.length === 0) throw conflict('ALREADY_IN_TEAM', `${input.email} is already in the team.`);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'member.added',
        subject: input.name,
        details: { role: role.name },
      });
    });
    return { firstPassword: isNew ? password : null };
  }

  changeMember(by: Staff, userId: string, roleId: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { member, role: before } = await this.member(tx, by, userId);
      const role = await this.role(tx, roleId);
      this.mayGive(by, role);
      if (role.id === before.id) return;
      await tx.update(memberships).set({ roleId }).where(this.membershipOf(tx, userId));
      await this.keepAnOwner(tx);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'member.role_changed',
        subject: member.name,
        details: { role: { from: before.name, to: role.name } },
      });
    });
  }

  removeMember(by: Staff, userId: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { member } = await this.member(tx, by, userId);
      await tx.delete(memberships).where(this.membershipOf(tx, userId));
      await this.keepAnOwner(tx);
      await audit(tx, by, { storeId: by.storeId, action: 'member.removed', subject: member.name });
    });
  }

  roles(storeId: string) {
    return this.db.inStore(storeId, (tx) => tx.select().from(roles).orderBy(asc(roles.id)));
  }

  addRole(by: Staff, input: z.output<typeof roleInput>) {
    this.check(by, input.permissions);
    return this.db.inStore(by.storeId, async (tx) => {
      const [role] = await tx
        .insert(roles)
        .values({ ...input, storeId: by.storeId })
        .onConflictDoNothing()
        .returning();
      if (!role) throw invalid({ name: 'Another role already has this name' });
      await audit(tx, by, { storeId: by.storeId, action: 'role.added', subject: role.name });
      return role;
    });
  }

  changeRole(by: Staff, id: string, input: z.output<typeof roleInput>) {
    this.check(by, input.permissions);
    return this.db.inStore(by.storeId, async (tx) => {
      const before = await this.role(tx, id);
      if (before.builtIn) throw forbidden('Built-in roles cannot be changed. Make a new role instead.');
      this.mayGive(by, before);
      const [taken] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.name, input.name), sql`${roles.id} <> ${id}`));
      if (taken) throw invalid({ name: 'Another role already has this name' });
      const [after] = await tx.update(roles).set(input).where(eq(roles.id, id)).returning();
      const details = changes({ name: before.name, permissions: before.permissions }, input);
      await audit(tx, by, { storeId: by.storeId, action: 'role.changed', subject: input.name, details });
      return after!;
    });
  }

  removeRole(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const role = await this.role(tx, id);
      if (role.builtIn) throw forbidden('Built-in roles cannot be removed.');
      this.mayGive(by, role);
      const inUse = await tx.select().from(memberships).where(eq(memberships.roleId, id)).limit(1);
      if (inUse.length > 0) throw conflict('ROLE_IN_USE', 'Give the people with this role another one first.');
      const working = await tx
        .select({ id: agentKeys.id })
        .from(agentKeys)
        .where(and(eq(agentKeys.roleId, id), isNull(agentKeys.cancelledAt), gt(agentKeys.expiresAt, new Date())))
        .limit(1);
      if (working.length > 0) throw conflict('ROLE_IN_USE', 'An agent key has this role. Cancel it first.');
      // Keys that no longer work go with it; their activity keeps their names.
      await tx.delete(agentKeys).where(eq(agentKeys.roleId, id));
      await tx.delete(roles).where(eq(roles.id, id));
      await audit(tx, by, { storeId: by.storeId, action: 'role.removed', subject: role.name });
    });
  }

  permissions() {
    return this.modules.permissions.all;
  }

  private check(by: Staff, permissions: string[]): void {
    const unknown = this.modules.permissions.unknown(permissions);
    if (unknown.length > 0) throw invalid({ permissions: `Unknown: ${unknown.join(', ')}` });
    this.mayGive(by, { permissions });
  }

  private mayGive(by: Staff, role: { permissions: string[] }): void {
    if (!canGive(by.permissions, role.permissions)) {
      throw forbidden('This role can do more than you can, so you cannot give or change it.');
    }
  }

  private async role(tx: StoreTx, id: string) {
    const [role] = await tx.select().from(roles).where(eq(roles.id, id));
    if (!role) throw notFound('role');
    return role;
  }

  private async member(tx: StoreTx, by: Staff, userId: string) {
    if (userId === by.userId) throw forbidden('Ask someone else to change your own access.');
    const [found] = await tx
      .select({ member: users, role: roles })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .innerJoin(roles, eq(roles.id, memberships.roleId))
      .where(this.membershipOf(tx, userId));
    if (!found) throw notFound('person');
    this.mayGive(by, found.role);
    return found;
  }

  private membershipOf(tx: StoreTx, userId: string) {
    return and(eq(memberships.storeId, tx.storeId), eq(memberships.userId, userId));
  }

  private async keepAnOwner(tx: StoreTx): Promise<void> {
    // Holding the role row makes two changes at once take turns, so they cannot each remove "the other" owner.
    const owners = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(sql`${EVERYTHING} = any(${roles.permissions})`)
      .for('update');
    const left = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.roleId, owners[0]!.id))
      .limit(1);
    if (left.length === 0) throw conflict('LAST_OWNER', 'A store needs at least one owner.');
  }
}

const VIEW = { permission: 'team.view' };
const EDIT = { permission: 'team.edit' };

@ApiTags('Team')
@Controller('stores/:storeId')
export class TeamController {
  constructor(@Inject(TeamService) private readonly service: TeamService) {}

  @Get('members')
  @Endpoint({ summary: 'The people who work in the store', access: VIEW, risk: 'read', returns: z.array(memberView) })
  members(@CurrentStaff() staff: Staff) {
    return this.service.members(staff.storeId);
  }

  @Post('members')
  @Endpoint({
    summary: 'Add a person. Someone new gets a first password, shown only in this answer',
    access: EDIT,
    risk: 'change',
    peopleOnly: true,
    body: newMember,
    returns: z.object({ firstPassword: z.string().nullable() }),
    status: 201,
  })
  addMember(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newMember>) {
    return this.service.addMember(staff, input);
  }

  @Patch('members/:userId')
  @Endpoint({
    summary: "Change a person's role",
    access: EDIT,
    risk: 'change',
    peopleOnly: true,
    body: z.object({ roleId: z.uuid() }),
  })
  changeMember(
    @CurrentStaff() staff: Staff,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Input('body') input: { roleId: string },
  ) {
    return this.service.changeMember(staff, userId, input.roleId);
  }

  @Delete('members/:userId')
  @Endpoint({ summary: 'Remove a person from the store', access: EDIT, risk: 'change', peopleOnly: true })
  removeMember(@CurrentStaff() staff: Staff, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.service.removeMember(staff, userId);
  }

  @Get('roles')
  @Endpoint({ summary: "The store's roles", access: VIEW, risk: 'read', returns: z.array(roleView) })
  roles(@CurrentStaff() staff: Staff) {
    return this.service.roles(staff.storeId);
  }

  @Post('roles')
  @Endpoint({
    summary: 'Add a role',
    access: EDIT,
    risk: 'change',
    peopleOnly: true,
    body: roleInput,
    returns: roleView,
    status: 201,
  })
  addRole(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof roleInput>) {
    return this.service.addRole(staff, input);
  }

  @Patch('roles/:id')
  @Endpoint({
    summary: 'Change a role',
    access: EDIT,
    risk: 'change',
    peopleOnly: true,
    body: roleInput,
    returns: roleView,
  })
  changeRole(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof roleInput>,
  ) {
    return this.service.changeRole(staff, id, input);
  }

  @Delete('roles/:id')
  @Endpoint({ summary: 'Remove a role nobody has', access: EDIT, risk: 'change', peopleOnly: true })
  removeRole(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeRole(staff, id);
  }

  @Get('permissions')
  @Endpoint({
    summary: 'Everything a role can allow',
    access: VIEW,
    risk: 'read',
    returns: z.array(z.object({ id: z.string(), label: z.object({ en: z.string(), ar: z.string() }) })),
  })
  permissions() {
    return this.service.permissions();
  }
}
