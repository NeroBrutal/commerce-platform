import { settings } from './settings.js';

/** Reads from the API for a page being built. Null when the API refuses the token. */
export async function read<T>(path: string, token?: string): Promise<T | null> {
  const response = await fetch(`${settings().API_INTERNAL_URL}/v1${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`The API answered ${response.status} to ${path}`);
  return (await response.json()) as T;
}
