import type { APIRoute } from 'astro';
import { settings } from '../../server/settings.js';

const BIGGEST_BODY = 256 * 1024;

const refuse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

/** Passes the app's calls on to the API with the person's sign-in. The API decides what they may do. */
export const ALL: APIRoute = async ({ request, params, url, locals }) => {
  if (!locals.session) return refuse(401, 'SIGN_IN', 'Sign in first.');
  if (!/^[\w-]+(\/[\w.-]+)*$/.test(params.path ?? '') || params.path!.includes('..')) {
    return refuse(404, 'NOT_FOUND', 'There is nothing at this address.');
  }
  const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
  if (body && body.byteLength > BIGGEST_BODY) return refuse(413, 'TOO_LARGE', 'This is too large to send.');
  const type = request.headers.get('content-type');
  let answer: Response;
  try {
    answer = await fetch(`${settings().API_INTERNAL_URL}/v1/${params.path}${url.search}`, {
      method: request.method,
      headers: {
        authorization: `Bearer ${locals.session.tokens.access}`,
        ...(type && body?.byteLength ? { 'content-type': type } : {}),
      },
      ...(body?.byteLength ? { body } : {}),
      redirect: 'manual',
      // An AI answer can take a while.
      signal: AbortSignal.timeout(130_000),
    });
  } catch (error) {
    console.error('The API cannot be reached:', (error as Error).message);
    return refuse(502, 'API_UNREACHABLE', 'The server is not answering. Try again in a moment.');
  }
  const headers = new Headers();
  for (const name of ['content-type', 'x-request-id', 'retry-after']) {
    const value = answer.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(answer.status === 204 ? null : answer.body, { status: answer.status, headers });
};
