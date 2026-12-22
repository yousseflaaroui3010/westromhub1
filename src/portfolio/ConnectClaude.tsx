import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { call } from './api';
import { Frame, type MenuItem } from './Frame';
import './map/map.css';
import './connect.css';

const SENT_ALONG = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];
type Key = 'claude' | 'grok';
interface Answer { url: string; connected: Key[]; asking: { name: string; host: string } | null }
type Fault = { status: number; error: string };

const HOW: { key: Key; name: string; href: string; steps: [string, string]; team: string }[] = [
  { key: 'claude', name: 'Claude', href: 'https://claude.ai/customize/connectors', steps: ['Claude’s connectors', 'Press Add, then Add custom connector.'], team: 'On a Team plan, an owner of the plan adds it for everyone first.' },
  { key: 'grok', name: 'Grok', href: 'https://grok.com/connectors', steps: ['Grok’s connectors', 'Press New Connector, then Custom.'], team: 'On a Business plan, an admin of the plan adds it for everyone first.' },
];

/** Every way this page can stop says what happened and has a button that goes on. */
function Stop({ title, children, action, onAction }: { title: ReactNode; children: ReactNode; action: string; onAction: () => void }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => h.current?.focus(), []);
  return (
    <>
      <h1 className="mx-headline cn-title" ref={h} tabIndex={-1}>{title}</h1>
      <div className="cn-card"><p>{children}</p><button type="button" className="mx-btn cn-main" onClick={onAction}>{action}</button></div>
    </>
  );
}

/**
 * /portfolio/connect (staff). Sent here by Claude or Grok: allow it or not. Opened
 * by hand: how to add it, and how to stop it (api/src/portal/connector.ts).
 */
