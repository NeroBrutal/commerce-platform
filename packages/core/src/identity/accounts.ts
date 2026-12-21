import { randomInt } from 'node:crypto';

export interface NewAccount {
  email: string;
  name: string;
  password: string;
  /** Ask for a new password at the first sign-in. */
  temporary: boolean;
}

/** Sign-in accounts for staff. The platform never stores a password: the sign-in service does. */
export abstract class Accounts {
  /** False when the email already has an account, which is then left exactly as it is. */
  abstract create(account: NewAccount): Promise<boolean>;
}

const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Easy to read out: no 0/O or 1/l, in groups. About 93 bits. */
export function makePassword(): string {
  const group = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

/** Keycloak's admin API, as a service account that may only manage this realm's users. */
export class KeycloakAccounts extends Accounts {
  constructor(private readonly options: { realmUrl: string; clientId: string; clientSecret: string }) {
    super();
  }

  async create(account: NewAccount): Promise<boolean> {
    const response = await fetch(`${this.adminUrl()}/users`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.token()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        username: account.email,
        email: account.email,
        emailVerified: true,
        enabled: true,
        // The whole name in one field: not everyone has a first and a last one.
        firstName: account.name.trim(),
        credentials: [{ type: 'password', value: account.password, temporary: account.temporary }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 201) return true;
    if (response.status === 409) return false;
    throw new Error(`The sign-in service refused to create an account: HTTP ${response.status}`);
  }

  /** .../realms/commerce becomes .../admin/realms/commerce */
  private adminUrl(): string {
    return this.options.realmUrl.replace('/realms/', '/admin/realms/');
  }

  private async token(): Promise<string> {
    const response = await fetch(`${this.options.realmUrl}/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`The sign-in service refused our service account: HTTP ${response.status}`);
    return ((await response.json()) as { access_token: string }).access_token;
  }
}
