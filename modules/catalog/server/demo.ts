import type { StoreTx } from '@commerce/core';
import { products } from './tables.js';

/** Invented goods for the demo store. Prices are in the smallest unit of its currency. */
const GOODS: [slug: string, en: string, ar: string, price: number, enText: string, arText: string][] = [
  [
    'sea-salt-candle',
    'Sea salt candle',
    'شمعة ملح البحر',
    8900,
    'Coconut wax with sea salt and sage. Burns for about 40 hours.',
    'شمع جوز الهند مع ملح البحر والمريمية. تدوم نحو 40 ساعة.',
  ],
  [
    'cedar-wood-tray',
    'Cedar wood tray',
    'صينية من خشب الأرز',
    16500,
    'One piece of cedar, oiled by hand. Wipe clean with a damp cloth.',
    'قطعة واحدة من خشب الأرز مدهونة يدوياً بالزيت. تُمسح بقطعة قماش رطبة.',
  ],
  [
    'stoneware-mug',
    'Stoneware mug',
    'كوب من الخزف الحجري',
    6500,
    'Holds 320 ml. Safe in the dishwasher and the microwave.',
    'سعة 320 مل. آمن في غسالة الأطباق والميكروويف.',
  ],
  [
    'linen-cushion',
    'Linen cushion',
    'وسادة من الكتان',
    12900,
    'Washed linen cover, 50 by 50 cm, with a hidden zip.',
    'غطاء من الكتان المغسول، 50 × 50 سم، بسحّاب مخفي.',
  ],
  [
    'olive-oil-soap',
    'Olive oil soap',
    'صابون زيت الزيتون',
    2900,
    'A plain, unscented bar made with olive oil. 120 g.',
    'قطعة صابون بسيطة بلا عطر مصنوعة من زيت الزيتون. 120 غ.',
  ],
  [
    'glass-carafe',
    'Glass carafe',
    'إبريق زجاجي',
    11000,
    'Clear glass, one litre, with a cork stopper.',
    'زجاج شفاف بسعة لتر واحد مع سدادة من الفلين.',
  ],
  [
    'woven-basket',
    'Woven basket',
    'سلة منسوجة',
    14500,
    'Palm leaf, woven by hand. 35 cm wide with two handles.',
    'من سعف النخيل، منسوجة يدوياً. عرضها 35 سم ولها مقبضان.',
  ],
  [
    'brass-incense-holder',
    'Brass incense holder',
    'مبخرة نحاسية',
    9800,
    'Solid brass that darkens gently with use.',
    'نحاس مصمت يغمق لونه بلطف مع الاستخدام.',
  ],
];

export async function demoProducts(tx: StoreTx): Promise<void> {
  await tx.insert(products).values(
    GOODS.map(([slug, en, ar, price, enText, arText]) => ({
      storeId: tx.storeId,
      slug,
      title: { en, ar },
      description: { en: enText, ar: arText },
      price,
      status: 'active' as const,
      imageUrl: `/assets/demo/${slug}.svg`,
    })),
  );
}
