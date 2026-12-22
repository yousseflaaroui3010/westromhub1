/* What our homes nearby rent for: shared by a lead's rent page and an owner's empty home. */

/** A home we look after nearby: never which one. `days` is known in the demo only: Rentvine cannot say how long a home took to rent. */
export interface Nearby { days?: number; sqft: number | null; beds: number | null; rentCents: number }

/* ---------------- The label on the rent chart ---------------- */

export interface Spot { dx: number; dy: number; anchor: 'start' | 'middle' | 'end' }
/** Beside the dot, then above and below it. */
const SPOTS: Spot[] = [
  { dx: 20, dy: -14, anchor: 'start' }, { dx: -20, dy: -14, anchor: 'end' }, { dx: 20, dy: 30, anchor: 'start' }, { dx: -20, dy: 30, anchor: 'end' },
  { dx: 0, dy: -26, anchor: 'middle' }, { dx: 0, dy: 42, anchor: 'middle' }, { dx: 22, dy: 8, anchor: 'start' }, { dx: -22, dy: 8, anchor: 'end' },
];
/** The first place for "Your home" where it covers no other home and stays in the picture. Sized for the phone, where the words are biggest. */
export function labelSpot(me: { x: number; y: number }, dots: { x: number; y: number }[], frame: { l: number; r: number; t: number; b: number }, spots = SPOTS): Spot {
  const wide = 118, up = 20, down = 6, room = 9;
  const covered = (s: Spot) => {
    const x0 = me.x + s.dx - (s.anchor === 'end' ? wide : s.anchor === 'middle' ? wide / 2 : 0), y = me.y + s.dy;
    if (x0 < frame.l || x0 + wide > frame.r || y - up < frame.t || y + down > frame.b) return 100;
    return dots.filter((d) => d.x > x0 - room && d.x < x0 + wide + room && d.y > y - up - room && d.y < y + down + room).length;
  };
  return spots.reduce((best, s) => (covered(s) < covered(best) ? s : best));
}

/** Where a home's rent sits among the others, in words. Null: its rent is not known. */
export function place(rentCents: number | null, near: Nearby[]): string | null {
  if (!rentCents || !near.length) return null;
  const rents = near.map((n) => n.rentCents);
  const below = rents.filter((r) => r < rentCents).length;
  if (below === 0 && rentCents === Math.min(...rents)) return rentCents === Math.max(...rents) ? 'the same as all of them' : 'the same as the lowest';
  return rentCents < Math.min(...rents) ? 'lower than all of them' : rentCents > Math.max(...rents) ? 'higher than all of them' : `higher than ${below} of ${rents.length}`;
}
