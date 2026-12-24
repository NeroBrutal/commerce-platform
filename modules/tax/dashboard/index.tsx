import { defineDashboard } from '@commerce/ui';
import { Landmark } from 'lucide-react';
import { Returns } from './returns.js';

export default defineDashboard({
  screens: [
    {
      path: '/tax-returns',
      label: { en: 'Tax returns', ar: 'الإقرارات الضريبية' },
      icon: Landmark,
      permission: 'tax.view',
      component: Returns,
    },
  ],
  activity: {
    'tax.return.adjusted': { en: 'adjusted the tax return', ar: 'عدّل الإقرار الضريبي' },
    'tax.return.adjustment_removed': {
      en: 'took an adjustment off the tax return',
      ar: 'حذف تعديلاً من الإقرار الضريبي',
    },
    'tax.return.filed': { en: 'marked filed the tax return', ar: 'سجّل تقديم الإقرار الضريبي' },
    'tax.return.undone': { en: 'undid the filing of the tax return', ar: 'تراجع عن تقديم الإقرار الضريبي' },
    'tax.return.downloaded': { en: 'downloaded the tax return', ar: 'نزّل الإقرار الضريبي' },
  },
});
