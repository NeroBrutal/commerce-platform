import { area, curveMonotoneX, line, stack, stackOffsetDiverging } from 'd3-shape';
import { scaleLinear } from 'd3-scale';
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
  change,
  dateLabel,
  foldTail,
  formatChange,
  labelled,
  slotClass,
  SERIES_COLOURS,
  valueScale,
  type Step,
} from './maths.js';

/** One line: a value for each date (null where there is none), and the same dates of the earlier period if wanted. */
export interface TimeSeries {
  id: string;
  name: string;
  values: (number | null)[];
  earlier?: (number | null)[];
}

const OTHER = '__other';
const TOP = 12;
const BOTTOM = 26;

/**
 * Values over time: one line or several, an area for a single series, or areas stacked into a whole. The earlier
 * period runs behind as a quiet dashed line, point for point.
 */
export function TimeChart({
  dates,
  step,
  series,
  area: filled = false,
  stacked = false,
  earlierDates,
  ...base
}: ChartBase & {
  /** The date of each point, as ISO text ("2026-12-01"). */
  dates: string[];
  step: Step;
  series: TimeSeries[];
  /** A soft wash under the line. Best with one series. */
  area?: boolean;
  /** Areas on top of one another, each a part of the whole. Earlier periods are not drawn then. */
  stacked?: boolean;
  /** The matching dates of the earlier period, for the tooltip and the table. */
  earlierDates?: string[];
}) {
  const { say, language, rightToLeft, value } = useChartWords(base.measure);
  const { hidden, toggle } = useHidden();
  const height = base.height ?? 240;
  const count = dates.length;

  const kept = foldTail(
    series,
    SERIES_COLOURS,
    (one) => one.values.reduce<number>((sum, each) => sum + Math.abs(each ?? 0), 0),
    (rest) => ({
      id: OTHER,
      name: say(words.other),
      values: dates.map((_, index) =>
        rest.some((one) => one.values[index] != null)
          ? rest.reduce((sum, one) => sum + (one.values[index] ?? 0), 0)
          : null,
      ),
    }),
  ).map(({ item, slot }) => ({ ...item, slot }));
  const shown = kept.filter((one) => !hidden.has(one.id));
  const hasData = count > 0 && series.some((one) => one.values.some((each) => each != null));
  const withEarlier = !stacked && shown.some((one) => one.earlier?.some((each) => each != null));
  const reader = useReader(count, rightToLeft);

  const table = () => (
    <ChartTable
      label={base.title}
      head={[
        say({ en: 'Date', ar: 'التاريخ' }),
        ...kept.flatMap((one) => (one.earlier ? [one.name, `${one.name} · ${say(words.earlier)}`] : [one.name])),
      ]}
      rows={dates.map((date, index) => ({
        key: date,
        cells: [
          dateLabel(date, step, language, 'full'),
          ...kept.flatMap((one) =>
            one.earlier ? [value(one.values[index]), value(one.earlier[index])] : [value(one.values[index])],
          ),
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
      legend={
        <Legend
          items={kept}
          hidden={hidden}
          toggle={toggle}
          mark={filled || stacked ? 'block' : 'line'}
          {...(withEarlier ? { earlier: say(words.earlierPeriod) } : {})}
        />
      }
    >
      {(width) => {
        // Stacked areas sit on the sums below them; everything else on its own values.
        const rows = dates.map((_, index) => Object.fromEntries(shown.map((one) => [one.id, one.values[index] ?? 0])));
        const layers = stacked
          ? stack<Record<string, number>>()
              .keys(shown.map((one) => one.id))
              .offset(stackOffsetDiverging)(rows)
          : [];
        const all = stacked
          ? layers.flatMap((layer) => layer.flatMap(([low, high]) => [low, high]))
          : shown.flatMap((one) => [...one.values, ...(withEarlier ? (one.earlier ?? []) : [])]).filter(isNumber);
        const { scale: y, ticks } = valueScale(all, [height - BOTTOM, TOP + (base.measure.kind === 'money' ? 8 : 0)]);
        const tickText = axisFormat(base.measure, language, ticks);
        const axisWidth = Math.max(...ticks.map((tick) => tickText(tick).length)) * 6.4 + 12;

        // Values at the ends of the lines, when there is room and they keep apart.
        const ends = shown.map((one) => {
          const last = lastIndex(one.values);
          return { one, last, y: last < 0 ? 0 : y(one.values[last]!) };
        });
        const endLabels =
          !stacked &&
          shown.length <= 4 &&
          width >= 480 &&
          ends.every((end) => end.last >= 0) &&
          ends.every((end, index) => ends.slice(index + 1).every((other) => Math.abs(other.y - end.y) >= 14));
        const endRoom = endLabels
          ? Math.max(...ends.map((end) => value(end.one.values[end.last], 'short').length)) * 6.4 + 14
          : 14;

        const range = across(width, axisWidth, endRoom, rightToLeft);
        const x = scaleLinear()
          .domain(count === 1 ? [-1, 1] : [0, count - 1])
          .range(range);
        const curve = (values: (number | null)[]) =>
          line<number>()
            .defined((index) => values[index] != null)
            .x((index) => x(index))
            .y((index) => y(values[index]!))
            .curve(curveMonotoneX)(indexes(count)) ?? '';
        const wash = (values: (number | null)[]) =>
          area<number>()
            .defined((index) => values[index] != null)
            .x((index) => x(index))
            .y0(y(0))
            .y1((index) => y(values[index]!))
            .curve(curveMonotoneX)(indexes(count)) ?? '';

        const read = (event: PointerEvent<SVGSVGElement>) => {
          const box = event.currentTarget.getBoundingClientRect();
          const at = Math.round(x.invert(event.clientX - box.left));
          reader.setActive(Math.max(0, Math.min(count - 1, at)));
        };
        const active = reader.active;
        const plotLeft = Math.min(...range);
        const plotRight = Math.max(...range);
        const yAxisX = rightToLeft ? width - axisWidth + 8 : axisWidth - 8;
        const yAnchor = rightToLeft ? 'start' : 'end';

        const tip: TipRow[] =
          active === null
            ? []
            : [
                ...shown.map((one) => {
                  const now = one.values[active];
                  const before = withEarlier ? one.earlier?.[active] : undefined;
                  const moved = change(now, before);
                  return {
                    key: one.id,
                    slot: one.slot,
                    value: value(now),
                    name: one.name,
                    ...(before !== undefined
                      ? {
                          under: `${say(words.earlier)} ${value(before)}${moved === null ? '' : ` · ${formatChange(moved, language)}`}`,
                        }
                      : {}),
                  };
                }),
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
        const tipTitle =
          active === null
            ? ''
            : dateLabel(dates[active]!, step, language, 'full') +
              (withEarlier && earlierDates?.[active]
                ? ` · ${dateLabel(earlierDates[active], step, language, 'full')}`
                : '');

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
              {base.measure.kind === 'money' ? (
                <text x={yAxisX} y={8} textAnchor={yAnchor} className="chart-unit">
                  {base.measure.currency}
                </text>
              ) : null}
              {ticks.map((tick) => (
                <g key={tick}>
                  <line
                    className={tick === 0 ? 'chart-base' : 'chart-grid'}
                    x1={plotLeft}
                    x2={plotRight}
                    y1={y(tick)}
                    y2={y(tick)}
                  />
                  <text x={yAxisX} y={y(tick)} dy="0.32em" textAnchor={yAnchor}>
                    {tickText(tick)}
                  </text>
                </g>
              ))}
              {labelled(count, plotRight - plotLeft).map((index) => {
                const text = dateLabel(dates[index]!, step, language, 'axis');
                const half = (text.length * 6.4) / 2;
                return (
                  <text
                    key={index}
                    x={Math.max(half, Math.min(width - half, x(index)))}
                    y={height - 8}
                    textAnchor="middle"
                  >
                    {text}
                  </text>
                );
              })}

              {withEarlier
                ? shown.map((one) =>
                    one.earlier ? (
                      <path key={`${one.id}-earlier`} d={curve(one.earlier)} className="chart-earlier" />
                    ) : null,
                  )
                : null}
              {stacked
                ? layers.map((layer, index) => {
                    const one = shown[index]!;
                    const band = area<[number, number]>()
                      .x((_, at) => x(at))
                      .y0(([low]) => y(low))
                      .y1(([, high]) => y(high))
                      .curve(curveMonotoneX)(layer.map(([low, high]) => [low, high]));
                    const edge = line<[number, number]>()
                      .x((_, at) => x(at))
                      .y(([low, high]) => y(Math.abs(high) >= Math.abs(low) ? high : low))
                      .curve(curveMonotoneX)(layer.map(([low, high]) => [low, high]));
                    return (
                      <g key={one.id} className={slotClass(one.slot)}>
                        <path d={band ?? ''} className="chart-band" />
                        <path d={edge ?? ''} className="chart-line" />
                      </g>
                    );
                  })
                : shown.map((one) => (
                    <g key={one.id} className={slotClass(one.slot)}>
                      {filled ? <path d={wash(one.values)} className="chart-wash" /> : null}
                      <path d={curve(one.values)} className="chart-line" />
                      {alone(one.values).map((index) => (
                        <circle key={index} cx={x(index)} cy={y(one.values[index]!)} r={4} className="chart-dot" />
                      ))}
                    </g>
                  ))}

              {endLabels
                ? ends.map((end) => (
                    <text
                      key={end.one.id}
                      x={rightToLeft ? x(end.last) - 8 : x(end.last) + 8}
                      y={end.y}
                      dy="0.32em"
                      textAnchor={rightToLeft ? 'end' : 'start'}
                      className="chart-end"
                    >
                      {value(end.one.values[end.last], 'short')}
                    </text>
                  ))
                : null}

              {active !== null ? (
                <g>
                  <line className="chart-cross" x1={x(active)} x2={x(active)} y1={TOP} y2={height - BOTTOM} />
                  {shown.map((one, index) => {
                    const at = stacked ? stackTop(layers[index]?.[active]) : one.values[active];
                    return at == null ? null : (
                      <circle
                        key={one.id}
                        cx={x(active)}
                        cy={y(at)}
                        r={4}
                        className={`chart-dot ${slotClass(one.slot)}`}
                      />
                    );
                  })}
                </g>
              ) : null}
            </svg>
            {active !== null ? <Tooltip x={x(active)} width={width} title={tipTitle} rows={tip} /> : null}
            <Spoken text={active === null ? '' : spoken(tipTitle, tip)} />
          </div>
        );
      }}
    </ChartFrame>
  );
}

const isNumber = (value: number | null | undefined): value is number => value != null;
const indexes = (count: number) => Array.from({ length: count }, (_, index) => index);
const lastIndex = (values: (number | null)[]) => values.findLastIndex((value) => value != null);
const stackTop = (point: ArrayLike<number> | undefined) =>
  point === undefined ? null : Math.abs(point[1]!) >= Math.abs(point[0]!) ? point[1]! : point[0]!;

/** Points with no neighbour to draw a line to, such as a chart of one day. They get a dot. */
const alone = (values: (number | null)[]) =>
  indexes(values.length).filter(
    (index) => values[index] != null && values[index - 1] == null && values[index + 1] == null,
  );

/** The tooltip, said in one line. */
export const spoken = (title: string, rows: TipRow[]) =>
  `${title}: ${rows.map((row) => `${row.name} ${row.value}${row.under ? ` (${row.under})` : ''}`).join(', ')}`;
