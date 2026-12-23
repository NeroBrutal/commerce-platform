import { ArrowDown, ArrowUp } from 'lucide-react';
import { Link } from '../components.js';
import { useDashboard } from '../context.js';
import { change, changeTone, formatChange, formatValue, type GoodWhen, type Measure } from './maths.js';

/** One headline number: its value now, the earlier period's to compare with, and which way is good. */
export interface Figure {
  id: string;
  label: string;
  value: number | null;
  measure: Measure;
  earlier?: number | null;
  /** Sales going up is good; returns going up is not. Default: up. */
  goodWhen?: GoodWhen;
  /** A few recent values, oldest first, drawn as a small line under the number. */
  trend?: (number | null)[];
  /** The screen it opens, such as "/orders". */
  to?: string;
}

/**
 * A row of headline numbers. Each shows its value, how far it moved since the earlier period, and that period's value.
 * Green means good news and red bad news, always with an arrow, so the colour is never the only sign.
 */
export function Figures({
  items,
  earlierLabel,
  loading = false,
}: {
  items: Figure[];
  /** What the earlier period is, such as "vs last month". */
  earlierLabel?: string;
  loading?: boolean;
}) {
  const { language } = useDashboard();
  return (
    <div className={loading ? 'figures figures-refreshing' : 'figures'} aria-busy={loading || undefined}>
      {items.map((item) => {
        const moved = change(item.value, item.earlier);
        const tone = changeTone(moved, item.goodWhen ?? 'up');
        const inside = (
          <>
            <span>{item.label}</span>
            {loading && item.value === null ? (
              <i className="blank" />
            ) : (
              <strong>
                <bdi>{item.value === null ? '–' : formatValue(item.value, item.measure, language, 'auto')}</bdi>
              </strong>
            )}
            {item.earlier !== undefined ? (
              <p className={`figure-change figure-change-${tone}`}>
                {moved !== null ? (
                  <b>
                    {moved > 0 ? (
                      <ArrowUp aria-hidden size={13} />
                    ) : moved < 0 ? (
                      <ArrowDown aria-hidden size={13} />
                    ) : null}
                    <bdi>{formatChange(moved, language)}</bdi>
                  </b>
                ) : null}
                <small>
                  {earlierLabel ? `${earlierLabel} ` : ''}
                  <bdi>{item.earlier === null ? '–' : formatValue(item.earlier, item.measure, language, 'auto')}</bdi>
                </small>
              </p>
            ) : null}
            {item.trend && item.trend.some((each) => each != null) ? (
              <Sparkline values={item.trend} rightToLeft={language === 'ar'} />
            ) : null}
          </>
        );
        return item.to ? (
          <Link key={item.id} to={item.to} className="figure">
            {inside}
          </Link>
        ) : (
          <div key={item.id} className="figure">
            {inside}
          </div>
        );
      })}
    </div>
  );
}

/** A small line of recent values. It only hints at the shape; the number above is the fact. */
export function Sparkline({ values, rightToLeft }: { values: (number | null)[]; rightToLeft: boolean }) {
  const present = values.filter((value): value is number => value != null);
  const low = Math.min(...present);
  const high = Math.max(...present);
  const x = (index: number) => {
    const along = values.length === 1 ? 50 : (index / (values.length - 1)) * 100;
    return rightToLeft ? 100 - along : along;
  };
  const y = (value: number) => (high === low ? 12 : 22 - ((value - low) / (high - low)) * 20);
  let path = '';
  values.forEach((value, index) => {
    if (value == null) return;
    path += `${values[index - 1] == null ? 'M' : 'L'}${x(index).toFixed(2)},${y(value).toFixed(2)}`;
  });
  return (
    <svg className="figure-trend" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden>
      <path d={path} />
    </svg>
  );
}
