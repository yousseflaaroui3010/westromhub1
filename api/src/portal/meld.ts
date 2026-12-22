// Maintenance requests ("melds") from PropertyMeld, read only, for the owner's
// "Care" chapter. Ported from the deposit dashboard's client
// (backend/clients/propertymeld_client.py), keeping its hard-won rules:
// - OAuth2 client credentials (POST oauth/token/); every call carries the
//   Bearer token AND X-Multitenant-Id, or PropertyMeld answers 400.
// - `property=` filters /meld/; `order_by=-created` sorts; pages follow `next`.
// - `completion_date` is the FIRST VENDOR APPOINTMENT; `marked_complete` is the
//   real closing date, so "days to fix" uses marked_complete only.
// Only a short title, status, priority, dates and the vendor's name leave this
// file: no tenant names, phones, emails, estimates or long descriptions.

import { publicGet, TooLarge, type PublicGet } from './publicGet';
import { looseKey, samePlace, streetKey, type Place } from './address';

export interface PmCreds { clientId: string; clientSecret: string; multitenantId: string }
export interface Meld {
  /** Property Meld's own number, to ask for its photos (staff only). */
  id?: string | null;
  ref: string | null; title: string; status: string; priority: string | null; opened: string | null; closed: string | null; open: boolean;
  /** The vendor who accepted it, when there is exactly one. */
  vendor?: string | null;
  /** The next booked visit (open requests only), as a day in Texas. */
  visit?: string | null;
}
/** One file on a request, by who put it there. The links run out after a while. */
export interface MeldFile { id: string; role: 'resident' | 'vendor' | 'manager'; name: string; url: string; thumb: string | null; created: string | null }
export interface MeldFiles { list(meldId: string): Promise<MeldFile[]>; read(link: string, max: number): Promise<Uint8Array> }
/** `multi`: a building with several units (its units' requests are its own). */
export type MeldReader = (home: Place, multi?: boolean) => Promise<Meld[] | null>;

const BASE = 'https://api.propertymeld.com/api/v2/';
const CANCELLED = /cancel/i;
const DONE = /complete/i;
const short = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');
const dayOf = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

const objects = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);
export const texasDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
/** The one vendor who said yes and is still on it. */
function vendorOf(raw: Record<string, unknown>): string | null {
  const names = objects(raw.vendor_assignment_requests).filter((r) => r.accepted && !r.rejected && !r.canceled)
    .map((r) => short((r.vendor as Record<string, unknown> | null)?.name, 60)).filter(Boolean);
  return new Set(names).size === 1 ? names[0] : null;
}
function visitOf(raw: Record<string, unknown>, now: number): string | null {
  const today = texasDay(now);
  const days = objects(raw.vendorappointment).flatMap((a) => {
    const start = ((a.availability_segment as Record<string, unknown> | null)?.event as Record<string, unknown> | null)?.dtstart;
    if (typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start)) return [start]; // a day without an hour
    const at = typeof start === 'string' ? Date.parse(start) : NaN;
    return Number.isFinite(at) ? [texasDay(at)] : [];
  });
  return days.filter((d) => d >= today).sort()[0] ?? null;
}

export function slimMeld(raw: Record<string, unknown>, now = Date.now()): Meld | null {
  const status = short(raw.status, 40);
  if (!status || CANCELLED.test(status)) return null;
  const closed = dayOf(raw.marked_complete);
  const open = !closed && !DONE.test(status);
  return {
    id: /^\d{1,15}$/.test(String(raw.id ?? '')) ? String(raw.id) : null,
    ref: short(raw.reference_id, 20) || null,
    title: short(raw.brief_description, 90) || 'Maintenance request',
    status, priority: short(raw.priority, 20) || null,
    opened: dayOf(raw.created), closed,
    open, vendor: vendorOf(raw), visit: open ? visitOf(raw, now) : null,
  };
}

