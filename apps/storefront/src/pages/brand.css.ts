import type { APIRoute } from 'astro';

/** Black or white, whichever can be read on the store's colour. */
export const GET: APIRoute = ({ url }) => {
  const color = url.searchParams.get('color') ?? '';
  if (!/^[0-9a-f]{6}$/i.test(color)) return new Response(null, { status: 404 });
  const [r, g, b] = [0, 2, 4].map((i) => {
    const part = parseInt(color.slice(i, i + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const onBrand = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#16130f' : '#ffffff';
  return new Response(`:root{--brand:#${color};--on-brand:${onBrand}}`, {
    headers: { 'content-type': 'text/css', 'cache-control': 'public, max-age=31536000, immutable' },
  });
};
