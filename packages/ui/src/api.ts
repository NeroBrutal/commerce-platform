import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly requestId?: string,
  ) {
    super(message);
  }
}

/** Calls the API through the dashboard's own server, which adds the sign-in. The browser never holds a token. */
export function api<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return send<T>(path, {
    method,
    signal: signal ?? null,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

/** Sends a file as the request's body, as it is, with its own type. Its name goes in the address. */
export function upload<T>(path: string, file: File, signal?: AbortSignal): Promise<T> {
  const address = `${path}${path.includes('?') ? '&' : '?'}name=${encodeURIComponent(file.name.slice(0, 200))}`;
  return send<T>(address, {
    method: 'POST',
    signal: signal ?? null,
    headers: { 'content-type': file.type || 'application/octet-stream' },
    body: file,
  });
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(0, 'OFFLINE', 'The server cannot be reached. Check your connection.');
  }
  if (response.status === 401) {
    // The sign-in ended: sign in again and come back to this very screen.
    window.location.assign(`/auth/login?to=${encodeURIComponent(location.pathname + location.search)}`);
    return new Promise<T>(() => undefined);
  }
  const text = await response.text();
  const json = parse(text);
  if (response.ok) return json as T;
  const error = (
    json as { error?: { code: string; message: string; fields?: Record<string, string>; requestId?: string } } | null
  )?.error;
  throw new ApiError(
    response.status,
    error?.code ?? 'UNEXPECTED',
    error?.message ?? 'Something went wrong. Try again in a moment.',
    error?.fields,
    error?.requestId,
  );
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export interface Loaded<T> {
  data: T | undefined;
  error: ApiError | undefined;
  /** True while a newer answer is on its way; `data` keeps the last one, so the screen does not jump. */
  loading: boolean;
  reload: () => void;
  set: (data: T) => void;
}

/** Reads an address and reads it again when it changes. Null reads nothing. */
export function useApi<T>(path: string | null): Loaded<T> {
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ to: string; data?: T; error?: ApiError }>();
  const question = path === null ? null : `${round} ${path}`;
  useEffect(() => {
    if (path === null || question === null) return;
    const controller = new AbortController();
    api<T>('GET', path, undefined, controller.signal).then(
      (data) => setAnswer({ to: question, data }),
      (error: ApiError) => {
        if (!controller.signal.aborted) setAnswer({ to: question, error });
      },
    );
    return () => controller.abort();
  }, [path, question]);
  const loading = question !== null && answer?.to !== question;
  return {
    data: answer?.data,
    error: loading ? undefined : answer?.error,
    loading,
    reload: useCallback(() => setRound((n) => n + 1), []),
    set: useCallback((data: T) => setAnswer({ to: question ?? '', data }), [question]),
  };
}

export interface Listed<T> extends Omit<Loaded<T[]>, 'set'> {
  more: (() => void) | undefined;
  loadingMore: boolean;
}

/** A list read page by page. `path` may already have a query. */
export function useList<T extends { id: string }>(path: string): Listed<T> {
  const first = useApi<{ items: T[]; nextCursor: string | null }>(path);
  const [later, setLater] = useState<{ of: unknown; items: T[]; next: string | null }>();
  const [loadingMore, setLoadingMore] = useState(false);
  // Pages read after the first belong to that first page: a new search or a reload starts again.
  const rest = later && later.of === first.data ? later : undefined;
  const next = rest ? rest.next : (first.data?.nextCursor ?? null);

  const more = async () => {
    const of = first.data;
    setLoadingMore(true);
    try {
      const address = `${path}${path.includes('?') ? '&' : '?'}after=${next}`;
      const page = await api<{ items: T[]; nextCursor: string | null }>('GET', address);
      setLater({ of, items: [...(rest?.items ?? []), ...page.items], next: page.nextCursor });
    } catch {
      // The button stays, to try again.
    } finally {
      setLoadingMore(false);
    }
  };
  return {
    data: first.data ? [...first.data.items, ...(rest?.items ?? [])] : undefined,
    error: first.error,
    loading: first.loading,
    reload: first.reload,
    more: next ? () => void more() : undefined,
    loadingMore,
  };
}

/** Builds "?search=x&status=new", leaving out what is empty. */
export function queryOf(values: Record<string, string | undefined>): string {
  const query = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => !!entry[1]));
  return query.size > 0 ? `?${query}` : '';
}