export function propertyMeld(creds: () => Promise<PmCreds | null>, fetchImpl: typeof fetch = fetch, now = () => Date.now(), fromPublic: PublicGet = publicGet): MeldReader & MeldFiles {
  let token: { value: string; until: number; for: string } | null = null;
  let props: { at: number; byStreet: Map<string, { id: string; place: Place }[]> } | null = null;

  async function auth(c: PmCreds): Promise<string> {
    if (token && token.for === c.clientId && token.until > now()) return token.value;
    const res = await fetchImpl(`${BASE}oauth/token/`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.clientId, client_secret: c.clientSecret }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`PropertyMeld sign-in HTTP ${res.status}`);
    const body = await res.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('PropertyMeld gave no token');
    token = { value: body.access_token, until: now() + Math.max(60, (body.expires_in ?? 3600) - 120) * 1000, for: c.clientId };
    return token.value;
  }

  async function all(c: PmCreds, path: string, params: Record<string, string>, maxPages: number): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let url: string | null = `${BASE}${path}?${new URLSearchParams(params)}`;
    for (let i = 0; url && i < maxPages; i++) {
      if (!url.startsWith(BASE)) break; // only follow PropertyMeld's own next links
      const res: Response = await fetchImpl(url, { headers: { Authorization: `Bearer ${await auth(c)}`, Accept: 'application/json', 'X-Multitenant-Id': c.multitenantId }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`PropertyMeld HTTP ${res.status}`);
      const page = await res.json() as { results?: Record<string, unknown>[]; next?: string | null };
      out.push(...(page.results ?? []));
      url = page.next ?? null;
    }
    return out;
  }

  const files: MeldFiles = {
    async list(meldId) {
      const c = await creds();
      if (!c || !/^\d{1,15}$/.test(meldId)) throw new Error('PropertyMeld is not set up');
      const out: MeldFile[] = [];
      for (const role of ['resident', 'vendor', 'manager'] as const) {
        for (const f of await all(c, `meld/${meldId}/file/${role}/`, { limit: '100' }, 2)) {
          const link = (v: unknown) => (typeof v === 'string' && v.startsWith('https://') ? v : null);
          const url = link(f.url);
          if (url && /^\d{1,15}$/.test(String(f.id ?? ''))) out.push({ id: String(f.id), role, name: short(f.filename, 200), url, thumb: link(f.thumbnail), created: typeof f.created === 'string' ? f.created : null });
        }
      }
      return out;
    },
    async read(link, max) {
      const url = new URL(link);
      // The login goes to PropertyMeld's own API only, and never follows a redirect.
      if (url.origin !== new URL(BASE).origin) return fromPublic(link, max);
      const c = await creds();
      if (!c) throw new Error('PropertyMeld is not set up');
      const res = await fetchImpl(link, { headers: { Authorization: `Bearer ${await auth(c)}`, 'X-Multitenant-Id': c.multitenantId }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
      const next = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && next) return fromPublic(new URL(next, link).href, max);
      if (!res.ok) throw new Error(`PropertyMeld HTTP ${res.status}`);
      if (Number(res.headers.get('content-length') ?? 0) > max) throw new TooLarge();
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > max) throw new TooLarge();
      return bytes;
    },
  };

  const read: MeldReader = async (home, multi = false) => {
    const c = await creds();
    if (!c) return null;
    if (!props || now() - props.at > 24 * 3600_000) {
      const byStreet = new Map<string, { id: string; place: Place }[]>();
      for (const p of await all(c, 'property/', { limit: '100' }, 40)) {
        const key = streetKey(short(p.line_1, 120));
        if (!key || p.id == null) continue;
        const line2 = short(p.line_2, 40);
        // A bare "B" or "204" on the second line is a unit; anything else is kept as written.
        const place: Place = {
          address: `${short(p.line_1, 120)}${line2 ? ` ${/^[a-z0-9-]{1,5}$/i.test(line2) ? `#${line2}` : line2}` : ''}`,
          city: short(p.city, 60) || null, zip: short(p.postcode, 12) || null,
        };
        const k = looseKey(key);
        byStreet.set(k, [...(byStreet.get(k) ?? []), { id: String(p.id), place }]);
      }
      props = { at: now(), byStreet };
    }
    const key = streetKey(home.address);
    const ids = key ? (props.byStreet.get(looseKey(key)) ?? []).filter((p) => samePlace(home, p.place, multi)).map((p) => p.id) : [];
    const yearAgo = new Date(now() - 366 * 24 * 3600_000).toISOString().slice(0, 10);
    const melds: Meld[] = [];
    for (const id of ids.slice(0, 6)) {
      for (const raw of await all(c, 'meld/', { property: id, order_by: '-created', limit: '100' }, 5)) {
        const m = slimMeld(raw, now());
        if (m && (!m.opened || m.opened >= yearAgo)) melds.push(m);
      }
    }
    return melds.sort((a, b) => (b.opened ?? '').localeCompare(a.opened ?? '')).slice(0, 40);
  };
  return Object.assign(read, files);
}
