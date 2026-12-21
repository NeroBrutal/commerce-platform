import type { APIRoute } from 'astro';
import { readShop } from '../lib/shop.js';

/** Healthy means its key still opens a store. */
export const GET: APIRoute = async () => {
  try {
    await readShop();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
};
