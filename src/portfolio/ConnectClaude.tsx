import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { call } from './api';
import { Frame, type MenuItem } from './Frame';
import './map/map.css';
import './lead/lead.css';

const FROM_CLAUDE = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];
const hostOf = (u: string | null) => { try { return new URL(u ?? '').hostname; } catch { return ''; } };

/**
 * /portfolio/connect (staff). Sent here by Claude: allow it or not. Opened by
 * hand: how to add it, and how to stop it (api/src/portal/connector.ts).
 */
export function ConnectClaude({ who, staff, menu }: { who: { name: string; role?: string }; staff: boolean; menu: MenuItem[] }) {
  const [params] = useSearchParams();
  const asked = params.has('client_id');
  const [state, setState] = useState<{ url: string; connected: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    document.title = 'Connect Claude · Westrom Group';
    if (staff && !asked) void call<{ url: string; connected: boolean }>('/connect').then((r) => (r.ok ? setState(r.data) : setError(r.error)));
  }, [staff, asked]);

  const answer = async (allow: boolean) => {
    setBusy(true); setError(null);
    const r = await call<{ to: string }>('/connect', { ...Object.fromEntries(FROM_CLAUDE.map((k) => [k, params.get(k) ?? undefined])), allow });
    if (r.ok) window.location.assign(r.data.to); else { setBusy(false); setError(r.error); }
  };
  const off = async () => { const r = await call('/connect/off', {}); if (r.ok && state) setState({ ...state, connected: false }); else if (!r.ok) setError(r.error); };
  const copy = async () => { try { await navigator.clipboard.writeText(state!.url); setCopied(true); } catch { /* the address can be selected by hand */ } };

  return (
    <Frame label="Claude" who={who} menu={menu}>
      <section className="lx-jon lx-connect" data-tone="paper" id="top">
        {!staff ? <><h1 className="mx-headline">Only for <em>Westrom staff.</em></h1><p>Sign in with your westromgroup.com email.</p></> : asked ? (
          <>
            <h1 className="mx-headline">Let Claude <em>draft for you?</em></h1>
            <div className="lx-details">
              <ul className="lx-can">
                <li><Check size={18} aria-hidden="true" /> Look up a home in the county file</li>
                <li><Check size={18} aria-hidden="true" /> Draft a lead’s page</li>
                <li><Check size={18} aria-hidden="true" /> See who opened what</li>
              </ul>
              <p><b>You open every page yourself.</b> Claude cannot send anything or show a draft to a lead.</p>
              <div className="lx-lead-foot">
                <button type="button" className="mx-btn" disabled={busy} onClick={() => void answer(true)}>Allow Claude</button>
                <button type="button" className="mx-link" disabled={busy} onClick={() => void answer(false)}>No</button>
              </div>
              <p className="lx-muted">You go back to {hostOf(params.get('redirect_uri')) || 'Claude'}. Only allow this if you just pressed Connect there.</p>
            </div>
          </>
        ) : (
          <>
            <h1 className="mx-headline">Ask Claude, <em>from your phone.</em></h1>
            <div className="lx-details">
              <p className="lx-say">“Draft a page for June, 77 Juniper Bend, Keller 76248, 3 bedrooms.”</p>
              <h2 className="lx-h">Set it up once</h2>
              <ol className="lx-steps">
                <li>On a computer, open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">Claude’s connectors</a>, then Add, then Add custom connector. <small>On a Team plan, an owner of the plan adds it for everyone.</small></li>
                <li>Paste this address.
                  {state && <span className="lx-copy"><input readOnly aria-label="Connector address" value={state.url} onFocus={(e) => e.currentTarget.select()} /><button type="button" className="mx-btn" onClick={() => void copy()}>{copied ? <><Check size={16} aria-hidden="true" /> Copied</> : <><Copy size={16} aria-hidden="true" /> Copy</>}</button></span>}
                </li>
                <li>Press Connect, and sign in with your Westrom email.</li>
              </ol>
              {state?.connected && <p className="lx-status"><Check size={16} aria-hidden="true" /> Claude is connected for you. <button type="button" className="mx-link" onClick={() => void off()}>Disconnect</button></p>}
            </div>
          </>
        )}
        {error && <p className="pf-alert" role="alert">{error}</p>}
      </section>
    </Frame>
  );
}
