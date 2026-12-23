import { applyDecorators, createParamDecorator, HttpCode, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiQuery, ApiResponse, ApiSecurity } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import type { Person, Shop, Staff } from '../access/callers.js';

/**
 * Who may call an endpoint:
 *   public           anyone
 *   website          a store's website, with its key
 *   signed-in        any signed-in person
 *   platform-admin   the people who run the platform
 *   { permission }   staff of the store in the address (`:storeId`) whose role has the permission
 *   store-member     anyone who works in the store in the address
 *   agent            an agent key of the store in the address (the store's MCP address)
 *
 * Staff endpoints (`{ permission }` and `store-member`) are also the actions agents can take, with an agent key.
 */
export type Access =
  'public' | 'website' | 'signed-in' | 'platform-admin' | 'store-member' | 'agent' | { permission: string };

/**
 * What an action does, so the platform knows how careful to be when an agent asks for it:
 *   read     only reads
 *   change   changes data, and the change can be put back
 *   money    moves money
 *   final    cannot be undone
 * Agents may take read and change actions their role allows. Money and final ones need a person's approval.
 */
export const RISKS = ['read', 'change', 'money', 'final'] as const;
export type Risk = (typeof RISKS)[number];

export interface EndpointOptions {
  summary: string;
  access: Access;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** What is sent back. Anything not named here is dropped, so a new column never leaks by accident. */
  returns?: z.ZodType;
  status?: number;
  /** Required on staff endpoints: a start check refuses one without it. */
  risk?: Risk;
  /** Never for agents, even with approval: it hands out keys or passwords, or changes who has access. */
  peopleOnly?: boolean;
  /** Takes a file as the request's body, read by the endpoint itself after the access check. Not a tool for agents. */
  upload?: { maxBytes: number };
}

export const ENDPOINT = Symbol('endpoint');

/** Everything about an endpoint in one place: who may call it, what it takes, what it returns, and its docs. */
export function Endpoint(options: EndpointOptions): MethodDecorator {
  const status = options.status ?? (options.returns ? 200 : 204);
  const access = typeof options.access === 'string' ? options.access : `permission \`${options.access.permission}\``;
  const decorators: (MethodDecorator & ClassDecorator)[] = [];
  const add = (decorator: unknown) => decorators.push(decorator as MethodDecorator & ClassDecorator);

  add(SetMetadata(ENDPOINT, options));
  add(HttpCode(status));
  const risk = options.risk ? `. Risk: ${options.risk}${options.peopleOnly ? ', people only' : ''}` : '';
  add(ApiOperation({ summary: options.summary, description: `Access: ${access}${risk}` }));
  add(
    ApiResponse({
      status,
      description: 'Done',
      ...(options.returns ? { schema: jsonSchema(options.returns, 'output') } : {}),
    }),
  );
  if (options.body) add(ApiBody({ schema: jsonSchema(options.body, 'input') }));
  if (options.upload) {
    add(ApiConsumes('image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'));
    add(ApiBody({ schema: { type: 'string', format: 'binary' } }));
  }
  if (options.query) {
    for (const [name, schema] of Object.entries(options.query.shape)) {
      add(ApiQuery({ name, required: false, schema: jsonSchema(schema as z.ZodType, 'input') }));
    }
  }
  if (options.access === 'website') add(ApiSecurity('website-key'));
  else if (options.access !== 'public') add(ApiBearerAuth());
  return applyDecorators(...decorators);
}

/** A schema as JSON Schema: OpenAPI's dialect for the API's docs, the standard one for agents' tools. */
export function jsonSchema(
  schema: z.ZodType,
  io: 'input' | 'output',
  target: 'openapi-3.0' | 'draft-2020-12' = 'openapi-3.0',
): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, {
    target,
    io,
    unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema: json }) => {
      if (zodSchema._zod.def.type === 'date') Object.assign(json, { type: 'string', format: 'date-time' });
    },
  }) as Record<string, unknown>;
  return rest;
}

export interface CommerceRequest extends Request {
  requestId: string;
  person?: Person;
  staff?: Staff;
  shop?: Shop;
  input: { body: unknown; query: unknown };
  /** The code of the error it was answered with, for the record of an agent's call. */
  failure?: string;
}

const from = <T>(pick: (request: CommerceRequest) => T | undefined, what: string) =>
  createParamDecorator((_: unknown, context: ExecutionContext) => {
    const value = pick(context.switchToHttp().getRequest<CommerceRequest>());
    // Reaching this means the endpoint's `access` does not match what its method asks for: a mistake in our code.
    if (value === undefined) throw new Error(`This endpoint has no ${what}: check its access`);
    return value;
  })();

export const SignedIn = () => from((r) => r.person, 'signed-in person');
export const CurrentStaff = () => from((r) => r.staff, 'staff member');
export const CurrentShop = () => from((r) => r.shop, 'website');
/** The checked body or query, as its schema returns it. */
export const Input = createParamDecorator((part: 'body' | 'query', context: ExecutionContext) => {
  return context.switchToHttp().getRequest<CommerceRequest>().input[part];
});