export function ConnectClaude({ who, staff, menu }: { who: { name: string; role?: string }; staff: boolean; menu: MenuItem[] }) {
  const [params, setParams] = useSearchParams();
  // Any part of a request is a request: half a link gets an answer too, not the how-to.
  const asked = SENT_ALONG.some((k) => params.has(k));
  const [got, setGot] = useState<Answer | null>(null);
  const [fault, setFault] = useState<Fault | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const query = params.toString();

  const load = useCallback(() => call<Answer>(`/connect${query ? `?${query}` : ''}`).then((r) => {
    if (r.ok) { setGot(r.data); setFault(null); } else setFault({ status: r.status, error: r.error });
  }), [query]);
  useEffect(() => { if (staff) void load(); }, [staff, load]);
  useEffect(() => { document.title = 'Connect Claude or Grok · Westrom Group'; }, []);
  // Back from Claude with the browser's Back button: the buttons work again.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) { setBusy(false); setNote(null); } };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  // A fresh load keeps this address: after signing in the person is back at the same question.
  const again = () => window.location.reload();
  const change = async () => { const r = await call('/logout', {}); if (r.ok) again(); else setNote({ bad: true, text: r.error }); };
  const failed = (r: Fault) => { setBusy(false); if (r.status === 401 || r.status === 403) setFault(r); else setNote({ bad: true, text: r.error }); };

  const answer = async (allow: boolean) => {
    if (busy || !got?.asking) return;
    setBusy(true); setNote({ bad: false, text: `Going back to ${got.asking.name}.` });
    const r = await call<{ to: string }>('/connect', { ...Object.fromEntries(SENT_ALONG.map((k) => [k, params.get(k) ?? undefined])), allow });
    if (r.ok) window.location.assign(r.data.to); else failed(r);
  };
  const off = async (client: Key, name: string) => {
    if (busy) return;
    setBusy(true);
    const r = await call('/connect/off', { client });
    if (!r.ok) { failed(r); return; }
    setBusy(false); setNote({ bad: false, text: `${name} is disconnected.` });
    setGot((g) => g && { ...g, connected: g.connected.filter((k) => k !== client) });
    document.getElementById(`cn-${client}`)?.focus(); // the button just pressed is gone
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(got!.url); setCopied(true); setNote({ bad: false, text: 'Address copied.' }); }
    catch { box.current?.focus(); setNote({ bad: false, text: 'The address is selected. Copy it by hand.' }); }
  };

  const page = () => {
    if (!staff) return <Stop title={<>Only for <em>Westrom staff.</em></>} action="Use another email" onAction={() => void change()}>You are signed in as {who.name}. Sign out, then sign in with your Westrom Group email. You come back to this page.</Stop>;
    if (fault?.status === 401) return <Stop title={<>Please <em>sign in again.</em></>} action="Sign in" onAction={again}>Your sign-in ended. After you sign in, you come back to this page.</Stop>;
    if (fault) return <Stop title={<>This did <em>not load.</em></>} action="Try again" onAction={() => void load()}>{fault.error}</Stop>;
    if (!got) return <><h1 className="mx-headline cn-title">One moment.</h1><p className="mx-sr" role="status">Loading</p></>;
    if (asked && !got.asking) return <Stop title={<>This link does <em>not work.</em></>} action="See how to connect" onAction={() => { setGot(null); setParams({}); }}>It did not come from Claude or Grok, or a part of it is missing. Nothing was connected. Go back to Claude or Grok and press Connect again.</Stop>;
    if (got.asking) {
      const { name, host } = got.asking;
      return (
        <>
          <h1 className="mx-headline cn-title">Let {name} <em>draft for you?</em></h1>
          <div className="cn-card">
            <h2 className="mx-sr">What {name} can do</h2>
            <ul className="cn-can">
              <li><Check size={18} aria-hidden="true" /> Look up a home in the county file</li>
              <li><Check size={18} aria-hidden="true" /> Draft a lead’s page</li>
              <li><Check size={18} aria-hidden="true" /> See your leads, their contact details, and what they opened</li>
            </ul>
            <p><b>You open every page yourself.</b> {name} cannot send anything or show a draft to a lead.</p>
            <p>You go back to <b>{host}</b>. Only allow this if you just pressed Connect there.</p>
            <div className="cn-row">
              <button type="button" className="mx-btn cn-main" aria-disabled={busy} onClick={() => void answer(true)}>Allow {name}</button>
              <button type="button" className="mx-link cn-quiet" aria-disabled={busy} onClick={() => void answer(false)}>No, go back</button>
            </div>
          </div>
        </>
      );
    }
    return (
      <>
        <h1 className="mx-headline cn-title">Ask Claude or Grok <em>to draft it.</em></h1>
        <div className="cn-card">
          <p className="cn-say">“Draft a page for June, 77 Juniper Bend, Keller 76248, 3 bedrooms.”</p>
          <h2 className="cn-h">Set it up once</h2>
          <p>You need this address:</p>
          <div className="cn-copy">
            <input ref={box} readOnly aria-label="Connector address" value={got.url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="mx-btn cn-main" onClick={() => void copy()}>{copied ? <><Check size={16} aria-hidden="true" /> Copied</> : <><Copy size={16} aria-hidden="true" /> Copy</>}</button>
          </div>
          {HOW.map((h) => (
            <section key={h.key} aria-labelledby={`cn-${h.key}`}>
              <h3 className="cn-h3" tabIndex={-1} id={`cn-${h.key}`}>In {h.name}</h3>
              {got.connected.includes(h.key)
                ? <p className="cn-on"><Check size={16} aria-hidden="true" /> {h.name} is connected for you. <button type="button" className="mx-link cn-quiet" aria-disabled={busy} onClick={() => void off(h.key, h.name)}>Disconnect<span className="mx-sr"> {h.name}</span></button></p>
                : <ol className="cn-steps">
                    <li>On a computer, open <a href={h.href} target="_blank" rel="noopener">{h.steps[0]}<span className="mx-sr"> (opens a new tab)</span></a>. {h.steps[1]} <small>{h.team}</small></li>
                    <li>Paste the address.</li>
                    <li>Press Connect, and sign in with your Westrom email.</li>
                  </ol>}
            </section>
          ))}
        </div>
      </>
    );
  };

  return (
    <Frame label="Claude and Grok" who={who} menu={menu}>
      <section className="cn" data-tone="paper" id="top">
        {page()}
        {/* Always here, so a screen reader hears what is put in it. */}
        <p className={note?.bad ? 'pf-alert cn-note' : 'cn-note'} role={note?.bad ? 'alert' : 'status'}>{note?.text}</p>
      </section>
    </Frame>
  );
}
