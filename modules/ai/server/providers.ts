import { AppError, invalid } from '@commerce/core';
import Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import type { AiProviderId } from './tables.js';

export interface AiQuestion {
  /** What the AI is for and the rules it follows. */
  instructions: string;
  /** What it is asked. Text from customers belongs here, never in the instructions. */
  input: string;
}

/** Something the AI may look up while it answers: one of the store's actions. */
export interface AiTool {
  name: string;
  description: string;
  /** Its input, as a JSON schema. */
  input: Record<string, unknown>;
}

export interface AiTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** A conversation in which the AI may use tools before it answers. */
export interface AiChat {
  instructions: string;
  /** Earlier questions and answers, ending with the question to answer now. */
  turns: AiTurn[];
  tools: AiTool[];
  /** Runs a tool the AI asked for. Never throws: what went wrong goes back to the AI as the tool's answer. */
  use(name: string, input: Record<string, unknown>): Promise<{ text: string; failed?: boolean }>;
  /** After this many rounds of tools, or after `until` (a time), the AI must answer with what it has. */
  rounds: number;
  until: number;
  signal?: AbortSignal;
}

export interface AiProvider {
  name: string;
  /** Preselected when the key can use it. */
  suggestedModel?: string;
  /** The models a key can use. Costs nothing, so it is also how a key is checked. */
  models(key: string): Promise<string[]>;
  ask(key: string, model: string, question: AiQuestion): Promise<string>;
  /** Answers the last turn, using the tools as it needs them. */
  converse(key: string, model: string, chat: AiChat): Promise<string>;
}

/** Whether a conversation must be answered now, without more tools. */
const mustAnswer = (chat: AiChat, round: number) => round >= chat.rounds || Date.now() > chat.until;

const TIMEOUT = 90_000;
const MAX_TOKENS = 16_000;

const declined = () => new AppError(422, 'AI_DECLINED', 'The AI declined to answer this. Try asking another way.');
const cutShort = () => new AppError(422, 'AI_ANSWER_TOO_LONG', 'The answer was too long. Ask for something shorter.');

export class AnthropicProvider implements AiProvider {
  readonly name = 'Anthropic';
  readonly suggestedModel = 'claude-opus-5-5';

  constructor(private readonly baseURL?: string) {}

  models(key: string): Promise<string[]> {
    return this.guarded(async () => {
      const ids: string[] = [];
      for await (const model of this.client(key).models.list()) ids.push(model.id);
      return ids;
    });
  }

  ask(key: string, model: string, { instructions, input }: AiQuestion): Promise<string> {
    return this.guarded(async () => {
      const message = await this.client(key).messages.create({
        model,
        max_tokens: MAX_TOKENS,
        system: instructions,
        messages: [{ role: 'user', content: input }],
      });
      if (message.stop_reason === 'refusal') throw declined();
      if (message.stop_reason === 'max_tokens') throw cutShort();
      return message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    });
  }

  converse(key: string, model: string, chat: AiChat): Promise<string> {
    return this.guarded(async () => {
      const client = this.client(key);
      const messages: Anthropic.MessageParam[] = chat.turns.map((turn) => ({ role: turn.role, content: turn.text }));
      const tools = chat.tools.map((tool): Anthropic.Tool => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.input as Anthropic.Tool.InputSchema,
      }));
      for (let round = 0; ; round += 1) {
        const message = await client.messages.create(
          {
            model,
            max_tokens: MAX_TOKENS,
            system: chat.instructions,
            messages,
            // Each round sends the conversation again: what was sent before is read from the cache, at a tenth of the
            // price, so long documentation or many look-ups are paid in full once.
            cache_control: { type: 'ephemeral' },
            ...(tools.length > 0 ? { tools, tool_choice: { type: mustAnswer(chat, round) ? 'none' : 'auto' } } : {}),
          },
          chat.signal ? { signal: chat.signal } : {},
        );
        if (message.stop_reason === 'refusal') throw declined();
        if (message.stop_reason === 'max_tokens') throw cutShort();
        const calls = message.content.filter((block) => block.type === 'tool_use');
        if (message.stop_reason !== 'tool_use' || calls.length === 0) {
          return message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        }
        messages.push({ role: 'assistant', content: message.content as Anthropic.ContentBlockParam[] });
        const results = await Promise.all(
          calls.map(async (call): Promise<Anthropic.ToolResultBlockParam> => {
            const { text, failed } = await chat.use(call.name, (call.input ?? {}) as Record<string, unknown>);
            return { type: 'tool_result', tool_use_id: call.id, content: text, ...(failed ? { is_error: true } : {}) };
          }),
        );
        messages.push({ role: 'user', content: results });
      }
    });
  }

  private client(apiKey: string) {
    // `authToken: null`: only the store's own key is ever used, never credentials this server may hold.
    return new Anthropic({
      apiKey,
      authToken: null,
      timeout: TIMEOUT,
      ...(this.baseURL ? { baseURL: this.baseURL } : {}),
    });
  }

  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        throw keyRefused(this.name);
      }
      if (error instanceof Anthropic.RateLimitError) throw busy(this.name);
      if (error instanceof Anthropic.APIError) throw unavailable(this.name, error);
      throw error;
    }
  }
}

