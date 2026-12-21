import { defineModule } from '@commerce/core';
import { ownDelivery } from './server/delivery.js';
import { ownPayment } from './server/payment.js';

export default defineModule({
  id: 'own-services',
  name: { en: 'Your own services', ar: 'خدماتك الخاصة' },
  summary: {
    en: 'Add your own delivery prices and ways to pay, such as cash on delivery or a bank transfer, without any code.',
    ar: 'أضف أسعار التوصيل الخاصة بك وطرق الدفع مثل الدفع عند الاستلام أو التحويل البنكي، دون أي برمجة.',
  },
  area: 'tools',
  onByDefault: true,
  templates: [ownDelivery, ownPayment],
});
