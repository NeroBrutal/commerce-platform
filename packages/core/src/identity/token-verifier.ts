import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

const claims = z.object({
  sub: z.string().min(1),
  email: z.email(),
  email_verified: z.boolean().default(false),
  name: z.string().optional(),
});
export type Identity = z.output<typeof claims>;

/** Checks that a token was issued by our sign-in service, for this API, and has not expired. */
export class TokenVerifier {
  constructor(private readonly options: { issuer: string; audience: string; keys: JWTVerifyGetKey }) {}

  /** `keysUrl` is where this server reaches the sign-in service; `issuer` is the address people use. */
  static remote(options: { issuer: string; audience: string; keysUrl: string }): TokenVerifier {
    return new TokenVerifier({ ...options, keys: createRemoteJWKSet(new URL(options.keysUrl)) });
  }

  async verify(token: string): Promise<Identity | null> {
    try {
      const { payload } = await jwtVerify(token, this.options.keys, {
        issuer: this.options.issuer,
        audience: this.options.audience,
        algorithms: ['RS256', 'ES256'],
        requiredClaims: ['exp', 'sub'],
      });
      return claims.parse(payload);
    } catch (error) {
      // The sign-in service being unreachable is our problem, not a wrong token.
      if (error instanceof TypeError || (error as { code?: string }).code === 'ERR_JWKS_TIMEOUT') throw error;
      return null;
    }
  }
}
