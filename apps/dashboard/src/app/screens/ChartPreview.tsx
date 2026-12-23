/*
 * Every chart of the kit in every state, with made-up figures, for checking how they look at each size, in both
 * themes and both languages. Shown only while the dashboard runs in development (`npm run dev`), never in a build.
 */
import {
  ApiError,
  BarChart,
  DonutChart,
  Figures,
  Page,
  Panel,
  TimeChart,
  useDashboard,
  type Text,
  type TimeSeries,
} from '@commerce/ui';

const text = {
  title: { en: 'Chart preview', ar: 'معاينة الرسوم' },
  note: {
    en: 'Made-up figures, to check how every chart looks. Only shown in development.',
    ar: 'أرقام مختلقة، للتحقق من شكل كل رسم. تظهر أثناء التطوير فقط.',
  },
  month: { en: 'This month', ar: 'هذا الشهر' },
  vsLastMonth: { en: 'vs last month', ar: 'مقابل الشهر الماضي' },
  sales: { en: 'Sales', ar: 'المبيعات' },
  orders: { en: 'Orders', ar: 'الطلبات' },
  returns: { en: 'Returns', ar: 'المرتجعات' },
  average: { en: 'Average order', ar: 'متوسط الطلب' },
  visitors: { en: 'Visitors', ar: 'الزوار' },
  loadingFigures: { en: 'Figures while loading', ar: 'الأرقام أثناء التحميل' },
  salesDays: { en: 'Sales, last 30 days', ar: 'المبيعات، آخر 30 يومًا' },
  salesDaysNote: { en: 'Against the 30 days before', ar: 'مقارنة بالثلاثين يومًا التي قبلها' },
  byChannel: { en: 'Sales by channel', ar: 'المبيعات حسب القناة' },
  ordersStacked: { en: 'Orders by channel, stacked', ar: 'الطلبات حسب القناة، متراكمة' },
  profit: { en: 'Profit after refunds', ar: 'الربح بعد المبالغ المستردة' },
  profitNote: { en: 'Falls below zero on some days', ar: 'ينخفض تحت الصفر في بعض الأيام' },
  many: { en: 'Sales by city (11 cities)', ar: 'المبيعات حسب المدينة (11 مدينة)' },
  manyNote: { en: 'Past eight, the smallest fold into Other', ar: 'بعد ثماني مدن، تُجمع الأصغر في أخرى' },
  onePoint: { en: 'Sales today', ar: 'مبيعات اليوم' },
  months: { en: 'Sales by month', ar: 'المبيعات حسب الشهر' },
  monthsBars: { en: 'Sales by month, this year and last', ar: 'المبيعات حسب الشهر، هذا العام والماضي' },
  stackedBars: { en: 'Orders by channel each month', ar: 'الطلبات حسب القناة كل شهر' },
  products: { en: 'Best-selling products', ar: 'المنتجات الأكثر مبيعًا' },
  stock: { en: 'Stock change this week', ar: 'تغير المخزون هذا الأسبوع' },
  countries: { en: 'Sales by country', ar: 'المبيعات حسب البلد' },
  sources: { en: 'Visitors by source (9 sources)', ar: 'الزوار حسب المصدر (9 مصادر)' },
  loading: { en: 'Loading for the first time', ar: 'تحميل لأول مرة' },
  refreshing: { en: 'Loading again, figures kept', ar: 'إعادة التحميل مع بقاء الأرقام' },
  empty: { en: 'Nothing yet', ar: 'لا شيء بعد' },
  broken: { en: 'Could not load', ar: 'تعذر التحميل' },
  product: { en: 'Product', ar: 'المنتج' },
} satisfies Record<string, Text>;

