/**
 * Delay before the next attempt. Provider rate-limit errors (429/503,
 * "quota", "rate limit") back off in 15 s steps up to a 60 s ceiling —
 * Gemini's free tier resets per-minute, so sub-second retries (the old
 * 50–200 ms ladder) burned every attempt inside one limit window. Other
 * errors retry quickly with jitter.
 */
function retryDelayMs(attempt: number, error: unknown): number {
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const rateLimited =
    /\b429\b|\b503\b|rate.?limit|quota|resource.?exhausted|too many requests/.test(message);
  if (rateLimited) {
    return Math.min(60_000, 15_000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 1_000);
  }
  return Math.min(5_000, 200 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 100);
}

/**
 * Run `fn` up to `attempts` times. The last error is thrown at once when
 * the wait would end after `stopAt`, or when `signal` has aborted.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  attempts: number,
  until: { stopAt?: number | undefined; signal?: AbortSignal | undefined } = {},
): Promise<T> {
  let lastError: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i === attempts || until.signal?.aborted) break;
      const delay = retryDelayMs(i, err);
      if (Date.now() + delay >= (until.stopAt ?? Number.POSITIVE_INFINITY)) break;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}
