import { AppError, CurrentStaff, Endpoint, Input, type CommerceRequest, type Staff } from '@commerce/core';
import { Controller, Delete, Get, Inject, Logger, Post, Put, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AiService } from './ai.service.js';
import { apiDraftRequest, ApiDrafts, DRAFT_MS, type ApiDraftLine, type ApiDraftRequest } from './api-drafts.js';
import { ANSWER_MS, Assistant, assistantQuestion, type AssistantLine, type AssistantQuestion } from './assistant.js';
import { AI_PROVIDERS } from './tables.js';

const key = z.string().trim().min(8, 'This is too short to be a key').max(500).regex(/^\S+$/, 'A key has no spaces');
const check = z.object({ provider: z.enum(AI_PROVIDERS), key: key.optional() });
const connect = check.extend({ model: z.string().min(1).max(200) });
const question = z.object({ question: z.string().trim().min(1).max(4000) });
/** The key itself is never sent back. */
const view = z.object({
  connection: z.object({ provider: z.enum(AI_PROVIDERS), model: z.string(), keyEnding: z.string() }).nullable(),
});

const CONNECT = { permission: 'ai.connect' };

@ApiTags('AI')
@Controller('stores/:storeId/ai')
export class AiController {
  private readonly logger = new Logger('AI');

  constructor(
    @Inject(AiService) private readonly ai: AiService,
    @Inject(Assistant) private readonly assistant: Assistant,
    @Inject(ApiDrafts) private readonly drafts: ApiDrafts,
  ) {}

  @Get()
  @Endpoint({
    summary: 'The AI account this store uses',
    access: { permission: 'ai.use' },
    risk: 'read',
    returns: view,
  })
  read(@CurrentStaff() staff: Staff) {
    return this.ai.read(staff.storeId);
  }

  @Post('models')
  @Endpoint({
    summary: 'Check a key and list the models it can use. Nothing is saved',
    access: CONNECT,
    risk: 'read',
    body: check,
    returns: z.object({ models: z.array(z.string()), suggested: z.string().nullable() }),
  })
  models(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof check>) {
    return this.ai.models(staff.storeId, input.provider, input.key);
  }

  @Put()
  @Endpoint({
    summary: 'Connect an AI account. Leave the key out to keep the saved one',
    access: CONNECT,
    risk: 'change',
    body: connect,
    returns: view,
  })
  connect(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof connect>) {
    return this.ai.connect(staff, input);
  }

  @Delete()
  @Endpoint({ summary: 'Disconnect, and delete the saved key', access: CONNECT, risk: 'final' })
  disconnect(@CurrentStaff() staff: Staff) {
    return this.ai.disconnect(staff);
  }

  @Post('ask')
  @Endpoint({
    summary: 'Ask the connected AI a question',
    access: { permission: 'ai.use' },
    risk: 'read',
    body: question,
    returns: z.object({ answer: z.string() }),
  })
  async ask(@CurrentStaff() staff: Staff, @Input('body') input: { question: string }) {
    const answer = await this.ai.ask(staff.storeId, {
      instructions:
        'You help the staff of an online shop with their daily work. You cannot see the shop’s orders, products or customers. Answer in the language of the question, in plain text.',
      input: input.question,
    });
    return { answer };
  }

  @Post('assistant')
  @Endpoint({
    summary:
      'Ask the assistant about the store’s data, or to change it. It looks things up with the asking person’s own permissions; a change is only proposed, for the person to confirm. The answer is one JSON line per step or proposal, then the answer',
    access: { permission: 'ai.use' },
    risk: 'read',
    // For the dashboard: an agent asks the store's actions itself.
    peopleOnly: true,
    body: assistantQuestion,
    status: 200,
  })
  async askAssistant(
    @CurrentStaff() staff: Staff,
    @Input('body') input: AssistantQuestion,
    @Req() request: CommerceRequest,
    @Res() response: NonNullable<CommerceRequest['res']>,
  ) {
    // Still a plain error answer when there is no AI account.
    await this.assistant.ready(staff);
    await this.stream<AssistantLine>(request, response, ANSWER_MS, async (say, signal, from) => {
      say({ type: 'answer', text: await this.assistant.answer(staff, input, from, say, signal) });
    });
  }

  @Post('api-draft')
  @Endpoint({
    summary:
      'Draft a service with an API from its documentation with the AI, trying each step as the Test button does. Nothing is saved: the draft is shown for the person to check and save. The answer is one JSON line per step tried, then the draft',
    access: { permission: 'connectors.edit' },
    // Trying a step is a real call to the service, as with the Test button.
    risk: 'money',
    peopleOnly: true,
    body: apiDraftRequest,
    status: 200,
  })
  async draftApi(
    @CurrentStaff() staff: Staff,
    @Input('body') input: ApiDraftRequest,
    @Req() request: CommerceRequest,
    @Res() response: NonNullable<CommerceRequest['res']>,
  ) {
    // The AI account, the permission and the documentation are checked first, so a problem is a plain error answer.
    const docs = await this.drafts.prepare(staff, input);
    await this.stream<ApiDraftLine>(request, response, DRAFT_MS, (say, signal) =>
      this.drafts.draft(staff, input, docs, say, signal),
    );
  }

  /**
   * Answers with one JSON line at a time while the work goes on, and stops the work when the person goes away. An
   * error after the first line can only be a line of its own.
   */
  private async stream<Line>(
    request: CommerceRequest,
    response: NonNullable<CommerceRequest['res']>,
    limitMs: number,
    work: (
      say: (line: Line | { type: 'error'; code: string; message: string }) => void,
      signal: AbortSignal,
      from: { port: number | undefined; authorization: string },
    ) => Promise<void>,
  ): Promise<void> {
    response.status(200).set({
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    response.flushHeaders();
    const stop = new AbortController();
    response.on('close', () => stop.abort());
    const say = (line: Line | { type: 'error'; code: string; message: string }) => {
      if (!stop.signal.aborted) response.write(`${JSON.stringify(line)}\n`);
    };
    try {
      const from = { port: request.socket.localPort, authorization: request.header('authorization')! };
      await work(say, AbortSignal.any([stop.signal, AbortSignal.timeout(limitMs)]), from);
    } catch (error) {
      if (error instanceof AppError) say({ type: 'error', code: error.code, message: error.message });
      else {
        if (!stop.signal.aborted) {
          this.logger.error(`${request.method} ${request.path} [${request.requestId}] ${(error as Error).stack}`);
        }
        say({ type: 'error', code: 'UNEXPECTED', message: 'Something went wrong. Try again in a moment.' });
      }
    }
    response.end();
  }
}
