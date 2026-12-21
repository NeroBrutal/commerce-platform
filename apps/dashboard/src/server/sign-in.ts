import * as oidc from 'openid-client';
import { settings } from './settings.js';

let ready: Promise<oidc.Configuration> | undefined;

/**
 * The sign-in service, read through its address on the private network. It answers with the public address for what a
 * browser opens, and the private one for what this server calls.
 */
function service(): Promise<oidc.Configuration> {
  ready ??= discover().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

async function discover() {
  const { AUTH_INTERNAL_URL, AUTH_DASHBOARD_SECRET } = settings();
  const response = await fetch(`${AUTH_INTERNAL_URL}/.well-known/openid-configuration`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`The sign-in service answered ${response.status}`);
  const about = (await response.json()) as oidc.ServerMetadata;
  const config = new oidc.Configuration(
    about,
    'commerce-dashboard',
    undefined,
    oidc.ClientSecretPost(AUTH_DASHBOARD_SECRET),
  );
  // Only when the installation itself chose http, as a local one does.
  if (AUTH_INTERNAL_URL.startsWith('http:')) oidc.allowInsecureRequests(config);
  return config;
}

const callbackUrl = () => `${settings().DASHBOARD_URL}/auth/callback`;

/** What must come back unchanged for a sign-in to count. */
export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  to: string;
}

export async function startSignIn(to: string, language: string): Promise<{ url: URL; attempt: Attempt }> {
  const attempt = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(), to };
  const url = oidc.buildAuthorizationUrl(await service(), {
    redirect_uri: callbackUrl(),
    scope: 'openid profile email',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier),
    code_challenge_method: 'S256',
    ui_locales: language,
  });
  return { url, attempt };
}

export interface Tokens {
  access: string;
  refresh: string;
  id: string;
  /** When the access token ends, in milliseconds. */
  until: number;
}

const tokensFrom = (answer: oidc.TokenEndpointResponse, before?: Tokens): Tokens => ({
  access: answer.access_token,
  refresh: answer.refresh_token ?? before?.refresh ?? '',
  id: answer.id_token ?? before?.id ?? '',
  until: Date.now() + (answer.expires_in ?? 60) * 1000,
});

export async function finishSignIn(search: string, attempt: Attempt): Promise<Tokens> {
  const answer = await oidc.authorizationCodeGrant(await service(), new URL(callbackUrl() + search), {
    expectedState: attempt.state,
    expectedNonce: attempt.nonce,
    pkceCodeVerifier: attempt.verifier,
    idTokenExpected: true,
  });
  return tokensFrom(answer);
}

/** Null when the sign-in service says it is over; throws when it cannot be reached. */
export async function refresh(tokens: Tokens): Promise<Tokens | null> {
  try {
    return tokensFrom(await oidc.refreshTokenGrant(await service(), tokens.refresh), tokens);
  } catch (error) {
    if (error instanceof oidc.ResponseBodyError && error.error === 'invalid_grant') return null;
    throw error;
  }
}

export async function signOutUrl(tokens: Tokens): Promise<URL> {
  return oidc.buildEndSessionUrl(await service(), {
    id_token_hint: tokens.id,
    post_logout_redirect_uri: `${settings().DASHBOARD_URL}/`,
  });
}