const named = (en: string, ar: string): Text => ({ en, ar });
const channels = [
  named('Online shop', 'المتجر الإلكتروني'),
  named('Shop in Dubai', 'متجر دبي'),
  named('Marketplaces', 'الأسواق الإلكترونية'),
];
const cities = [
  named('Dubai', 'دبي'),
  named('Abu Dhabi', 'أبوظبي'),
  named('Sharjah', 'الشارقة'),
  named('Riyadh', 'الرياض'),
  named('Jeddah', 'جدة'),
  named('Doha', 'الدوحة'),
  named('Kuwait City', 'مدينة الكويت'),
  named('Muscat', 'مسقط'),
  named('Manama', 'المنامة'),
  named('Al Ain', 'العين'),
  named('Ajman', 'عجمان'),
];
const products = [
  named('Cedar and salt body wash, large bottle (1 litre)', 'غسول الجسم بالأرز والملح، عبوة كبيرة (1 لتر)'),
  named('Rose oil', 'زيت الورد'),
  named('Hand cream with shea butter and oud', 'كريم اليدين بزبدة الشيا والعود'),
  named('Gift set', 'مجموعة هدايا'),
  named('Sea salt scrub', 'مقشر ملح البحر'),
  named('Travel-size shampoo', 'شامبو بحجم السفر'),
];

/** The same made-up figures on every visit, so screenshots compare. */
const wave = (count: number, base: number, swing: number, seed: number) =>
  Array.from({ length: count }, (_, index) =>
    Math.round(base + swing * Math.sin((index + seed) / 2.3) + (swing / 3) * Math.cos((index * seed) / 1.7)),
  );
