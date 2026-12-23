import { type PointerEvent } from 'react';
import {
  ChartFrame,
  ChartTable,
  Legend,
  Spoken,
  Tooltip,
  useChartWords,
  useHidden,
  useReader,
  words,
  type ChartBase,
  type TipRow,
} from './frame.js';
import {
  across,
  axisFormat,
  barPath,
  fitLabel,
  foldTail,
  labelled,
  slotClass,
  SERIES_COLOURS,
  valueScale,
} from './maths.js';
import { spoken } from './time.js';

/** One set of bars: a value for each category (null where there is none). */
export interface BarSeries {
  id: string;
  name: string;
  values: (number | null)[];
}

const OTHER = '__other';
const TOP = 12;
const BOTTOM = 26;
const GAP = 2;

/**
 * Amounts side by side: columns standing up, or bars lying down for long names. Several series stand in groups, or
 * stack into one bar each. Bars stay thin, start from zero, and round only at their data end.
 */
export function BarChart({
  categories,
  series,
  layout = 'vertical',
  stacked = false,
  categoryName,
  ...base
}: ChartBase & {
  categories: string[];
  series: BarSeries[];
  /** Horizontal bars leave room for long names, such as products. */
  layout?: 'vertical' | 'horizontal';
  stacked?: boolean;
  /** The heading over the names in the table, such as "Product". */
  categoryName?: string;
}) {
  const { say, language, rightToLeft, value } = useChartWords(base.measure);
  const { hidden, toggle } = useHidden();
  const upright = layout === 'vertical';
  const count = categories.length;
  const kept = foldTail(
    series,
    SERIES_COLOURS,
    (one) => one.values.reduce<number>((sum, each) => sum + Math.abs(each ?? 0), 0),
    (rest) => ({
      id: OTHER,
      name: say(words.other),
      values: categories.map((_, index) =>
        rest.some((one) => one.values[index] != null)
          ? rest.reduce((sum, one) => sum + (one.values[index] ?? 0), 0)
          : null,
      ),
    }),
  ).map(({ item, slot }) => ({ ...item, slot }));
  const shown = kept.filter((one) => !hidden.has(one.id));
  const hasData = count > 0 && series.some((one) => one.values.some((each) => each != null));
  const reader = useReader(count, rightToLeft, !upright);
  const groups = stacked ? 1 : Math.max(1, shown.length);
  const row = upright ? 0 : !stacked && groups > 1 ? groups * 12 + (groups - 1) * GAP + 16 : 36;
  const labelValues = !upright && !stacked && shown.length === 1;
  const height = upright ? (base.height ?? 240) : TOP + count * row + (labelValues ? 4 : BOTTOM);

  const table = () => (
    <ChartTable
      label={base.title}
      head={[
        categoryName ?? say({ en: 'Name', ar: 'الاسم' }),
        ...kept.map((one) => one.name),
        ...(stacked && kept.length > 1 ? [say(words.total)] : []),
      ]}
      rows={categories.map((category, index) => ({
        key: `${index}`,
        cells: [
          category,
          ...kept.map((one) => value(one.values[index])),
          ...(stacked && kept.length > 1 ? [value(kept.reduce((sum, one) => sum + (one.values[index] ?? 0), 0))] : []),
        ],
      }))}
    />
  );

  return (
    <ChartFrame
      base={base}
      hasData={hasData}
      minHeight={height}
      table={table}
      legend={<Legend items={kept} hidden={hidden} toggle={toggle} mark="block" />}
    >
      {(width) => {
        // Every bar's ends along the value axis: stacked ones sit on the ones below, split by a gap of the card.
        const spans = categories.map((_, index) => {
          let up = 0;
          let down = 0;
          return shown.map((one) => {
            const amount = one.values[index] ?? 0;
            if (!stacked) return { from: 0, to: amount };
            const from = amount >= 0 ? up : down;
            if (amount >= 0) up += amount;
            else down += amount;
            return { from, to: from + amount };
          });
        });
        const all = spans.flat().flatMap(({ from, to }) => [from, to]);
        const tipText = (index: number) => value(Math.max(...shown.map((one) => one.values[index] ?? 0)), 'short');

        let labelRoom = 0;
        let endRoom = 12;
        if (!upright) {
          const longest = Math.max(...categories.map((category) => category.length)) * 6.4 + 12;
          labelRoom = Math.min(longest, width * 0.38, 180);
          if (labelValues) endRoom = Math.max(...categories.map((_, index) => tipText(index).length)) * 6.4 + 12;
        }
        const valueRange: [number, number] = upright
          ? [height - BOTTOM, TOP + (base.measure.kind === 'money' ? 8 : 0)]
          : across(width, labelRoom, endRoom, rightToLeft);
        const { scale: v, ticks } = valueScale(all, valueRange);
        const tickText = axisFormat(base.measure, language, ticks);
        const axisWidth = upright ? Math.max(...ticks.map((tick) => tickText(tick).length)) * 6.4 + 12 : 0;

        // The categories: across the bottom for columns (right to left in Arabic), down the side for bars.
        const [start, end] = upright ? across(width, axisWidth, 12, rightToLeft) : [TOP, TOP + count * row];
        const band = Math.abs(end - start) / Math.max(1, count);
        const bandStart = (index: number) =>
          upright && rightToLeft ? start - (index + 1) * band : Math.min(start, end) + index * band;
        const thick = upright
          ? Math.max(2, Math.min(24, stacked ? band * 0.6 : (band * 0.7 - (groups - 1) * GAP) / groups))
          : !stacked && groups > 1
            ? 12
            : 20;
        const groupSize = stacked ? thick : groups * thick + (groups - 1) * GAP;
        const place = (index: number, member: number) => {
          const first = bandStart(index) + (band - groupSize) / 2;
          const order = upright && rightToLeft ? groups - 1 - member : member;
          return first + (stacked ? 0 : order * (thick + GAP));
        };

        const read = (event: PointerEvent<SVGSVGElement>) => {
          const box = event.currentTarget.getBoundingClientRect();
          const at = upright ? event.clientX - box.left : event.clientY - box.top;
          const low = Math.min(start, end);
          if (at < low || at > Math.max(start, end)) return reader.setActive(null);
          const index = Math.floor((at - low) / band);
          reader.setActive(upright && rightToLeft ? count - 1 - index : index);
        };
        const active = reader.active;
        const zero = v(0);

        const bars = categories.map((_, index) =>
          shown.map((one, member) => {
            const span = spans[index]![member]!;
            if (span.to === span.from) return null;
            // In a stack, the parts after the first leave a gap, and only the outer part gets the rounded end.
            const sameSide = spans[index]!.filter(
              (each) => each.to !== each.from && Math.sign(each.to - each.from) === Math.sign(span.to - span.from),
            );
            const outer = !stacked || sameSide[sameSide.length - 1] === span;
            const inner = stacked && sameSide[0] !== span;
            const toward = Math.sign(v(span.to) - v(span.from));
            const foot = v(span.from) + (inner ? toward * GAP : 0);
            if (Math.sign(v(span.to) - foot) !== toward) return null;
            return (
              <path
                key={one.id}
                d={barPath({
                  along: upright ? 'y' : 'x',
                  base: foot,
                  end: v(span.to),
                  from: place(index, member),
                  size: thick,
                  radius: outer ? 4 : 0,
                })}
                className={`chart-bar ${slotClass(one.slot)}`}
              />
            );
          }),
        );

        // Names under columns skip some rather than shrink, so each one shown is whole where it can be.
        const longestName = Math.max(...categories.map((category) => category.length)) * 6.4 + 10;
        const every = upright
          ? labelled(count, Math.abs(end - start), Math.max(36, Math.min(longestName, 120), band))
          : [];
        const step = every.length > 1 ? every[1]! - every[0]! : 1;
        const tip: TipRow[] =
          active === null
            ? []
            : [
                ...shown.map((one) => ({
                  key: one.id,
                  slot: one.slot,
                  value: value(one.values[active]),
                  name: one.name,
                })),
                ...(stacked && shown.length > 1
                  ? [
                      {
                        key: 'total',
                        slot: null,
                        value: value(shown.reduce((sum, one) => sum + (one.values[active] ?? 0), 0)),
                        name: say(words.total),
                      },
                    ]
                  : []),
              ];
        const tipX =
          active === null
            ? 0
            : upright
              ? bandStart(active) + band / 2
              : v(Math.max(...spans[active]!.map((span) => span.to)));

        return (
          <div className="chart-plot" {...reader.focusProps} aria-label={`${base.title}. ${say(words.keys)}`}>
            <svg
              width={width}
              height={height}
              role="presentation"
              onPointerMove={read}
              onPointerDown={read}
              onPointerLeave={() => !reader.focused && reader.setActive(null)}
            >
              {upright && base.measure.kind === 'money' ? (
                <text
                  x={rightToLeft ? width - axisWidth + 8 : axisWidth - 8}
                  y={8}
                  textAnchor={rightToLeft ? 'start' : 'end'}
                  className="chart-unit"
                >
                  {base.measure.currency}
                </text>
              ) : null}
              {labelValues
                ? null
                : ticks.map((tick) =>
                    upright ? (
                      <g key={tick}>
                        <line
                          className={tick === 0 ? 'chart-base' : 'chart-grid'}
                          x1={Math.min(start, end)}
                          x2={Math.max(start, end)}
                          y1={v(tick)}
                          y2={v(tick)}
                        />
                        <text
                          x={rightToLeft ? width - axisWidth + 8 : axisWidth - 8}
                          y={v(tick)}
                          dy="0.32em"
                          textAnchor={rightToLeft ? 'start' : 'end'}
                        >
                          {tickText(tick)}
                        </text>
                      </g>
                    ) : (
                      <g key={tick}>
                        <line
                          className={tick === 0 ? 'chart-base' : 'chart-grid'}
                          x1={v(tick)}
                          x2={v(tick)}
                          y1={TOP}
                          y2={TOP + count * row}
                        />
                        <text x={v(tick)} y={height - 8} textAnchor="middle">
                          {tickText(tick)}
                        </text>
                      </g>
                    ),
                  )}
              {labelValues ? <line className="chart-base" x1={zero} x2={zero} y1={TOP} y2={TOP + count * row} /> : null}

              {categories.map((category, index) => (
                <g key={index} className={active !== null && active !== index ? 'chart-quiet' : undefined}>
                  {upright ? (
                    every.includes(index) ? (
                      <text x={bandStart(index) + band / 2} y={height - 8} textAnchor="middle">
                        <title>{category}</title>
                        {fitLabel(category, band * step - 6)}
                      </text>
                    ) : null
                  ) : (
                    <text
                      x={rightToLeft ? width - 4 : 4}
                      y={bandStart(index) + band / 2}
                      dy="0.32em"
                      textAnchor={rightToLeft ? 'end' : 'start'}
                      className="chart-name"
                    >
                      <title>{category}</title>
                      {fitLabel(category, labelRoom - 12)}
                    </text>
                  )}
                  {bars[index]}
                  {labelValues && shown[0]!.values[index] != null ? (
                    <text
                      x={v(shown[0]!.values[index]!) + (rightToLeft === shown[0]!.values[index]! >= 0 ? -6 : 6)}
                      y={bandStart(index) + band / 2}
                      dy="0.32em"
                      textAnchor={rightToLeft === shown[0]!.values[index]! >= 0 ? 'end' : 'start'}
                      className="chart-end"
                    >
                      {value(shown[0]!.values[index], 'short')}
                    </text>
                  ) : null}
                </g>
              ))}
            </svg>
            {active !== null ? (
              <Tooltip
                x={tipX}
                width={width}
                {...(upright ? {} : { y: bandStart(active) + band, height })}
                title={categories[active]!}
                rows={tip}
              />
            ) : null}
            <Spoken text={active === null ? '' : spoken(categories[active]!, tip)} />
          </div>
        );
      }}
    </ChartFrame>
  );
}
