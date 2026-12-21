import { z } from 'zod';

const address = z.url().transform((url) => url.replace(/\/$/, ''));
const schema = z.object({
  /** Where this server reaches the API, and where a browser does (for pictures). */
  API_INTERNAL_URL: address,
  API_URL: address,
  /** This website's own address. */
  SITE_URL: address,
  /** The store this website shows. Kept on this server. */
  WEBSITE_KEY: z.string().startsWith('web_'),
});

let read: z.output<typeof schema> | undefined;

/** Read when the server runs, so one build serves any store. */
export function settings() {
  if (!read) {
    const result = schema.safeParse(process.env);
    if (!result.success) throw new Error(`These settings are missing or wrong:\n${z.prettifyError(result.error)}`);
    read = result.data;
  }
  return read;
}
