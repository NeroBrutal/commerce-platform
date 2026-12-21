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

export interface AiProvider {
  name: string;
  /** Preselected when the key can use it. */
  suggestedModel?: string;
  /** The models a key can use. Costs nothing, so it is also how a key is checked. */
  models(key: string): Promise<string[]>;
  ask(key: string, model: string, question: AiQuestion): Promise<string>;
}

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
