import type { APIRoute } from 'astro';
import { endSession } from '../../server/sessions.js';
import { signOutUrl } from '../../server/sign-in.js';

/** Signs out here and at the sign-in service. The page opens the address in the answer. */
export const POST: APIRoute = async ({ locals, cookies }) => {
  if (!locals.session) return Response.json({ to: '/' });
  const { tokens } = locals.session;
  await endSession(locals.session, cookies);
  return Response.json({ to: (await signOutUrl(tokens)).toString() });
};
