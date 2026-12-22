// Staff photos on our own site (public/team), taken from the team page of
// westromgroup.com on 2026-12-22. Found by email, so when someone covers for a
// colleague the picture is theirs too; no photo, no picture of anyone else.
const PHOTOS = new Set(['nathan', 'al', 'raeann', 'marifer', 'heather', 'andrea', 'jon']);

export function photoOf(email: string | null | undefined): string | null {
  const [who, domain] = (email ?? '').trim().toLowerCase().split('@');
  return domain === 'westromgroup.com' && PHOTOS.has(who) ? `/team/${who}.webp` : null;
}
