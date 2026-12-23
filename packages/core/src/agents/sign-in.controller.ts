import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import {
  AgentSignIn,
  NotSendable,
  OAuthProblem,
  SendBack,
  signInDecision,
  signInRequest,
  type SignInRequestInput,
} from './sign-in.js';

/**
 * Where apps such as Claude and ChatGPT sign in to a store (OAuth 2.1, the MCP authorization spec). These answer as
 * OAuth asks, not as the rest of the API does, and live outside /v1, where apps look for them.
 */
@ApiExcludeController()
@Controller()
export class SignInController {
  constructor(@Inject(AgentSignIn) private readonly signIn: AgentSignIn) {}

  @Get('.well-known/oauth-authorization-server')
  @Endpoint({ summary: 'How apps sign in here (RFC 8414)', access: 'public' })
  metadata(@Res() response: Response) {
    response.status(200).set('cache-control', 'public, max-age=3600').json(this.signIn.metadata());
  }

  @Get('.well-known/oauth-protected-resource/v1/stores/:storeId/mcp')
  @Endpoint({ summary: "Who signs apps in to the store's MCP address (RFC 9728)", access: 'public' })
  async resource(@Param('storeId') storeId: string, @Res() response: Response) {
    const metadata = await this.signIn.resourceMetadata(storeId);
    if (!metadata) {
      response.status(404).json({ error: 'not_found', error_description: 'There is no such store.' });
      return;
    }
    response.status(200).set('cache-control', 'public, max-age=3600').json(metadata);
  }

  @Post('oauth/register')
  @Endpoint({ summary: 'An app registers itself to sign in (RFC 7591)', access: 'public' })
  async register(@Req() request: Request, @Res() response: Response) {
    await answer(response, 201, () => this.signIn.register(request.body));
  }

  @Get('oauth/authorize')
  @Endpoint({ summary: 'An app starts signing in: on to the dashboard, for a person to allow it', access: 'public' })
  async authorize(@Query() query: Record<string, unknown>, @Res() response: Response) {
    try {
      response.redirect(302, await this.signIn.authorize(query));
    } catch (error) {
      if (error instanceof SendBack) return response.redirect(302, error.to);
      if (error instanceof NotSendable) {
        // Never sent to an address that is not the app's own: shown here instead.
        return response.status(400).type('text/plain; charset=utf-8').send(`This app cannot sign in: ${error.message}`);
      }
      throw error;
    }
  }

  @Post('oauth/token')
  @Endpoint({ summary: 'An app trades its code, or its refresh token, for tokens', access: 'public' })
  async token(@Req() request: Request, @Res() response: Response) {
    await answer(response, 200, () => this.signIn.token(form(request)));
  }

  @Post('oauth/revoke')
  @Endpoint({ summary: 'An app signs out (RFC 7009): its key stops', access: 'public' })
  async revoke(@Req() request: Request, @Res() response: Response) {
    await answer(response, 200, async () => {
      await this.signIn.revoke(form(request));
      return {};
    });
  }
}

/** The dashboard's side: the page where a person allows an app into the store, or does not. */
@ApiTags('Agents')
@Controller('stores/:storeId/agents/sign-in')
export class SignInPageController {
  constructor(@Inject(AgentSignIn) private readonly signIn: AgentSignIn) {}

  @Get()
  @Endpoint({
    summary: 'The app asking to connect to the store, where it goes back to, and the roles the person may give it',
    access: 'store-member',
    risk: 'read',
    peopleOnly: true,
    query: signInRequest,
    returns: z.object({
      app: z.object({ name: z.string(), id: z.string(), described: z.boolean(), returnsTo: z.string() }),
      mayAllow: z.boolean(),
      roles: z.array(z.object({ id: z.string(), name: z.string() })),
      days: z.array(z.number()),
      defaultDays: z.number(),
    }),
  })
  describe(@CurrentStaff() staff: Staff, @Input('query') input: SignInRequestInput) {
    return this.signIn.describe(staff, input);
  }

  @Post()
  @HttpCode(200)
  @Endpoint({
    summary: 'Allow the app with one of the store’s roles, which makes it an agent key, or refuse it',
    access: 'store-member',
    risk: 'change',
    peopleOnly: true,
    body: signInDecision,
    returns: z.object({ to: z.string() }),
    status: 200,
  })
  decide(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof signInDecision>) {
    return this.signIn.decide(staff, input);
  }
}

/** Answers with JSON that is never cached, or with the OAuth error. */
async function answer(response: Response, status: number, work: () => Promise<unknown>): Promise<void> {
  response.set({ 'cache-control': 'no-store', pragma: 'no-cache' });
  try {
    response.status(status).json(await work());
  } catch (error) {
    if (!(error instanceof OAuthProblem)) throw error;
    response.status(error.status).json({ error: error.error, error_description: error.description });
  }
}

/** The values of a form post (as OAuth sends them), or of a JSON body: the API reads both kinds already. */
function form(request: Request): Record<string, string> {
  if (!request.is(['application/x-www-form-urlencoded', 'application/json'])) {
    throw new OAuthProblem('invalid_request', 'Send the values as application/x-www-form-urlencoded.');
  }
  const body: unknown = request.body;
  const entries = body && typeof body === 'object' ? Object.entries(body) : [];
  return Object.fromEntries(entries.filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}
