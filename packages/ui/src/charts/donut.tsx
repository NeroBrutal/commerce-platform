import { arc, pie, type PieArcDatum } from 'd3-shape';
import { ChartFrame, ChartTable, Spoken, useChartWords, useReader, words, type ChartBase } from './frame.js';
import { foldTail, slotClass } from './maths.js';

/** One part of a whole. Parts at zero or below are left out: a ring cannot show them. */
export interface Part {
  id: string;
  name: string;
  value: number;
}

const OTHER = '__other';

/**
 * One whole split into a few parts, read at a glance. Past `room` parts the smallest fold into "Other". The middle
 * shows the total, or the part being read. To compare parts with one another, bars lying down read better.
 */
export function DonutChart({ parts, room = 6, ...base }: ChartBase & { parts: Part[]; room?: number }) {
  const { say, language, rightToLeft, value } = useChartWords(base.measure);
  const positive = parts.filter((part) => part.value > 0);
  const kept = foldTail(
    positive,
    room,
    (part) => part.value,
    (rest) => ({ id: OTHER, name: say(words.other), value: rest.reduce((sum, part) => sum + part.value, 0) }),
  ).map(({ item, slot }) => ({ ...item, slot }));
  const total = kept.reduce((sum, part) => sum + part.value, 0);
  const share = (amount: number) =>
    new Intl.NumberFormat(language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', {
      style: 'percent',
      maximumFractionDigits: amount / total < 0.1 ? 1 : 0,
    }).format(amount / total);
  const reader = useReader(kept.length, rightToLeft);
  const size = 168;
  const height = base.height ?? size;

  const table = () => (
    <ChartTable
      label={base.title}
      head={[say({ en: 'Name', ar: 'الاسم' }), say({ en: 'Amount', ar: 'القيمة' }), say(words.share)]}
      rows={[
        ...kept.map((part) => ({ key: part.id, cells: [part.name, value(part.value), share(part.value)] })),
        { key: 'total', cells: [say(words.total), value(total), share(total)] },
      ]}
    />
  );

  return (
    <ChartFrame base={base} hasData={total > 0} minHeight={height} table={table}>
      {() => {
        const outer = size / 2;
        const slices = pie<(typeof kept)[number]>()
          .value((part) => part.value)
          .sort(null)
          .startAngle(0)
          .endAngle(rightToLeft ? -2 * Math.PI : 2 * Math.PI)
          .padAngle(kept.length > 1 ? 2 / outer : 0)(kept);
        const ring = arc<PieArcDatum<(typeof kept)[number]>>()
          .innerRadius(outer * 0.7)
          .outerRadius(outer)
          .cornerRadius(2);
        const active = reader.active;
        const reading = active === null ? null : kept[active]!;
        return (
          <div className="chart-donut">
            <div
              className="chart-plot chart-ring"
              {...reader.focusProps}
              aria-label={`${base.title}. ${say(words.keys)}`}
              onPointerLeave={() => !reader.focused && reader.setActive(null)}
            >
              <svg width={size} height={size} viewBox={`${-outer} ${-outer} ${size} ${size}`} role="presentation">
                {slices.map((slice, index) => (
                  <path
                    key={slice.data.id}
                    d={ring(slice) ?? ''}
                    className={`chart-slice ${slotClass(slice.data.slot)}${active !== null && active !== index ? ' chart-quiet' : ''}`}
                    onPointerEnter={() => reader.setActive(index)}
                    onPointerDown={() => reader.setActive(index)}
                  />
                ))}
              </svg>
              <p className="chart-ring-middle" aria-hidden>
                <strong>{value(reading ? reading.value : total, 'auto')}</strong>
                <span>
                  <bdi>{reading ? `${reading.name} · ${share(reading.value)}` : say(words.total)}</bdi>
                </span>
              </p>
            </div>
            <ul className="chart-parts">
              {kept.map((part, index) => (
                <li
                  key={part.id}
                  className={active === index ? 'chart-part-active' : undefined}
                  onPointerEnter={() => reader.setActive(index)}
                  onPointerLeave={() => !reader.focused && reader.setActive(null)}
                >
                  <i className={`chart-key chart-key-block ${slotClass(part.slot)}`} aria-hidden />
                  <bdi className="chart-part-name" title={part.name}>
                    {part.name}
                  </bdi>
                  <span className="chart-part-value">{value(part.value, 'auto')}</span>
                  <span className="chart-part-share">{share(part.value)}</span>
                </li>
              ))}
            </ul>
            <Spoken text={reading ? `${reading.name}: ${value(reading.value)}, ${share(reading.value)}` : ''} />
          </div>
        );
      }}
    </ChartFrame>
  );
}
