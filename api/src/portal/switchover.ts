// Propertyware ran the books until October 12, 2026; Rentvine has run them
// since October 13. October therefore lives in both systems, and Rentvine
// records again some money that reached Propertyware after the switch
// ("Rentmoney via PW ..."). One month is read as one history:
//   - a line of the same kind and amount in both systems, a few days apart at
//     most, is one line: it is counted once, from Rentvine;
//   - what only one system holds is taken from that system.
// (The same rule the staff platform uses: domain/two_systems.py.)

import type { Entry, ExplainedMonth } from './ledger';

export const SWITCH_DAY = '2026-10-13';
/** The last month Propertyware holds lines of. */
export const LAST_PROPERTYWARE_MONTH = SWITCH_DAY.slice(0, 7);
const NEAR_DAYS = 4;

const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

const byDate = (a: Entry, b: Entry) => a.date.localeCompare(b.date);

/** One month's lines from both systems, each counted once. */
export function joinEntries(propertyware: Entry[], rentvine: Entry[]): Entry[] {
  const left = rentvine.filter((e) => e.kind !== 'carried').sort(byDate);
  // Both in date order, each taking the earliest line it can: the most pairs there are.
  const only = [...propertyware].sort(byDate).filter((p) => {
    const i = left.findIndex((r) => r.kind === p.kind && r.sign === p.sign && r.amountCents === p.amountCents && apart(p.date, r.date) <= NEAR_DAYS);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
  return [...only, ...rentvine].sort(byDate);
}

/**
 * The 12 months with Propertyware's lines in them. `failed`: Propertyware's copy
 * could not be read, so the months it covers are not the whole story.
 */
export function joinMonths(rentvine: ExplainedMonth[], propertyware: ExplainedMonth[], failed = false): ExplainedMonth[] {
  const older = new Map(propertyware.map((m) => [m.month, m]));
  return rentvine.map((m) => {
    if (m.month > LAST_PROPERTYWARE_MONTH) return m;
    const pw = older.get(m.month);
    // Rentvine opened October with a balance carried over: the month had a Propertyware half, and it is not here.
    if (!pw?.entries.length) return failed || pw?.partial || m.entries.some((e) => e.kind === 'carried') ? { ...m, partial: true } : m;
    return { month: m.month, entries: joinEntries(pw.entries, m.entries), ...(pw.partial ? { partial: true } : {}) };
  });
}
