import type { StoreTx } from '@commerce/core';
import type { Type } from '@nestjs/common';
import { products } from './tables.js';
import { ProductVariants } from './variants.js';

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
    'Washed linen cover with a hidden zip, in three colours and two sizes.',
    'غطاء من الكتان المغسول بسحّاب مخفي، بثلاثة ألوان ومقاسين.',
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

export async function demoProducts(tx: StoreTx, get: <T>(service: Type<T>) => T): Promise<void> {
  const made = await tx
    .insert(products)
    .values(
      GOODS.map(([slug, en, ar, price, enText, arText]) => ({
        storeId: tx.storeId,
        slug,
        title: { en, ar },
        description: { en: enText, ar: arText },
        price,
        status: 'active' as const,
        imageUrl: `/assets/demo/${slug}.svg`,
      })),
    )
    .returning();
  const variants = get(ProductVariants);
  for (const product of made) await variants.first(tx, product.id);
  // The cushion comes in colours and sizes; the large one costs more.
  const cushion = made.find((product) => product.slug === 'linen-cushion')!;
  await variants.setOptions(tx, cushion, {
    options: [
      {
        name: { en: 'Colour', ar: 'اللون' },
        kind: 'colour',
        values: [
          { name: { en: 'Sand', ar: 'رملي' }, swatch: '#d9c7a7' },
          { name: { en: 'Olive', ar: 'زيتي' }, swatch: '#6b6b3a' },
          { name: { en: 'Navy', ar: 'كحلي' }, swatch: '#1f3a5f' },
        ],
      },
      {
        name: { en: 'Size', ar: 'المقاس' },
        kind: 'plain',
        values: [{ name: { en: '40 × 40 cm', ar: '40 × 40 سم' } }, { name: { en: '50 × 50 cm', ar: '50 × 50 سم' } }],
      },
    ],
  });
  const sizes = (await variants.of(tx, [cushion])).get(cushion.id)!.variants;
  await variants.change(tx, cushion, {
    variants: sizes.map((variant, i) => ({
      id: variant.id,
      sku: `CUSH-${(variant.title['en'] ?? '')
        .replace(/ cm$/, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .toUpperCase()}`,
      ...(i % 2 === 1 ? { price: 14900 } : {}),
    })),
  });
}
