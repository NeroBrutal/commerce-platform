import type { APIRoute } from 'astro';
import { settings } from '../../server/settings.js';

const BIGGEST_BODY = 256 * 1024;
/** A picture sent to the API's upload, which checks it again: as large as the API takes. */
const BIGGEST_PICTURE = 20 * 1024 * 1024;
const PICTURE_UPLOAD = /^stores\/[\w-]+\/pictures$/;
/** A bank statement file, which the API reads and checks again: as large as the API takes. */
const BIGGEST_STATEMENT = 2 * 1024 * 1024;
const STATEMENT_UPLOAD = /^stores\/[\w-]+\/banking\/accounts\/[\w-]+\/uploads$/;
/** Drafting a service from its documentation: the AI reading it and trying each step takes longer. */
const API_DRAFT = /^stores\/[\w-]+\/ai\/api-draft$/;

const refuse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

/** Passes the app's calls on to the API with the person's sign-in. The API decides what they may do. */
export const ALL: APIRoute = async ({ request, params, url, locals }) => {
  if (!locals.session) return refuse(401, 'SIGN_IN', 'Sign in first.');
  if (!/^[\w-]+(\/[\w.-]+)*$/.test(params.path ?? '') || params.path!.includes('..')) {
    return refuse(404, 'NOT_FOUND', 'There is nothing at this address.');
  }
  const type = request.headers.get('content-type');
  const drafting = request.method === 'POST' && API_DRAFT.test(params.path!);
  const posting = request.method === 'POST';
  const limit =
    posting && PICTURE_UPLOAD.test(params.path!) && /^image\//i.test(type ?? '')
      ? BIGGEST_PICTURE
      : posting && STATEMENT_UPLOAD.test(params.path!) && !/json/i.test(type ?? '')
        ? BIGGEST_STATEMENT
        : BIGGEST_BODY;
  const tooLarge = () => refuse(413, 'TOO_LARGE', 'This is too large to send.');
  // Refused before it is read when it says it is too large.
  if (Number(request.headers.get('content-length') ?? 0) > limit) return tooLarge();
  const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
  if (body && body.byteLength > limit) return tooLarge();
  let answer: Response;
  try {
    answer = await fetch(`${settings().API_INTERNAL_URL}/v1/${params.path}${url.search}`, {
      method: request.method,
      headers: {
        authorization: `Bearer ${locals.session.tokens.access}`,
        ...(type && body?.byteLength ? { 'content-type': type } : {}),
        // A change the person confirmed in the assistant, for Activity to say so.
        ...(request.headers.get('x-through') === 'assistant' ? { 'x-through': 'assistant' } : {}),
      },
      ...(body?.byteLength ? { body } : {}),
      redirect: 'manual',
      // An AI answer can take a while; a draft, up to the API's own limit of four and a half minutes.
      signal: AbortSignal.timeout(drafting ? 300_000 : 130_000),
    });
  } catch (error) {
    console.error('The API cannot be reached:', (error as Error).message);
    return refuse(502, 'API_UNREACHABLE', 'The server is not answering. Try again in a moment.');
  }
  const headers = new Headers();
  // A file, such as a report's export, keeps its name and is never kept by the browser.
  for (const name of ['content-type', 'x-request-id', 'retry-after', 'content-disposition', 'cache-control']) {
    const value = answer.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(answer.status === 204 ? null : answer.body, { status: answer.status, headers });
};
