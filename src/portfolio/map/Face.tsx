import { useState } from 'react';

/** The faces on "Who to ask" and on a lead's team: the person's own photo, or a portrait drawn by the job when there is none. */
export type FaceKind = 'jon' | 'leasing' | 'manager' | 'repairs' | 'accounting' | 'desk';

const HUE: Record<FaceKind, string> = { jon: '#c38b2c', leasing: '#3f6187', manager: '#6a4c7a', repairs: '#b4532f', accounting: '#2f7a55', desk: '#2f6f6a' };

export function Face({ who, photo }: { who: FaceKind; photo?: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  // No alt text: the name is always written next to it.
  if (photo && broken !== photo) return <img className="mx-face is-photo" src={photo} alt="" width={64} height={64} decoding="async" onError={() => setBroken(photo)} />;
  return (
    <svg className="mx-face" viewBox="0 0 64 64" aria-hidden="true" stroke="#1b1d22" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
      <circle cx="32" cy="32" r="31" fill={HUE[who]} stroke="none" opacity=".18" />
      <path d="M12 58c1-12 8-17 20-17s19 5 20 17" fill={HUE[who]} /><circle cx="32" cy="26" r="11" fill="#fbf8f1" />
      {who === 'jon' && <path d="M27 41l5 6 5-6M32 47v8M21 23c1-9 21-9 22 0" />}
      {who === 'leasing' && <path d="M21 25c0-13 22-13 22 0M40 50h8M44 46v8" />}
      {who === 'manager' && <path d="M21 27c-2-14 24-14 22 0 0 5 2 7 2 9M21 27c0 5-2 7-2 9" />}
      {who === 'repairs' && <path d="M20 22h24M22 22c0-11 20-11 20 0" fill="#ffd27a" />}
      {who === 'accounting' && <><circle cx="28" cy="26" r="3.4" /><circle cx="36.5" cy="26" r="3.4" /><path d="M31.4 26h1.7M22 21c3-8 17-8 20 0" /></>}
      {who === 'desk' && <><path d="M21 26c0-15 22-15 22 0" /><path d="M20 25v5M44 25v5M44 30c0 5-4 6-8 6" strokeWidth={2.4} /></>}
    </svg>
  );
}
