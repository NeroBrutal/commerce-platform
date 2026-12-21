import { CurrentStaff, Endpoint, Input, type Staff } from '@commerce/core';
import { Controller, Delete, Get, Inject, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AiService } from './ai.service.js';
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
  constructor(@Inject(AiService) private readonly ai: AiService) {}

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
}
