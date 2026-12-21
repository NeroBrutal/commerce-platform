import type { APIRoute } from 'astro';
import { startSession, takeAttempt } from '../../server/sessions.js';
import { finishSignIn } from '../../server/sign-in.js';

export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  const attempt = await takeAttempt(cookies);
  // Too old, already used, or started in another browser: start again.
  if (!attempt) return redirect('/');
  let tokens;
  try {
    tokens = await finishSignIn(url.search, attempt);
  } catch (error) {
    console.error('Sign-in failed:', (error as Error).message);
    return redirect('/auth/failed');
  }
  await startSession(tokens, cookies);
  return redirect(attempt.to);
};
