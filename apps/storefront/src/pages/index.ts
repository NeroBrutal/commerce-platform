import type { APIRoute } from 'astro';
import { readShop } from '../lib/shop.js';

/** To the store's main language, or the visitor's when the store speaks it. */
export const GET: APIRoute = async ({ request, redirect }) => {
  const { languages } = await readShop();
  const wanted = (request.headers.get('accept-language') ?? '').split(',').map((each) => each.trim().slice(0, 2));
  const language = wanted.flatMap((each) => languages.filter((has) => has === each))[0] ?? languages[0];
  return redirect(`/${language}`);
};
