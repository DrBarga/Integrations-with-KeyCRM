export type QueryValue = string | number | boolean | null | undefined;

export interface HttpClientOptions {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
  retryCount?: number;
  minIntervalMs?: number;
}

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown
  ) {
    super(message);
  }
}

export class HttpClient {
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;
  private readonly retryCount: number;
  private readonly minIntervalMs: number;
  private nextRequestAt = 0;

  constructor(private readonly options: HttpClientOptions) {
    this.baseUrl = new URL(options.baseUrl);
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.retryCount = options.retryCount ?? 2;
    this.minIntervalMs = options.minIntervalMs ?? 0;
  }

  get<T>(path: string, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>("GET", path, undefined, query);
  }

  post<T>(path: string, body?: unknown, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>("POST", path, body, query);
  }

  put<T>(path: string, body?: unknown, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>("PUT", path, body, query);
  }

  patch<T>(path: string, body?: unknown, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>("PATCH", path, body, query);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, QueryValue>
  ): Promise<T> {
    const url = this.buildUrl(path, query);
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.retryCount; attempt += 1) {
      // KeyCRM has a strict per-minute limit, so retries also respect the same pacing.
      await this.waitForRateLimit();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await fetch(url, {
          method,
          headers: this.headers(body),
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal
        });

        const parsedBody = await parseResponseBody(response);

        if (response.ok) {
          return parsedBody as T;
        }

        if (!shouldRetry(response.status) || attempt === this.retryCount) {
          throw new HttpError(`HTTP ${method} ${url.pathname} failed`, response.status, parsedBody);
        }
      } catch (error) {
        lastError = error;
        if (error instanceof HttpError || attempt === this.retryCount) {
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }

      await delay(350 * (attempt + 1));
    }

    throw lastError instanceof Error ? lastError : new Error("Unexpected HTTP client error");
  }

  private headers(body?: unknown): HeadersInit {
    const headers: Record<string, string> = {
      Accept: "application/json"
    };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    if (this.options.token) {
      headers.Authorization = `Bearer ${this.options.token}`;
    }

    return headers;
  }

  private buildUrl(path: string, query?: Record<string, QueryValue>): URL {
    // Preserve base paths such as `/v1`; `new URL("/x", base)` would otherwise drop them.
    const baseHref = this.baseUrl.href.endsWith("/") ? this.baseUrl.href : `${this.baseUrl.href}/`;
    const url = new URL(path.replace(/^\/+/, ""), baseHref);

    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }

    return url;
  }

  private async waitForRateLimit(): Promise<void> {
    if (this.minIntervalMs <= 0) {
      return;
    }

    const now = Date.now();
    const waitMs = Math.max(0, this.nextRequestAt - now);
    this.nextRequestAt = Math.max(now, this.nextRequestAt) + this.minIntervalMs;

    if (waitMs > 0) {
      await delay(waitMs);
    }
  }
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function shouldRetry(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
