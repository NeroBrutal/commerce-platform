import { defineModule } from '@commerce/core';
import { testCourier } from './server/courier.js';
import { demoServices } from './server/demo.js';
import { testMessages } from './server/messages.js';
import { testCard } from './server/payments.js';

export default defineModule({
  id: 'test-services',
  name: { en: 'Test services', ar: 'خدمات تجريبية' },
  summary: {
    en: 'A pretend card payment, courier and message service, to try the store before connecting real ones. Nothing is charged, shipped or sent.',
    ar: 'دفع بالبطاقة وشركة شحن وخدمة رسائل تجريبية، لتجربة المتجر قبل ربط الخدمات الحقيقية. لا يُخصم مال ولا يُشحن أو يُرسل شيء.',
  },
  area: 'tools',
  connectors: [testCard, testCourier, testMessages],
  demo: demoServices,
});
