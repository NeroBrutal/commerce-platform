import { defineModule } from '@commerce/core';
import { AiController } from './server/ai.controller.js';
import { AiService } from './server/ai.service.js';
import { ApiDrafts } from './server/api-drafts.js';
import { Assistant } from './server/assistant.js';
import { AiProviders } from './server/providers.js';
import { routineSubscriptions } from './server/routine-events.js';
import { routineTask } from './server/routine-runner.js';
import { RoutinesController } from './server/routines.controller.js';
import { RoutinesService } from './server/routines.service.js';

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
    {
      id: 'ai.routines',
      label: { en: 'Set up routines the AI runs on its own', ar: 'إعداد مهام روتينية ينفّذها الذكاء الاصطناعي وحده' },
      // A routine works with its own agent key: giving that is the owner's, like making keys.
      ownerOnly: true,
    },
  ],
  controllers: [AiController, RoutinesController],
  providers: [AiProviders, AiService, Assistant, ApiDrafts, RoutinesService],
  subscriptions: routineSubscriptions,
  tasks: [routineTask()],
});
