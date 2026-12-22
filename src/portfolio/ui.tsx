import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';

/** The demo's fixed day. Real pages use the real clock: always take the day from `clock(portfolio)`. */
export const TODAY = new Date('2026-11-15T12:00:00');
export const clock = (p: { real?: boolean }) => (p.real ? new Date() : TODAY);

export const money = (cents: number, opts: { cents?: boolean } = {}) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: opts.cents ? 2 : 0 });

export const shortMoney = (cents: number) => {
  const d = cents / 100;
  return d >= 1000 ? `$${(d / 1000).toFixed(d >= 10_000 ? 0 : 1)}k` : `$${Math.round(d)}`;
};

const parse = (iso: string) => new Date(`${iso.length === 7 ? `${iso}-01` : iso}T12:00:00`);

export const fmtDate = (iso: string, o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  parse(iso).toLocaleDateString('en-US', o);

export const fmtMonth = (ym: string, long = false) =>
  parse(ym).toLocaleDateString('en-US', { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined });

/** Whole calendar days from `today` to a date (negative: past). */
export const daysFrom = (iso: string, today: Date) => {
  const noon = new Date(today);
  noon.setHours(12, 0, 0, 0);
  return Math.round((parse(iso).getTime() - noon.getTime()) / 86_400_000);
};

export const leaseEndShort = (iso: string) => parse(iso).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }).toUpperCase().replace(' ', ' ’');

export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Adds `is-in` once the element scrolls into view; children stagger with --i. */
export function Reveal({ as: Tag = 'div', className = '', children, style, id }: {
  as?: ElementType; className?: string; children: ReactNode; style?: CSSProperties; id?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reducedMotion() || typeof IntersectionObserver === 'undefined') { requestAnimationFrame(() => setInView(true)); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setInView(true); io.disconnect(); } }, { rootMargin: '0px 0px -12% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <Tag ref={ref} id={id} style={style} className={`pf-reveal ${inView ? 'is-in' : ''} ${className}`}>{children}</Tag>;
}

/** Counts from 0 to `target` the first time it is visible. */
export function CountUp({ value, format, duration = 1400 }: { value: number; format: (n: number) => string; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const run = () => {
      if (reducedMotion()) { setShown(value); return; }
      const t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / duration);
        setShown(value * (1 - Math.pow(1 - k, 4)));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    if (typeof IntersectionObserver === 'undefined') { run(); return () => cancelAnimationFrame(raf); }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { run(); io.disconnect(); } });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [value, duration]);
  return <span ref={ref} className="pf-num">{format(shown)}</span>;
}

/** "3 showings, 1 application" */
export const listingCounts = (l: { showings: number; applications: number }) => `${l.showings || 'No'} ${l.showings === 1 ? 'showing' : 'showings'}, ${l.applications || 'no'} ${l.applications === 1 ? 'application' : 'applications'}`;
