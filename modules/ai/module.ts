import { defineModule } from '@commerce/core';
import { AiController } from './server/ai.controller.js';
import { AiService } from './server/ai.service.js';
import { Assistant } from './server/assistant.js';
import { AiProviders } from './server/providers.js';

export default defineModule({
  id: 'ai',
  name: { en: 'AI', ar: 'الذكاء الاصطناعي' },
  summary: {
    en: 'Connect your Anthropic or OpenAI account for every app to use.',
    ar: 'اربط حسابك في Anthropic أو OpenAI لتستخدمه كل التطبيقات.',
  },
  area: 'tools',
  onByDefault: true,
  permissions: [
    { id: 'ai.use', label: { en: 'Ask the AI', ar: 'سؤال الذكاء الاصطناعي' } },
    { id: 'ai.connect', label: { en: 'Connect the AI account', ar: 'ربط حساب الذكاء الاصطناعي' } },
  ],
  controllers: [AiController],
  providers: [AiProviders, AiService, Assistant],
});
