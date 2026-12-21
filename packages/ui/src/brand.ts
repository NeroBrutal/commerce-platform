/** Turns the one colour people choose into the few the screens need, readable on light and dark whatever they pick. */

type Rgb = [number, number, number];

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const format = (rgb: Rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
const blend = (a: Rgb, b: Rgb, amount: number) => a.map((c, i) => c + (b[i]! - c) * amount) as Rgb;

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Moves a colour towards black or white until text in it can be read on the background. */
function readable(color: string, background: string, towards: string): string {
  for (let amount = 0; amount <= 1; amount += 0.05) {
    const candidate = format(blend(parse(color), parse(towards), amount));
    if (contrast(candidate, background) >= 4.5) return candidate;
  }
  return towards;
}

export function brandColors(color: string) {
  const onBrand = contrast(color, '#ffffff') >= contrast(color, '#14181a') ? '#ffffff' : '#14181a';
  return {
    brand: color,
    onBrand,
    inkLight: readable(color, '#f1f3f2', '#000000'),
    inkDark: readable(color, '#1e2426', '#ffffff'),
  };
}

export function brandCss(color: string): string {
  const { brand, onBrand, inkLight, inkDark } = brandColors(color);
  return `:root{--brand:${brand};--on-brand:${onBrand};--brand-ink:light-dark(${inkLight},${inkDark})}`;
}
