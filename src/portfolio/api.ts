/** The portal API, with a plain sentence for every failure. */
export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string; code?: string };

export async function call<T>(path: string, body?: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(`/api/portal${path}`, body === undefined
      ? { credentials: 'same-origin' }
      : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, data: data as T };
    const e = data as { error?: string; code?: string };
    return { ok: false, status: res.status, error: e.error ?? 'Something went wrong. Please try again.', code: e.code };
  } catch {
    return { ok: false, status: 0, error: 'You seem to be offline. Check the connection and try again.' };
  }
}
