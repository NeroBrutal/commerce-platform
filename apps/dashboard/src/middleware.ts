import { defineMiddleware } from 'astro:middleware';
import { readSession } from './server/sessions.js';
import { settings } from './server/settings.js';

const OPEN = ['/health', '/brand.css'];

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  context.locals.session = null;
  // Another site must not be able to act as the person who is signed in here.
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    if (context.request.headers.get('origin') !== settings().DASHBOARD_URL) return new Response(null, { status: 403 });
  }
  if (!OPEN.includes(pathname) && !context.isPrerendered) context.locals.session = await readSession(context.cookies);

  const response = await next();
  response.headers.set('x-content-type-options', 'nosniff');
  response.headers.set('x-frame-options', 'DENY');
  response.headers.set('referrer-policy', 'same-origin');
  response.headers.set('x-robots-tag', 'noindex');
  if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store');
  return response;
});
