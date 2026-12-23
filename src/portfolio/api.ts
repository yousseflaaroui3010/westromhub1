/** The portal API, with a plain sentence for every failure. */
export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string; code?: string };

export const call = <T,>(path: string, body?: unknown) => send<T>(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
/** The file itself is the body. */
export const upload = <T,>(path: string, file: Blob, type: string) => send<T>(path, { method: 'POST', headers: { 'Content-Type': type }, body: file });

async function send<T>(path: string, init: RequestInit): Promise<Result<T>> {
  try {
    const res = await fetch(`/api/portal${path}`, { credentials: 'same-origin', ...init });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, data: data as T };
    const e = data as { error?: string; code?: string };
    return { ok: false, status: res.status, error: e.error ?? 'Something went wrong. Please try again.', code: e.code };
  } catch {
    return { ok: false, status: 0, error: 'You seem to be offline. Check the connection and try again.' };
  }
}
