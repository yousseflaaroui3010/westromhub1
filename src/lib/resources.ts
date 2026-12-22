// Owner resources shared by the hub pages (/taxes, /insurance) and the owner
// portfolio's Resources station, so a contact changes in one place.

export const PROTEST_COMPANIES = [
  { name: 'Texas Tax Protest', website: 'https://www.texastaxprotest.com/' },
  { name: 'Ownwell', website: 'https://www.ownwell.com/' },
  { name: "O'Connor & Associates", website: 'https://www.poconnor.com/' },
] as const;

export interface Broker {
  name: string;
  agency: string;
  about: string;
  email: string;
  website?: { href: string; label: string };
}

export const INSURANCE_BROKERS: readonly Broker[] = [
  {
    name: 'Gracie Davis',
    agency: 'Family First Insurance Agency',
    about:
      'Family First is an independent, family-owned agency offering access to over 30 carriers. They focus on providing fast, friendly service from local Texas agents to ensure your investments are insured properly with the best options and coverage.',
    email: 'gracie.davis@familyfirstinsurance.agency',
  },
  {
    name: 'Garret Nees',
    agency: 'Farmers Insurance',
    about:
      'As a dedicated Farmers Insurance agent, Garret specializes in helping property owners understand their coverage options. He works closely with investors to identify potential gaps and structure policies that protect their real estate portfolios effectively.',
    email: 'gnees@farmersagent.com',
    website: { href: 'https://agents.farmers.com/tx/n-richland-hills/garrett-nees/', label: 'agents.farmers.com: Garret Nees' },
  },
];

export const BROKER_DISCLAIMER =
  'Westrom Group has no official affiliation with these brokers and receives absolutely no kickbacks or compensation for these referrals. We are simply sharing contacts that we have worked with personally.';

/** What to look for in a landlord policy (the same three points as the Insurance hub). */
export const POLICY_CHECKS = [
  { title: 'Coverage gaps', body: 'Many landlord policies lack crucial coverage like Loss of Rent or Water Backup.' },
  { title: 'Deductible traps', body: 'Percentage-based wind/hail deductibles can leave you with large out-of-pocket costs after a storm.' },
  { title: 'Premium savings', body: 'Structured correctly, a policy can often give you more protection for a lower annual premium.' },
] as const;

/**
 * The Texas property tax year for a rental, in order. `from`/`to` are month-day
 * ("MM-DD") windows used to mark where the owner is in the year today.
 */
export const TAX_YEAR = [
  { key: 'value', from: '01-01', to: '03-31', when: 'January 1', title: 'Your value is set', body: 'The appraisal district values every property as of January 1.' },
  { key: 'notice', from: '04-01', to: '05-15', when: 'April to May', title: 'Appraisal notices arrive', body: 'Check the new value. A rental can rise by at most 20% a year; a bigger jump means an automatic reduction.' },
  { key: 'deadline', from: '05-15', to: '05-15', when: 'May 15', title: 'Protest deadline', body: 'May 15, or 30 days after your notice was mailed, whichever is later. On a weekend, the next business day.' },
  { key: 'hearings', from: '05-16', to: '08-31', when: 'June to August', title: 'Reviews and hearings', body: 'An informal review with a staff appraiser, then the Appraisal Review Board if needed.' },
  { key: 'bills', from: '09-01', to: '12-31', when: 'October to November', title: 'Tax bills go out', body: 'Your county mails the bill based on the final value.' },
  { key: 'due', from: '01-01', to: '01-31', when: 'January 31', title: 'Taxes are due', body: 'Pay by January 31 to avoid penalty and interest.' },
] as const;

/** The day in May a protest is due: the 15th, or the Monday after when it is a weekend (Texas Tax Code 41.44 and 1.06). */
export const protestDay = (year: number) => { const w = new Date(Date.UTC(year, 4, 15)).getUTCDay(); return w === 6 ? 17 : w === 0 ? 16 : 15; };

export type TaxPhase = (typeof TAX_YEAR)[number]['key'];

/** Where today falls in the tax year (January counts as "taxes due"). */
export function taxPhase(today: Date): TaxPhase {
  const md = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  if (md <= '01-31') return 'due';
  const last = `05-${protestDay(today.getFullYear())}`;
  if (md >= '05-15' && md <= last) return 'deadline';
  return TAX_YEAR.find((s) => s.key !== 'due' && s.key !== 'deadline' && md >= s.from && md <= s.to)?.key ?? 'value';
}

/** True from January 1 to May 15: the window in which an owner should look at their appraisal. */
export const inProtestSeason = (today: Date) => {
  const m = today.getMonth() + 1, d = today.getDate();
  return m < 5 || (m === 5 && d <= protestDay(today.getFullYear()));
};
