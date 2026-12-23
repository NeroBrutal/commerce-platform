import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeToken, pkceMatches, returnAllowed, returnMatches, storeOfToken } from '@commerce/core';

const store = '01900000-0000-7000-8000-00000000d3e0';

describe('sign-in tokens', () => {
  it('carry their store and kind, and nothing else can be read from them', () => {
    const access = makeToken('access', store);
    expect(access).toMatch(/^at_[\w-]{65}$/);
    expect(storeOfToken(access, 'access')).toBe(store);
    expect(storeOfToken(access, 'refresh')).toBeNull();
    expect(storeOfToken(makeToken('refresh', store), 'refresh')).toBe(store);
    expect(storeOfToken(`${access}x`, 'access')).toBeNull();
    expect(storeOfToken('ak_' + 'a'.repeat(43), 'access')).toBeNull();
    expect(makeToken('access', store)).not.toBe(access);
  });
});

describe('PKCE', () => {
  it('takes only the verifier whose S256 is the challenge', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches(`${verifier}a`, challenge)).toBe(false);
    expect(pkceMatches('short', createHash('sha256').update('short').digest('base64url'))).toBe(false);
    // The plain method is not accepted: the verifier is never the challenge.
    expect(pkceMatches(verifier, verifier)).toBe(false);
  });
});

describe('addresses to send people back to', () => {
  it('are https, or this computer for an app running on it', () => {
    expect(returnAllowed('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(returnAllowed('http://127.0.0.1:3118/callback')).toBe(true);
    expect(returnAllowed('http://localhost/callback')).toBe(true);
    expect(returnAllowed('http://[::1]:9000/cb')).toBe(true);
    expect(returnAllowed('http://example.com/callback')).toBe(false);
    expect(returnAllowed('https://example.com/callback#x')).toBe(false);
    expect(returnAllowed('https://user:pass@example.com/cb')).toBe(false);
    expect(returnAllowed('javascript:alert(1)')).toBe(false);
    expect(returnAllowed('not an address')).toBe(false);
  });

  it('match exactly, except the port on this computer (RFC 8252)', () => {
    const claude = ['https://claude.ai/api/mcp/auth_callback'];
    expect(returnMatches(claude, 'https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(returnMatches(claude, 'https://claude.ai/api/mcp/auth_callback/')).toBe(false);
    expect(returnMatches(claude, 'https://claude.ai:8443/api/mcp/auth_callback')).toBe(false);
    const local = ['http://localhost/callback', 'http://127.0.0.1/callback'];
    expect(returnMatches(local, 'http://localhost:3118/callback')).toBe(true);
    expect(returnMatches(local, 'http://127.0.0.1:55001/callback')).toBe(true);
    expect(returnMatches(local, 'http://localhost:3118/other')).toBe(false);
    expect(returnMatches(local, 'https://localhost:3118/callback')).toBe(false);
    expect(returnMatches(['http://127.0.0.1/callback'], 'http://localhost:3118/callback')).toBe(false);
  });
});
