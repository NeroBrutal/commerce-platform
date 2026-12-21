import { brandCss } from '@commerce/ui/brand';
import type { APIRoute } from 'astro';

/** The colours that follow from one brand colour. The address holds the colour, so the answer never changes. */
export const GET: APIRoute = ({ url }) => {
  const color = `#${url.searchParams.get('color') ?? ''}`;
  if (!/^#[0-9a-f]{6}$/i.test(color)) return new Response(null, { status: 404 });
  return new Response(brandCss(color), {
    headers: { 'content-type': 'text/css', 'cache-control': 'public, max-age=31536000, immutable' },
  });
};
