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
  'agent_key.cancelled': { en: 'stopped the agent key', ar: 'أوقف مفتاح الوكيل' },
  'agent_key.made': { en: 'made the agent key', ar: 'أنشأ مفتاح الوكيل' },
  'agent_request.approved': { en: 'approved what an agent asked:', ar: 'وافق على ما طلبه وكيل:' },
  'agent_request.declined': { en: 'declined what an agent asked:', ar: 'رفض ما طلبه وكيل:' },
  'agent_request.made': { en: 'asked a person to approve:', ar: 'طلب موافقة شخص على:' },
  'app.switched_on': { en: 'switched on the app', ar: 'شغّل التطبيق' },
  'app.switched_off': { en: 'switched off the app', ar: 'أوقف التطبيق' },
  'connector.added': { en: 'added the service', ar: 'أضاف الخدمة' },
  'connector.connected': { en: 'connected the service on its own server', ar: 'ربط الخدمة على خادمها الخاص' },
  'connector.key_changed': { en: 'made a new signing key for the service', ar: 'أنشأ مفتاح توقيع جديداً للخدمة' },
  'connector.removed': { en: 'removed the service', ar: 'أزال الخدمة' },
  'connector.renamed': { en: 'renamed the service', ar: 'أعاد تسمية الخدمة' },
  'connector.reordered': { en: 'changed the order of the services', ar: 'غيّر ترتيب الخدمات' },
  'connector.settings_changed': { en: 'changed the settings of the service', ar: 'عدّل إعدادات الخدمة' },
  'connector.switched_off': { en: 'switched off the service', ar: 'أوقف الخدمة' },
  'connector.switched_on': { en: 'switched on the service', ar: 'شغّل الخدمة' },
  'connector.steps_changed': { en: 'changed the steps of the service', ar: 'عدّل خطوات الخدمة' },
  'picture.uploaded': { en: 'uploaded the picture', ar: 'رفع الصورة' },
  'media.renamed': { en: 'renamed the picture', ar: 'أعاد تسمية الصورة' },
  'media.deleted': { en: 'deleted the picture', ar: 'حذف الصورة' },
  'files.moving': { en: 'started moving the files again to', ar: 'بدأ نقل الملفات من جديد إلى' },
  'member.added': { en: 'added to the team', ar: 'أضاف إلى الفريق' },
  'member.removed': { en: 'removed from the team', ar: 'أزال من الفريق' },
  'member.role_changed': { en: 'changed the role of', ar: 'غيّر دور' },
  'role.added': { en: 'added the role', ar: 'أضاف الدور' },
  'role.changed': { en: 'changed the role', ar: 'عدّل الدور' },
  'role.removed': { en: 'removed the role', ar: 'حذف الدور' },
  'settings.changed': { en: 'changed the settings of the app', ar: 'عدّل إعدادات التطبيق' },
  'store.changed': { en: 'changed the settings of', ar: 'عدّل إعدادات' },
  'store.created': { en: 'created the store', ar: 'أنشأ المتجر' },
  'website.added': { en: 'added the website', ar: 'أضاف الموقع' },
  'website.removed': { en: 'removed the website', ar: 'حذف الموقع' },
};

export const languageNames: Text = { en: 'English', ar: 'العربية' };
