import { describe, expect, it } from 'vitest';
import {
  across,
  axisFormat,
  barPath,
  change,
  changeTone,
  dateLabel,
  fitLabel,
  foldTail,
  formatChange,
  formatValue,
  labelled,
  slotClass,
  valueScale,
} from '../../packages/ui/src/charts/maths.js';

const plain = (text: string) => text.replace(/[\u00a0\u202f\u200f\u200e\u061c]/g, ' ').trim();
const aed = { kind: 'money', currency: 'AED' } as const;

describe('value axis', () => {
  it('runs in round steps and always holds zero', () => {
    const { scale, ticks } = valueScale([120, 4_730], [200, 0]);
    expect(ticks[0]).toBe(0);
    expect(scale.domain()).toEqual([0, 5_000]);
    expect(ticks).toEqual([0, 1_000, 2_000, 3_000, 4_000, 5_000]);
  });
  it('goes below zero when a value does', () => {
    const { ticks } = valueScale([-30, 80], [200, 0]);
    expect(ticks).toContain(0);
    expect(Math.min(...ticks)).toBeLessThanOrEqual(-30);
  });
  it('still has an axis when every value is zero', () => {
    expect(valueScale([0, 0], [200, 0]).scale.domain()).toEqual([0, 1]);
  });
  it('writes ticks in full under 10,000 and short from there, one way per axis', () => {
    expect(axisFormat({ kind: 'number' }, 'en', [0, 2_500, 5_000])(2_500)).toBe('2,500');
    const short = axisFormat({ kind: 'number' }, 'en', [0, 10_000, 20_000]);
    expect(short(0)).toBe('0');
    expect(short(20_000)).toBe('20k');
  });
  it('reads money from its smallest unit, without the currency', () => {
    // 1,500,000 fils is AED 15,000.
    expect(axisFormat(aed, 'en', [0, 1_500_000])(1_500_000)).toBe('15k');
    expect(axisFormat(aed, 'en', [0, 250_000])(250_000)).toBe('2,500');
  });
});

describe('short numbers', () => {
  it('writes money short as "AED 12.4k"', () => {
    expect(plain(formatValue(1_240_000, aed, 'en', 'short'))).toBe('AED 12.4k');
    expect(plain(formatValue(1_240_000, aed, 'en', 'full'))).toBe('AED 12,400.00');
  });
  it('keeps small amounts in full and shortens from 10,000 on', () => {
    expect(formatValue(1_284, { kind: 'number' }, 'en', 'auto')).toBe('1,284');
    expect(formatValue(12_900, { kind: 'number' }, 'en', 'auto')).toBe('12.9k');
    expect(formatValue(4_200_000, { kind: 'number' }, 'en', 'auto')).toBe('4.2m');
  });
  it('writes Arabic with the same digits', () => {
    expect(formatValue(1_240_000, aed, 'ar', 'short')).toContain('12.4');
    expect(formatValue(0.25, { kind: 'percent' }, 'ar')).toContain('25');
  });
});

describe('change against the earlier period', () => {
  it('is a share of the earlier value', () => {
    expect(change(1_124, 1_000)).toBeCloseTo(0.124);
    expect(change(50, -100)).toBeCloseTo(1.5);
  });
  it('is nothing without an earlier value to compare with', () => {
    expect(change(10, 0)).toBeNull();
    expect(change(10, null)).toBeNull();
    expect(change(null, 10)).toBeNull();
  });
  it('is green only where the move is good', () => {
    expect(changeTone(0.1, 'up')).toBe('good');
    expect(changeTone(0.1, 'down')).toBe('bad');
    expect(changeTone(-0.1, 'down')).toBe('good');
    expect(changeTone(0.1, 'either')).toBe('neutral');
    expect(changeTone(0, 'up')).toBe('neutral');
    expect(changeTone(null, 'up')).toBe('neutral');
  });
  it('is always signed', () => {
    expect(formatChange(0.124, 'en')).toBe('+12%');
    expect(formatChange(-0.034, 'en')).toBe('-3.4%');
    expect(formatChange(0, 'en')).toBe('0%');
  });
});

describe('folding into Other', () => {
  const parts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, index) => ({
    id,
    value: [5, 40, 1, 30, 2, 20, 3, 10][index]!,
  }));
  const merge = (rest: typeof parts) => ({ id: 'other', value: rest.reduce((sum, part) => sum + part.value, 0) });

  it('leaves a few parts as they are, each with its colour slot in order', () => {
    const kept = foldTail(parts.slice(0, 3), 6, (part) => part.value, merge);
    expect(kept.map(({ item, slot }) => [item.id, slot])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
  });
  it('keeps the biggest in the order they came and folds the rest', () => {
    const kept = foldTail(parts, 6, (part) => part.value, merge);
    expect(kept.map(({ item }) => item.id)).toEqual(['a', 'b', 'd', 'f', 'h', 'other']);
    expect(kept.at(-1)).toEqual({ item: { id: 'other', value: 6 }, slot: 'other' });
    expect(kept.reduce((sum, { item }) => sum + item.value, 0)).toBe(111);
  });
  it('never makes a ninth colour', () => {
    expect(slotClass(8)).toBe('series-8');
    expect(slotClass('other')).toBe('series-other');
  });
});

describe('right to left', () => {
  it('turns the plot round in Arabic, so time runs from the right', () => {
    expect(across(400, 40, 10, false)).toEqual([40, 390]);
    expect(across(400, 40, 10, true)).toEqual([360, 10]);
  });
  it('labels as many dates as fit, starting with the first', () => {
    expect(labelled(30, 720)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27]);
    expect(labelled(5, 720)).toEqual([0, 1, 2, 3, 4]);
    expect(labelled(0, 720)).toEqual([]);
  });
  it('writes plain dates as that day wherever one is', () => {
    expect(plain(dateLabel('2026-12-01', 'day', 'en', 'axis'))).toBe('1 Dec');
    expect(plain(dateLabel('2026-12-01', 'day', 'en', 'full'))).toBe('1 Dec 2026');
    expect(plain(dateLabel('2026-12', 'month', 'en', 'full'))).toBe('December 2026');
  });
});

describe('marks', () => {
  it('rounds a column at its top and keeps its base square', () => {
    const d = barPath({ along: 'y', base: 100, end: 40, from: 10, size: 20 });
    expect(d.startsWith('M10,100L10,44Q10,40 14,40')).toBe(true);
    expect(d.endsWith('L30,100Z')).toBe(true);
  });
  it('rounds a fall below zero at its bottom', () => {
    expect(barPath({ along: 'y', base: 100, end: 160, from: 10, size: 20 })).toContain('L10,156Q10,160 14,160');
  });
  it('draws nothing for a zero', () => {
    expect(barPath({ along: 'x', base: 50, end: 50, from: 0, size: 20 })).toBe('');
  });
  it('cuts long names and keeps short ones', () => {
    expect(fitLabel('Rose oil', 100)).toBe('Rose oil');
    expect(fitLabel('Cedar and salt body wash, large bottle', 100)).toBe('Cedar and salt…');
  });
});
