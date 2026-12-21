import { createHash, randomBytes } from 'node:crypto';
import type { AstroCookies } from 'astro';
import { redis } from './redis.js';
import { isSecure } from './settings.js';
import { refresh, type Attempt, type Tokens } from './sign-in.js';

/**
 * Tokens stay on this server. The browser only holds a random id, and Redis only its fingerprint, so neither a stolen
 * page nor a copy of Redis' keys is enough to be someone.
 */
export interface Session {
  key: string;
  tokens: Tokens;
}

const HOURS = 60 * 60;
const SESSION_SECONDS = 16 * HOURS;
const ATTEMPT_SECONDS = 10 * 60;

const fingerprint = (id: string) => createHash('sha256').update(id).digest('hex');
// The __Host- prefix makes a browser refuse the cookie from any other address or without https.
const cookieName = (name: string) => (isSecure() ? `__Host-${name}` : name);
const cookieOptions = () => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: isSecure() });

async function store(kind: 'session' | 'attempt', value: unknown, cookies: AstroCookies, seconds: number) {
  const id = randomBytes(32).toString('base64url');
  await redis().set(`${kind}:${fingerprint(id)}`, JSON.stringify(value), 'EX', seconds);
  cookies.set(cookieName(kind), id, { ...cookieOptions(), maxAge: seconds });
}

export const rememberAttempt = (attempt: Attempt, cookies: AstroCookies) =>
  store('attempt', attempt, cookies, ATTEMPT_SECONDS);

/** Works once: a sign-in answer cannot be used again. */
export async function takeAttempt(cookies: AstroCookies): Promise<Attempt | null> {
  const id = cookies.get(cookieName('attempt'))?.value;
  if (!id) return null;
  cookies.delete(cookieName('attempt'), cookieOptions());
  const saved = await redis().getdel(`attempt:${fingerprint(id)}`);
  return saved ? (JSON.parse(saved) as Attempt) : null;
}

export const startSession = (tokens: Tokens, cookies: AstroCookies) =>
  store('session', tokens, cookies, SESSION_SECONDS);

/** The signed-in person's session, its token renewed when it is about to end. */
export async function readSession(cookies: AstroCookies): Promise<Session | null> {
  const id = cookies.get(cookieName('session'))?.value;
  if (!id) return null;
  const key = `session:${fingerprint(id)}`;
  const saved = await redis().get(key);
  if (!saved) return null;
  const tokens = JSON.parse(saved) as Tokens;
  if (tokens.until - Date.now() > 30_000) return { key, tokens };
  const renewed = await renewOnce(key, tokens);
  return renewed ? { key, tokens: renewed } : null;
}

const renewing = new Map<string, Promise<Tokens | null>>();

/** A page asks for several things at once: they share one renewal. */
function renewOnce(key: string, tokens: Tokens): Promise<Tokens | null> {
  const running = renewing.get(key);
  if (running) return running;
  const renewal = (async () => {
    const renewed = await refresh(tokens);
    // XX: someone who signed out in the meantime stays signed out.
    if (renewed) await redis().set(key, JSON.stringify(renewed), 'KEEPTTL', 'XX');
    else await redis().del(key);
    return renewed;
  })().finally(() => renewing.delete(key));
  renewing.set(key, renewal);
  return renewal;
}

export async function endSession(session: Session, cookies: AstroCookies): Promise<void> {
  await redis().del(session.key);
  cookies.delete(cookieName('session'), cookieOptions());
}
