export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`The server answered ${status}`)
  }
}

interface Options {
  signal?: AbortSignal
  timeoutMs?: number
  init?: RequestInit
}

/** Fetches JSON, gives up after a while, and turns error pages into errors. */
export async function getJson<T>(url: string, { signal, timeoutMs = 15000, init }: Options = {}): Promise<T> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(new DOMException('Took too long', 'TimeoutError')), timeoutMs)
  const pass = () => stop.abort(signal?.reason)
  if (signal?.aborted) pass()
  signal?.addEventListener('abort', pass, { once: true })
  try {
    const res = await fetch(url, { ...init, signal: stop.signal })
    const text = await res.text()
    if (!res.ok) throw new HttpError(res.status, text.slice(0, 500))
    try {
      return JSON.parse(text) as T
    } catch {
      throw new HttpError(res.status, text.slice(0, 500))
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', pass)
  }
}

const nextFree = new Map<string, number>()

/** Starts calls in the same lane at least `gapMs` apart. The free servers ask for one request per second. */
export async function spaced<T>(lane: string, gapMs: number, run: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const start = Math.max(now, nextFree.get(lane) ?? 0)
  nextFree.set(lane, start + gapMs)
  if (start > now) await new Promise((done) => setTimeout(done, start - now))
  return run()
}