/** OpenAI's models that think before they answer, whose thinking must be sent back with the tools' answers. */
const REASONING = /^(o\d|gpt-5)/;

function parseArguments(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Models that do something other than answer in words. */
const NOT_FOR_TEXT = /embedding|whisper|tts|dall-e|image|audio|realtime|moderation|transcribe|sora|davinci|babbage/;

export class OpenAiProvider implements AiProvider {
  readonly name = 'OpenAI';

  constructor(private readonly baseURL?: string) {}

  models(key: string): Promise<string[]> {
    return this.guarded(async () => {
      const found: { id: string; created: number }[] = [];
      for await (const { id, created } of this.client(key).models.list()) {
        if (!NOT_FOR_TEXT.test(id)) found.push({ id, created });
      }
      return found.sort((a, b) => b.created - a.created).map((model) => model.id);
    });
  }

  ask(key: string, model: string, { instructions, input }: AiQuestion): Promise<string> {
    return this.guarded(async () => {
      const response = await this.client(key).responses.create({
        model,
        instructions,
        input,
        max_output_tokens: MAX_TOKENS,
        // Nothing asked through a store is kept on OpenAI's side for later retrieval.
        store: false,
      });
      if (response.status === 'incomplete') {
        throw response.incomplete_details?.reason === 'content_filter' ? declined() : cutShort();
      }
      if (!response.output_text) throw declined();
      return response.output_text;
    });
  }

  converse(key: string, model: string, chat: AiChat): Promise<string> {
    return this.guarded(async () => {
      const client = this.client(key);
      const input: OpenAI.Responses.ResponseInputItem[] = chat.turns.map((turn) => ({
        role: turn.role,
        content: turn.text,
      }));
      const tools = chat.tools.map((tool): OpenAI.Responses.FunctionTool => ({
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.input,
        strict: false,
      }));
      for (let round = 0; ; round += 1) {
        const response = await client.responses.create(
          {
            model,
            instructions: chat.instructions,
            input,
            ...(tools.length > 0 ? { tools, tool_choice: mustAnswer(chat, round) ? 'none' : 'auto' } : {}),
            max_output_tokens: MAX_TOKENS,
            // Nothing is kept on OpenAI's side, so a reasoning model's thinking comes back sealed, to be sent again.
            store: false,
            ...(REASONING.test(model) ? { include: ['reasoning.encrypted_content'] } : {}),
          },
          chat.signal ? { signal: chat.signal } : {},
        );
        if (response.status === 'incomplete') {
          throw response.incomplete_details?.reason === 'content_filter' ? declined() : cutShort();
        }
        const calls = response.output.filter((item) => item.type === 'function_call');
        if (calls.length === 0) {
          if (!response.output_text) throw declined();
          return response.output_text;
        }
        input.push(...(response.output as OpenAI.Responses.ResponseInputItem[]));
        const results = await Promise.all(
          calls.map(async (call): Promise<OpenAI.Responses.ResponseInputItem> => {
            const { text } = await chat.use(call.name, parseArguments(call.arguments));
            return { type: 'function_call_output', call_id: call.call_id, output: text };
          }),
        );
        input.push(...results);
      }
    });
  }

  private client(apiKey: string) {
    return new OpenAI({
      apiKey,
      organization: null,
      project: null,
      timeout: TIMEOUT,
      baseURL: this.baseURL ?? 'https://api.openai.com/v1',
    });
  }

  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
        throw keyRefused(this.name);
      }
      if (error instanceof OpenAI.RateLimitError) throw busy(this.name);
      if (error instanceof OpenAI.APIError) throw unavailable(this.name, error);
      throw error;
    }
  }
}

const keyRefused = (name: string) => invalid({ key: `${name} did not accept this key` });
const busy = (name: string) =>
  new AppError(503, 'AI_BUSY', `${name} is not taking more requests for this key now. Check its limits and credit.`);
/** Their status, never their message: it can repeat what was asked. */
const unavailable = (name: string, error: { status?: number | undefined }) =>
  new AppError(
    502,
    'AI_UNAVAILABLE',
    `${name} could not answer${error.status ? ` (${error.status})` : ''}. Try again.`,
  );

/** The AI services a store can choose from. A new one is a class above and a line here. */
@Injectable()
export class AiProviders {
  private readonly all: Record<AiProviderId, AiProvider> = {
    anthropic: new AnthropicProvider(),
    openai: new OpenAiProvider(),
  };

  get(id: AiProviderId): AiProvider {
    return this.all[id];
  }
}
