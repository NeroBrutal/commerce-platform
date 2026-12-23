import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { AppError } from '../errors.js';
import type { CommerceRequest } from './endpoint.js';

/** Turns every error into `{ error: { code, message, fields?, requestId } }`. Unexpected ones are logged, not shown. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<CommerceRequest>();
    const { status, code, message, fields } = this.describe(error);
    request.failure = code;
    if (status >= 500) {
      const stack = error instanceof Error ? error.stack : String(error);
      this.logger.error(`${request.method} ${request.path} [${request.requestId}] ${stack}`);
    }
    http
      .getResponse<Response>()
      .status(status)
      .json({ error: { code, message, ...(fields ? { fields } : {}), requestId: request.requestId } });
  }

  private describe(error: unknown): Pick<AppError, 'status' | 'code' | 'message' | 'fields'> {
    if (error instanceof AppError) return error;
    // Nest's own: an unknown address, a body that is not JSON or is too large.
    const status = error instanceof HttpException ? error.getStatus() : (error as { status?: unknown })?.status;
    if (status === 404) return new AppError(404, 'NOT_FOUND', 'There is nothing at this address.');
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return new AppError(status, 'BAD_REQUEST', 'This request could not be read.');
    }
    return new AppError(500, 'UNEXPECTED', 'Something went wrong on our side. Try again in a moment.');
  }
}