const days = (count: number, from = '2026-11-24') =>
  Array.from({ length: count }, (_, index) => {
    const day = new Date(`${from}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + index);
    return day.toISOString().slice(0, 10);
  });
const months = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`);

export function ChartPreview() {
  const { say, store, language } = useDashboard();
  const money = { kind: 'money', currency: store.currency } as const;
  const count = { kind: 'number' } as const;
  const thirty = days(30);
  const monthNames = months.map((month) =>
    new Intl.DateTimeFormat(language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', {
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(`${month}-01`)),
  );
  const channelSeries = (base: number, swing: number): TimeSeries[] =>
    channels.map((name, index) => ({
      id: name.en,
      name: say(name),
      values: wave(30, base / (index + 1), swing / (index + 1), index + 2),
    }));
  const broken = new ApiError(503, 'unavailable', say(text.broken), {}, '01J0PREVIEW0000000000000000');

  return (
    <Page title={say(text.title)} note={say(text.note)}>
      <div className="stack">
        <Panel title={say(text.month)}>
          <Figures
            earlierLabel={say(text.vsLastMonth)}
            items={[
              {
                id: 'sales',
                label: say(text.sales),
                value: 12_412_550,
                earlier: 11_040_000,
                measure: money,
                trend: wave(12, 900, 200, 1),
                to: '/',
              },
              {
                id: 'orders',
                label: say(text.orders),
                value: 1_284,
                earlier: 1_310,
                measure: count,
                trend: wave(12, 100, 30, 3),
              },
              { id: 'returns', label: say(text.returns), value: 46, earlier: 31, measure: count, goodWhen: 'down' },
              {
                id: 'average',
                label: say(text.average),
                value: 9_667,
                earlier: 9_667,
                measure: money,
                goodWhen: 'either',
              },
              { id: 'visitors', label: say(text.visitors), value: 48_230, measure: count },
            ]}
          />
        </Panel>
        <Panel title={say(text.loadingFigures)}>
          <Figures
            loading
            earlierLabel={say(text.vsLastMonth)}
            items={[
              { id: 'sales', label: say(text.sales), value: null, measure: money },
              { id: 'orders', label: say(text.orders), value: null, measure: count },
            ]}
          />
        </Panel>

        <TimeChart
          title={say(text.salesDays)}
          note={say(text.salesDaysNote)}
          measure={money}
          dates={thirty}
          earlierDates={days(30, '2026-10-25')}
          step="day"
          area
          series={[
            {
              id: 'sales',
              name: say(text.sales),
              values: wave(30, 420_000, 160_000, 1),
              earlier: wave(30, 360_000, 120_000, 4),
            },
          ]}
        />

        <div className="preview-grid">
          <TimeChart
            title={say(text.byChannel)}
            measure={money}
            dates={thirty}
            step="day"
            series={channelSeries(500_000, 150_000)}
          />
          <TimeChart
            title={say(text.ordersStacked)}
            measure={count}
            dates={thirty}
            step="day"
            stacked
            series={channelSeries(60, 20)}
          />
          <TimeChart
            title={say(text.profit)}
            note={say(text.profitNote)}
            measure={money}
            dates={thirty}
            step="day"
            series={[{ id: 'profit', name: say(text.profit), values: wave(30, 40_000, 120_000, 5) }]}
          />
          <TimeChart
            title={say(text.many)}
            note={say(text.manyNote)}
            measure={money}
            dates={thirty}
            step="day"
            series={cities.map((city, index) => ({
              id: city.en,
              name: say(city),
              values: wave(30, 400_000 / (index + 1), 80_000 / (index + 1), index),
            }))}
          />
          <TimeChart
            title={say(text.onePoint)}
            measure={money}
            dates={['2026-12-23']}
            step="day"
            series={[{ id: 'sales', name: say(text.sales), values: [312_500] }]}
          />
          <TimeChart
            title={say(text.months)}
            measure={money}
            dates={months}
            step="month"
            area
            series={[{ id: 'sales', name: say(text.sales), values: [...wave(11, 9_000_000, 2_500_000, 2), null] }]}
          />

          <BarChart
            title={say(text.monthsBars)}
            measure={money}
            categories={monthNames}
            series={[
              { id: 'now', name: '2026', values: wave(12, 9_000_000, 2_500_000, 2) },
              { id: 'before', name: '2025', values: wave(12, 7_000_000, 2_000_000, 5) },
            ]}
          />
          <BarChart
            title={say(text.stackedBars)}
            measure={count}
            categories={monthNames}
            stacked
            series={channels.map((name, index) => ({
              id: name.en,
              name: say(name),
              values: wave(12, 900 / (index + 1), 250 / (index + 1), index + 1),
            }))}
          />
          <BarChart
            title={say(text.products)}
            measure={money}
            layout="horizontal"
            categoryName={say(text.product)}
            categories={products.map((product) => say(product))}
            series={[
              {
                id: 'sales',
                name: say(text.sales),
                values: [4_812_000, 3_120_500, 2_400_000, 1_250_000, 640_000, 98_000],
              },
            ]}
          />
          <BarChart
            title={say(text.stock)}
            measure={count}
            layout="horizontal"
            categoryName={say(text.product)}
            categories={products.map((product) => say(product))}
            series={[{ id: 'change', name: say(text.stock), values: [120, -45, 30, -12, 0, 64] }]}
          />

          <DonutChart
            title={say(text.countries)}
            measure={money}
            parts={[
              { id: 'ae', name: say(named('United Arab Emirates', 'الإمارات العربية المتحدة')), value: 8_412_000 },
              { id: 'sa', name: say(named('Saudi Arabia', 'السعودية')), value: 2_960_000 },
              { id: 'kw', name: say(named('Kuwait', 'الكويت')), value: 1_040_550 },
            ]}
          />
          <DonutChart
            title={say(text.sources)}
            measure={count}
            parts={[
              ['search', 'Search', 'البحث', 18_200],
              ['direct', 'Direct', 'مباشر', 12_400],
              ['instagram', 'Instagram', 'إنستغرام', 8_100],
              ['email', 'Email', 'البريد الإلكتروني', 4_300],
              ['whatsapp', 'WhatsApp', 'واتساب', 2_900],
              ['tiktok', 'TikTok', 'تيك توك', 1_100],
              ['ads', 'Ads', 'الإعلانات', 700],
              ['partners', 'Partners', 'الشركاء', 330],
              ['other', 'Elsewhere', 'أماكن أخرى', 200],
            ].map(([id, en, ar, value]) => ({
              id: id as string,
              name: say(named(en as string, ar as string)),
              value: value as number,
            }))}
          />

          <TimeChart title={say(text.loading)} measure={money} dates={[]} step="day" series={[]} loading />
          <TimeChart
            title={say(text.refreshing)}
            measure={money}
            dates={thirty}
            step="day"
            loading
            series={[{ id: 'sales', name: say(text.sales), values: wave(30, 420_000, 160_000, 1) }]}
          />
          <BarChart title={say(text.empty)} measure={count} categories={[]} series={[]} />
          <DonutChart title={say(text.broken)} measure={money} parts={[]} error={broken} retry={() => undefined} />
        </div>
      </div>
    </Page>
  );
}
