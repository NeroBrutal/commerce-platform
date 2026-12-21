import { randomUUID } from 'node:crypto';
import type { MessageConnector } from '@commerce/core';
import { Logger } from '@nestjs/common';

const logger = new Logger('Test messages');

/** Sends nothing: it notes in the server log that a message would have gone, without who to or what it said. */
export const testMessages: MessageConnector = {
  id: 'test-messages',
  kind: 'messaging',
  test: true,
  channels: ['email', 'sms', 'whatsapp'],
  name: { en: 'Test messages', ar: 'رسائل تجريبية' },
  summary: {
    en: 'Email, SMS and WhatsApp messages are noted in the server log, never sent.',
    ar: 'تُسجَّل رسائل البريد والرسائل النصية وواتساب في سجل الخادم ولا تُرسل.',
  },

  send(_settings, message) {
    const id = `test_${randomUUID()}`;
    logger.log(`Not sent: ${message.channel} message ${id}, ${message.text.length} characters`);
    return Promise.resolve({ id });
  },
};
