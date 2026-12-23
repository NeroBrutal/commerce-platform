export interface Permission {
  /** `area.action`, such as `products.edit`. */
  id: string;
  /** Shown to the person choosing what a role may do. */
  label: Record<'en' | 'ar', string>;
  /**
   * It gives access to the store, as making an agent key does: the built-in Manager does not get it, so only the owner
   * hands it out, to whichever role they choose.
   */
  ownerOnly?: boolean;
}

export const CORE_PERMISSIONS: Permission[] = [
  { id: 'store.edit', label: { en: 'Change store settings', ar: 'تعديل إعدادات المتجر' } },
  { id: 'team.view', label: { en: 'See the team and its roles', ar: 'عرض الفريق وأدواره' } },
  {
    id: 'team.edit',
    label: { en: 'Add people and change roles', ar: 'إضافة أشخاص وتعديل الأدوار' },
    ownerOnly: true,
  },
  { id: 'activity.view', label: { en: 'See the activity log', ar: 'عرض سجل النشاط' } },
  {
    id: 'agents.edit',
    label: { en: 'Make and cancel agent keys', ar: 'إنشاء مفاتيح الوكلاء وإلغاؤها' },
    ownerOnly: true,
  },
  {
    id: 'agents.approve',
    label: { en: 'Approve what agents ask to do', ar: 'الموافقة على ما يطلبه الوكلاء' },
  },
  {
    id: 'media.view',
    label: { en: 'See pictures and files', ar: 'عرض الصور والملفات' },
  },
  {
    id: 'media.edit',
    label: { en: 'Upload, rename and delete pictures and files', ar: 'رفع الصور والملفات وإعادة تسميتها وحذفها' },
  },
  {
    id: 'dashboards.edit',
    label: { en: 'Make and change the dashboards everyone sees', ar: 'إنشاء لوحات المتجر المشتركة وتعديلها' },
  },
  {
    id: 'reports.schedule',
    label: { en: 'Send reports to the team on a schedule', ar: 'إرسال التقارير إلى الفريق حسب جدول' },
  },
  {
    id: 'connectors.edit',
    label: { en: 'Set up payment, delivery and message services', ar: 'إعداد خدمات الدفع والتوصيل والرسائل' },
  },
];

/** Held only by the built-in Owner role: every permission, including ones added later. */
export const EVERYTHING = '*';

export function can(held: readonly string[], permission: string): boolean {
  return held.includes(EVERYTHING) || held.includes(permission);
}

/** Nobody can hand out more than they hold themselves. */
export function canGive(held: readonly string[], given: readonly string[]): boolean {
  return given.every((permission) => can(held, permission));
}

/** The permissions the running app knows, collected from core and every module. */
export class PermissionCatalog {
  constructor(readonly all: readonly Permission[]) {
    const ids = all.map((p) => p.id);
    const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
    if (repeated) throw new Error(`Permission "${repeated}" is defined twice`);
  }

  unknown(ids: readonly string[]): string[] {
    const known = new Set(this.all.map((p) => p.id));
    return ids.filter((id) => !known.has(id));
  }

  builtInRoles(): { name: string; permissions: string[] }[] {
    const ids = this.all.map((p) => p.id);
    const ownerOnly = new Set(this.all.filter((p) => p.ownerOnly).map((p) => p.id));
    return [
      { name: 'Owner', permissions: [EVERYTHING] },
      // Who has access, people or agents, is the owner's to decide.
      { name: 'Manager', permissions: ids.filter((id) => !ownerOnly.has(id)) },
      { name: 'Viewer', permissions: ids.filter((id) => id.endsWith('.view') && id !== 'activity.view') },
    ];
  }
}
