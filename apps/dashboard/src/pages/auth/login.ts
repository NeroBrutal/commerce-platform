import type { APIRoute } from 'astro';
import { rememberAttempt } from '../../server/sessions.js';
import { startSignIn } from '../../server/sign-in.js';

export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  const asked = url.searchParams.get('to') ?? '/';
  // Only back to a page of this dashboard.
  const to = /^\/(?![/\\])[^\\\s]*$/.test(asked) && !asked.startsWith('/auth/') ? asked : '/';
  const signIn = await startSignIn(to, cookies.get('language')?.value === 'ar' ? 'ar' : 'en');
  await rememberAttempt(signIn.attempt, cookies);
  return redirect(signIn.url.toString());
};
