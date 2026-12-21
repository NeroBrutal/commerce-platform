import { z } from 'zod';

const schema = z.object({
  DASHBOARD_URL: z.url().transform((url) => new URL(url).origin),
  API_INTERNAL_URL: z.url().transform((url) => url.replace(/\/$/, '')),
  AUTH_INTERNAL_URL: z.url().transform((url) => url.replace(/\/$/, '')),
  AUTH_DASHBOARD_SECRET: z.string().min(16),
  REDIS_URL: z.string().min(1),
});

let read: z.output<typeof schema> | undefined;

/** Read when the server runs, not when it is built: the same image serves every installation. */
export function settings() {
  if (!read) {
    const result = schema.safeParse(process.env);
    if (!result.success) throw new Error(`These settings are missing or wrong:\n${z.prettifyError(result.error)}`);
    read = result.data;
  }
  return read;
}

/** Cookies are locked to https wherever the dashboard uses it. Only a local setup is without. */
export const isSecure = () => settings().DASHBOARD_URL.startsWith('https:');
