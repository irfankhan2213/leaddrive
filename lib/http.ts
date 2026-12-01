export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Operation timed out after ${ms}ms`);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function fetchWithTimeout(
  url: string | URL,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit,
  options: { timeoutMs?: number; retries?: number; retryDelayMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 15000, retries = 1, retryDelayMs = 750 } = options;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetchWithTimeout(url, init, timeoutMs);
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function logError(context: string, err: unknown, meta?: Record<string, unknown>) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ level: 'error', context, message, ...meta, ts: new Date().toISOString() }));
}

export function logWarn(context: string, message: string, meta?: Record<string, unknown>) {
  console.warn(JSON.stringify({ level: 'warn', context, message, ...meta, ts: new Date().toISOString() }));
}

/**
 * Resolves the canonical public base URL for links and tracking callbacks,
 * preferring a non-localhost `APP_BASE_URL` over the incoming request origin.
 */
export function getBaseUrl(req: Request): string {
  const requestOrigin = new URL(req.url).origin;
  const configured = process.env.APP_BASE_URL?.trim();
  if (!configured || configured.includes('localhost')) return requestOrigin;
  return configured.replace(/\/+$/, '');
}
