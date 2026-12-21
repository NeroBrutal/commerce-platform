import { Inject, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { z } from 'zod';
import { invalid } from '../errors.js';
import { ENDPOINT, type CommerceRequest, type EndpointOptions } from './endpoint.js';

/** Checks what comes in against the endpoint's schemas, and cuts what goes out down to its `returns`. */
@Injectable()
export class InputInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const endpoint = this.reflector.get<EndpointOptions>(ENDPOINT, context.getHandler());
    const request = context.switchToHttp().getRequest<CommerceRequest>();
    request.input = {
      body: endpoint.body ? parse(endpoint.body, request.body ?? {}) : undefined,
      query: endpoint.query ? parse(endpoint.query, request.query) : undefined,
    };
    return next.handle().pipe(map((result) => (endpoint.returns ? endpoint.returns.parse(result) : undefined)));
  }
}

function parse(schema: z.ZodType, value: unknown): unknown {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'input'] ??= issue.message;
  throw invalid(fields);
}
