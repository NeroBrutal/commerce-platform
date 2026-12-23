import type { Language } from './shop.js';

/** The website's own words. Product and store texts come from the API. */
export const words = {
  en: {
    direction: 'ltr',
    other: { language: 'ar', label: 'العربية' },
    all: 'Everything we sell',
    none: 'Nothing is on sale right now',
    noneNote: 'Please come back soon.',
    more: 'More',
    back: 'All products',
    unavailable: 'not in this combination',
    notFound: 'This page is not here',
    notFoundNote: 'The product may no longer be sold.',
    skip: 'Skip to the page',
  },
  ar: {
    direction: 'rtl',
    other: { language: 'en', label: 'English' },
    all: 'كل منتجاتنا',
    none: 'لا توجد منتجات معروضة الآن',
    noneNote: 'نرجو زيارتنا مرة أخرى قريباً.',
    more: 'المزيد',
    back: 'كل المنتجات',
    unavailable: 'غير متوفر بهذا الاختيار',
    notFound: 'هذه الصفحة غير موجودة',
    notFoundNote: 'ربما لم يعد المنتج معروضاً.',
    skip: 'الانتقال إلى المحتوى',
  },
} as const satisfies Record<Language, object>;
