import { z } from 'zod';

/** Reads settings from the environment and stops with a clear list when any is missing or wrong. */
export function readConfig<T extends z.ZodType>(schema: T, env: Record<string, string | undefined> = process.env) {
  // An empty value in an .env file means "not set".
  const given = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = schema.safeParse(given);
  if (result.success) return result.data;
  const lines = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`These settings are missing or wrong:\n${lines.join('\n')}`);
}

export const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a colour such as #1d4ed8');
