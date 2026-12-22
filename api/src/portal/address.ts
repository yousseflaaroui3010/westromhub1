// Is this the same house? Used wherever another system (Property Meld,
// Propertyware) is joined to a Rentvine home by address.
//
// A wrong match shows one owner another owner's repairs or money, so every
// doubt is a "no": the number and street must agree, a different street type
// ("Oak St" / "Oak Ct") or unit is another home, and the ZIP (or, when one side
// has none, the city) must agree too. With neither ZIP nor city to compare,
// there is no match.

export interface Place { address: string; city?: string | null; zip?: string | null }

const SUFFIX: Record<string, string> = {
  drive: 'dr', street: 'st', lane: 'ln', court: 'ct', road: 'rd', trail: 'trl', avenue: 'ave', av: 'ave', boulevard: 'blvd', place: 'pl',
  circle: 'cir', parkway: 'pkwy', terrace: 'ter', highway: 'hwy', cove: 'cv', ridge: 'rdg', crossing: 'xing', point: 'pt',
  north: 'n', south: 's', east: 'e', west: 'w',
};
const TYPES = new Set(['dr', 'st', 'ln', 'ct', 'rd', 'trl', 'ave', 'blvd', 'pl', 'cir', 'pkwy', 'ter', 'hwy', 'way', 'cv', 'rdg', 'xing', 'pt', 'bnd', 'loop', 'run', 'path', 'row', 'sq']);
const UNIT = /(?:\b(?:apt|apartment|unit|suite|ste)\b\.?\s*#?|#)\s*([a-z0-9-]+)/i;

/** "412 Larkspur Bend Drive, Unit B" → "412 larkspur bend dr". Null when it is not a street address. */
export function streetKey(line: string | null | undefined): string | null {
  const street = (line ?? '').toLowerCase().split(',')[0].replace(UNIT, ' ');
  const words = street.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => SUFFIX[w] ?? w);
  return words.length >= 2 && /^\d+[a-z]?$/.test(words[0]) ? words.join(' ') : null;
}

/** The unit in an address line ("9 Elm St #B" → "b"), or null. */
export const unitKey = (line: string | null | undefined): string | null => (line ?? '').match(UNIT)?.[1].toLowerCase() ?? null;

/** Number and street name without the street type: the group a house is looked up in before samePlace decides. */
export function looseKey(key: string): string {
  const words = key.split(' ');
  return words.length > 2 && TYPES.has(words[words.length - 1]) ? words.slice(0, -1).join(' ') : key;
}

const zip5 = (z: string | null | undefined) => (z ?? '').match(/\d{5}/)?.[0] ?? null;
const cityKey = (c: string | null | undefined) => (c ?? '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\bft\b/g, 'fort').replace(/\s+/g, ' ').trim() || null;

/** `multi`: the home is a building with several units, so records kept on one of its units are its own. */
export function samePlace(home: Place, other: Place, multi = false): boolean {
  const a = streetKey(home.address), b = streetKey(other.address);
  if (!a || !b || looseKey(a) !== looseKey(b)) return false;
  // One side may leave the street type out; two different types are two streets.
  if (a !== b && a !== looseKey(a) && b !== looseKey(b)) return false;
  const ua = unitKey(home.address), ub = unitKey(other.address);
  if (ua !== ub && !(multi && ua === null)) return false;
  const za = zip5(home.zip), zb = zip5(other.zip);
  if (za && zb) return za === zb;
  const ca = cityKey(home.city), cb = cityKey(other.city);
  return !!ca && ca === cb;
}
