import { defineDashboard } from '@commerce/ui';
import { FileText, Percent, ReceiptText, Truck } from 'lucide-react';
import { Bills, Invoices } from './documents.js';
import { SIDES, text } from './shared.js';
import { Suppliers } from './suppliers.js';
import { Taxes } from './taxes.js';

const VIEW = 'invoicing.view';

export default defineDashboard({
  screens: [
    { path: '/invoices', label: SIDES.sales.title, icon: FileText, permission: VIEW, component: Invoices },
    { path: '/bills', label: SIDES.purchases.title, icon: ReceiptText, permission: VIEW, component: Bills },
    { path: '/suppliers', label: text.suppliers, icon: Truck, permission: VIEW, component: Suppliers },
    { path: '/tax-rates', label: text.taxes, icon: Percent, permission: VIEW, component: Taxes },
  ],
  activity: {
    'document.drafted': { en: 'wrote', ar: 'كتب' },
    'document.changed': { en: 'changed', ar: 'عدّل' },
    'document.deleted': { en: 'deleted', ar: 'حذف' },
    'document.posted': { en: 'posted', ar: 'رحّل' },
    'document.cancelled': { en: 'cancelled', ar: 'ألغى' },
    'document.downloaded': { en: 'downloaded the PDF of', ar: 'نزّل ملف PDF لـ' },
    'payment.recorded': { en: 'recorded a payment for', ar: 'سجّل دفعة لـ' },
    'refund.recorded': { en: 'recorded a refund for', ar: 'سجّل استرداداً لـ' },
    'payment.cancelled': { en: 'cancelled a payment for', ar: 'ألغى دفعة لـ' },
    'credit.used': { en: 'took a credit off', ar: 'خصم رصيداً دائناً من' },
    'credit.removed': { en: 'put a credit back from', ar: 'أرجع رصيداً دائناً من' },
    'advance.recorded': { en: 'recorded an advance for', ar: 'سجّل دفعة مقدمة لـ' },
    'advance.cancelled': { en: 'cancelled an advance for', ar: 'ألغى دفعة مقدمة لـ' },
    'advance.used': { en: 'took an advance off', ar: 'خصم دفعة مقدمة من' },
    'advance.removed': { en: 'put an advance back from', ar: 'أرجع دفعة مقدمة من' },
    'supplier.added': { en: 'added the supplier', ar: 'أضاف المورد' },
    'supplier.changed': { en: 'changed the supplier', ar: 'عدّل المورد' },
    'tax.added': { en: 'added the tax rate', ar: 'أضاف نسبة الضريبة' },
    'tax.changed': { en: 'changed the tax rate', ar: 'عدّل نسبة الضريبة' },
    'tax.registration.added': { en: 'registered for tax as', ar: 'سجّل ضريبياً باسم' },
    'tax.registration.changed': { en: 'changed the tax registration of', ar: 'عدّل التسجيل الضريبي لـ' },
    'tax.usual.added': { en: 'added the usual tax rates', ar: 'أضاف نسب الضريبة المعتادة' },
    'customer.tax.changed': { en: 'changed the tax details of', ar: 'عدّل البيانات الضريبية لـ' },
  },
});
