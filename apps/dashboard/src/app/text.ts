import type { Text } from '@commerce/ui';

export const areas: Record<string, Text> = {
  sales: { en: 'Sales', ar: 'المبيعات' },
  products: { en: 'Products', ar: 'المنتجات' },
  customers: { en: 'Customers', ar: 'العملاء' },
  marketing: { en: 'Marketing', ar: 'التسويق' },
  operations: { en: 'Operations', ar: 'العمليات' },
  finance: { en: 'Finance', ar: 'المالية' },
  people: { en: 'People', ar: 'الموظفون' },
  service: { en: 'Service', ar: 'خدمة العملاء' },
  tools: { en: 'Tools', ar: 'الأدوات' },
};

/** The roles every store starts with. Roles a store makes keep the name it gave them. */
export const builtInRoles: Record<string, Text> = {
  Owner: { en: 'Owner', ar: 'مالك' },
  Manager: { en: 'Manager', ar: 'مدير' },
  Viewer: { en: 'Viewer', ar: 'مشاهد' },
};

export const activity: Record<string, Text> = {
  'app.switched_on': { en: 'switched on the app', ar: 'شغّل التطبيق' },
  'app.switched_off': { en: 'switched off the app', ar: 'أوقف التطبيق' },
  'member.added': { en: 'added to the team', ar: 'أضاف إلى الفريق' },
  'member.removed': { en: 'removed from the team', ar: 'أزال من الفريق' },
  'member.role_changed': { en: 'changed the role of', ar: 'غيّر دور' },
  'role.added': { en: 'added the role', ar: 'أضاف الدور' },
  'role.changed': { en: 'changed the role', ar: 'عدّل الدور' },
  'role.removed': { en: 'removed the role', ar: 'حذف الدور' },
  'store.changed': { en: 'changed the settings of', ar: 'عدّل إعدادات' },
  'store.created': { en: 'created the store', ar: 'أنشأ المتجر' },
  'website.added': { en: 'added the website', ar: 'أضاف الموقع' },
  'website.removed': { en: 'removed the website', ar: 'حذف الموقع' },
};

export const languageNames: Text = { en: 'English', ar: 'العربية' };
