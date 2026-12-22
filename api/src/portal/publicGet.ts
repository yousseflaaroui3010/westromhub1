// One GET of a file Property Meld's own answer links to. It keeps files on hosts
// it does not name, so the rule is where a link may NOT go: HTTPS on the usual
// port only, and only to public addresses (never this machine, the private
// network or a metadata address). The address is judged as the connection is
// made, and each redirect again. No login or cookie is sent, and the body stops
// at `max` bytes.

import { lookup } from 'node:dns';
import { get } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');

/** IPv6: only the global range (2000::/3), without the parts that carry an IPv4 address or are for examples. */
const global6 = new BlockList(), odd6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) odd6.addSubnet(net, bits, 'ipv6');

export function isPublic(address: string): boolean {
  const kind = isIP(address);
  return kind === 4 ? !inside.check(address, 'ipv4') : kind === 6 ? global6.check(address, 'ipv6') && !odd6.check(address, 'ipv6') : false;
}

/** The link, when it may be followed at all; throws otherwise. */
export function allowed(link: string): URL {
  const url = new URL(link);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.port || url.username || url.password || (isIP(host) && !isPublic(host))) throw new Error('that link is not followed');
  return url;
}

const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '', 0);
    if (!found.length || found.some((a) => !isPublic(a.address))) return done(new Error('that link is not followed'), '', 0);
    if (options.all) return (done as unknown as (e: null, a: typeof found) => void)(null, found);
    done(null, found[0].address, found[0].family);
  });
};

/** Asking again will not make it smaller. */
export class TooLarge extends Error { constructor() { super('the file is too large'); } }

export type PublicGet = (link: string, max: number) => Promise<Uint8Array>;

export const publicGet: PublicGet = async (link, max) => {
  let url = allowed(link);
  const signal = AbortSignal.timeout(20_000); // all of it, redirects too
  for (let hop = 0; hop < 4; hop++) {
    const got = await new Promise<Uint8Array | string>((resolve, reject) => {
      const req = get(url, { lookup: publicLookup, headers: { Accept: 'image/*', 'Accept-Encoding': 'identity' }, signal }, (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) { res.destroy(); return resolve(res.headers.location); }
        if (status !== 200) { res.destroy(); return reject(new Error(`the file answered HTTP ${status}`)); }
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (b: Buffer) => {
          size += b.length;
          if (size > max) { res.destroy(); reject(new TooLarge()); } else parts.push(b);
        });
        res.on('end', () => resolve(new Uint8Array(Buffer.concat(parts))));
        res.on('error', reject);
      });
      req.on('error', reject);
    });
    if (typeof got !== 'string') return got;
    url = allowed(new URL(got, url).href);
  }
  throw new Error('the file moved too many times');
};
