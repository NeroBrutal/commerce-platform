import { AppError, audit, Database, invalid, SecretBox, type Staff } from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { AiProviders, type AiChat, type AiQuestion } from './providers.js';
import { aiConnections, type AiProviderId } from './tables.js';

const place = (storeId: string) => `ai:${storeId}`;

/**
 * A store's own AI account. Another module lists `ai` in its `requires`, injects this, and calls `ask`: it never needs
 * to know which provider the store chose.
 */
@Injectable()
export class AiService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SecretBox) private readonly secrets: SecretBox,
    @Inject(AiProviders) private readonly providers: AiProviders,
  ) {}

  async ask(storeId: string, question: AiQuestion): Promise<string> {
    const { provider, key, model } = await this.account(storeId);
    // No database transaction is open here: an answer can take a minute.
    return provider.ask(key, model, question);
  }

  /** Answers the last turn of a conversation, using the tools as the AI needs them. */
  async converse(storeId: string, chat: AiChat): Promise<string> {
    const { provider, key, model } = await this.account(storeId);
    return provider.converse(key, model, chat);
  }

  async mustBeConnected(storeId: string): Promise<void> {
    await this.account(storeId);
  }

  private async account(storeId: string) {
    const connection = await this.find(storeId);
    if (!connection) throw new AppError(409, 'AI_NOT_CONNECTED', 'Connect an AI account first.');
    return {
      provider: this.providers.get(connection.provider),
      key: this.secrets.open(connection.lockedKey, place(storeId)),
      model: connection.model,
    };
  }

  async read(storeId: string) {
    const connection = await this.find(storeId);
    return { connection: connection ?? null };
  }

  /** Checks a key, a new one or the one already saved, and lists the models it can use. */
  async models(storeId: string, provider: AiProviderId, key?: string) {
    const found = await this.providers.get(provider).models(key ?? (await this.savedKey(storeId, provider)));
    const suggested = this.providers.get(provider).suggestedModel;
    return { models: found, suggested: suggested && found.includes(suggested) ? suggested : null };
  }

  async connect(by: Staff, input: { provider: AiProviderId; model: string; key?: string }) {
    const key = input.key ?? (await this.savedKey(by.storeId, input.provider));
    const models = await this.providers.get(input.provider).models(key);
    if (!models.includes(input.model)) throw invalid({ model: 'This key cannot use this model' });
    const values = {
      provider: input.provider,
      model: input.model,
      lockedKey: this.secrets.lock(key, place(by.storeId)),
      keyEnding: key.slice(-4),
      updatedAt: new Date(),
    };
    await this.db.inStore(by.storeId, async (tx) => {
      await tx
        .insert(aiConnections)
        .values({ ...values, storeId: by.storeId })
        .onConflictDoUpdate({ target: aiConnections.storeId, set: values });
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'ai.connected',
        subject: this.providers.get(input.provider).name,
        details: { model: input.model },
      });
    });
    return this.read(by.storeId);
  }

  async disconnect(by: Staff): Promise<void> {
    await this.db.inStore(by.storeId, async (tx) => {
      const [gone] = await tx.delete(aiConnections).returning();
      if (!gone) return;
      const subject = this.providers.get(gone.provider).name;
      await audit(tx, by, { storeId: by.storeId, action: 'ai.disconnected', subject });
    });
  }

  private async savedKey(storeId: string, provider: AiProviderId): Promise<string> {
    const connection = await this.find(storeId);
    if (connection?.provider !== provider) throw invalid({ key: 'Paste a key' });
    return this.secrets.open(connection.lockedKey, place(storeId));
  }

  private async find(storeId: string) {
    const [connection] = await this.db.inStore(storeId, (tx) => tx.select().from(aiConnections));
    return connection;
  }
}
