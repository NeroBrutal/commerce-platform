import type { APIRoute } from 'astro';
import { redis } from '../server/redis.js';

export const GET: APIRoute = async () => {
  try {
    await redis().ping();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
};
