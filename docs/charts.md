# Charts

Every module draws its charts with the kit in `@commerce/ui`: the same marks, colours and behaviour everywhere, in
light and dark, in Arabic and English. The charts are our own SVG; `d3-scale` and `d3-shape` only do the sums.

```tsx
import { BarChart, DonutChart, Figures, TimeChart } from '@commerce/ui';
```

## Which one

| The data is…                                       | Use                                                  |
| -------------------------------------------------- | ---------------------------------------------------- |
| A few headline numbers                             | `Figures`: value, change since the earlier period    |
| Values over time                                   | `TimeChart`: lines; `area` for one series            |
| Parts of a total over time                         | `TimeChart` with `stacked`                           |
| Amounts side by side, such as months               | `BarChart`; `stacked` for parts of each              |
| Amounts with long names, such as products          | `BarChart` with `layout="horizontal"`, biggest first |
| One whole split into a few parts, read at a glance | `DonutChart`. To compare the parts, horizontal bars  |
| One number of a report's answer                    | `ReportChart`: over time for a date group, else bars |

A single number is a figure, never a one-bar chart. Two measures of different sizes (sales and orders) are two charts,
never one chart with two axes.

## Values

Every chart takes a `measure`, which says what its numbers are:

| `measure`                            | The numbers are                                | Shown as             |
| ------------------------------------ | ---------------------------------------------- | -------------------- |
| `{ kind: 'money', currency: 'AED' }` | The smallest unit, like everywhere (8900 fils) | AED 89.00, AED 12.4k |
| `{ kind: 'number' }`                 | Counts                                         | 1,284, 48.2k         |
| `{ kind: 'percent' }`                | Shares: 0.25 is 25%                            | 25%                  |

Tooltips and the table write values in full. Axes, bar ends and figures write them short from 10,000 on. Money axes
show the currency once, above the axis. Arabic uses the same digits as English.

## Examples

```tsx
const { say, store } = useDashboard();
const money = { kind: 'money', currency: store.currency } as const;

<Figures
  earlierLabel={say({ en: 'vs last month', ar: 'مقابل الشهر الماضي' })}
  items={[
    { id: 'sales', label: say(text.sales), value: 12_412_550, earlier: 11_040_000, measure: money, to: '/orders' },
    { id: 'returns', label: say(text.returns), value: 46, earlier: 31, measure: { kind: 'number' }, goodWhen: 'down' },
  ]}
/>

<TimeChart
  title={say(text.salesDays)}
  measure={money}
  step="day"
  dates={['2026-12-01', '2026-12-02', …]}
  earlierDates={['2026-11-01', '2026-11-02', …]}
  area
  series={[{ id: 'sales', name: say(text.sales), values: [420_000, null, …], earlier: [360_000, …] }]}
  loading={sales.loading}
  error={sales.error}
  retry={sales.reload}
/>
```

`null` means no value for that day: the line breaks there instead of falling to zero.

## What every chart does

- **Its own card**, with the title, an optional note, and a **Table** switch that shows every value as a table. The
  table is the way to read a chart without seeing colours or using a pointer.
- **Tooltip** on hover, on tap, and with the keyboard: tab to the chart, then the arrow keys, Home and End. A line chart
  lists every series at the date; a bar chart every series in the category. Screen readers hear the same.
- **Legend** for two series or more. A click hides or shows a series; the last one shown stays. Colours follow the
  series, so hiding one never repaints the others.
- **States** in the same space, so the page never jumps: `loading` with no data yet shows a calm block; `loading` with
  data keeps the chart and fades it; no data shows "Nothing to show yet" (or your `empty` words); `error` shows the
  error, its reference and **Try again**.
- **Arabic** turns charts round: time runs right to left, the value axis moves to the right, bars lying down grow to
  the left.
- **Sizes**: charts fill their card and redraw as it changes, down to a phone. Dates and names under columns skip some
  rather than shrink; long names are cut with "…" and stay whole in the tooltip and the table.
- **Below zero**: axes always include zero; bars and areas start from it and go down for a loss.

## Figures

A figure shows its value, the change since the earlier period ("+12%") and the earlier value. The change is green
only when it is good news: set `goodWhen: 'down'` for costs and returns, `'either'` when neither way is good or bad.
An arrow always goes with the colour. Without an earlier value, or when it was zero, no change is shown. `trend` adds a
small line of recent values, and `to` makes the figure open a screen.

## Colours

Series take eight colours, always in this order, from `--series-1` to `--series-8` in `styles.css`:

| Slot | Light     | Dark      |
| ---- | --------- | --------- |
| 1    | `#257de0` | `#338ced` |
| 2    | `#f47230` | `#e76624` |
| 3    | `#00b894` | `#00a888` |
| 4    | `#f2a600` | `#d28e05` |
| 5    | `#ee7fac` | `#e24d8b` |
| 6    | `#008a17` | `#0aac23` |
| 7    | `#6a4ce2` | `#9887ef` |
| 8    | `#ec4647` | `#eb6263` |

The order keeps neighbours apart for colour-blind eyes. It was checked on the dashboard's cards (white, and `#303030`
in dark): no neighbouring pair falls under the colour-blind or normal-vision limits in either theme. In light, slots
2 to 5 are paler than 3:1 against white, which is why every chart has its legend and table. A ninth series is never a
new colour: past eight (past six parts in a donut), the smallest fold into **Other**, in grey (`--series-other`).
Give series in the same order every time, so a series keeps its colour from one screen to the next.

Text is never in a series colour; a small mark beside it carries the colour. The earlier period is a grey dashed line.
Good and bad (`--good`, `--bad`) are only for figures' changes, never for a series.

## Checking

The maths (ticks, short numbers, change, folding, right to left, bar shapes) is tested in `tests/unit/charts.test.ts`.
While the dashboard runs in development, `/<store>/charts` shows every chart in every state with made-up figures;
it is left out of any build. Look at it at 390, 1280, 1440 and 1920 wide, light and dark, English and Arabic.
