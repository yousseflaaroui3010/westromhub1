/*
 * The copy of a repair photo the owner gets: made in the staff member's browser,
 * at most 1600 pixels wide or high, turned the right way up, and drawn afresh,
 * so nothing the phone wrote into the file (where it was taken) goes with it.
 */
export const LONGEST = 1600;

/** Width and height that fit in LONGEST, never enlarged. */
export function fit(w: number, h: number, longest = LONGEST): [number, number] {
  const k = Math.min(1, longest / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/**
 * The JPEG without its EXIF, XMP, IPTC and comment parts. The drawing holds nothing of the phone's, but Safari's
 * encoder writes parts of its own (sizes, colours), and the API refuses any of them rather than judge them.
 */
export function bare(jpeg: Uint8Array): Uint8Array<ArrayBuffer> {
  const keep: Uint8Array[] = [jpeg.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff && jpeg[i + 1] !== 0xda) {
    if (jpeg[i + 1] === 0xff) { i++; continue; }
    const end = i + 2 + ((jpeg[i + 2] << 8) | jpeg[i + 3]);
    if (![0xe1, 0xed, 0xfe].includes(jpeg[i + 1])) keep.push(jpeg.subarray(i, end));
    i = end;
  }
  keep.push(jpeg.subarray(i));
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  keep.reduce((at, k) => { out.set(k, at); return at + k.length; }, 0);
  return out;
}

export async function cleanPhoto(original: Blob): Promise<Blob> {
  const picture = await createImageBitmap(original, { imageOrientation: 'from-image' });
  try {
    const [w, h] = fit(picture.width, picture.height);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#fff'; // a see-through picture gets a white ground, not a black one
    pen.fillRect(0, 0, w, h);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(picture, 0, 0, w, h);
    const copy = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.84));
    if (!copy) throw new Error('no copy');
    return new Blob([bare(new Uint8Array(await copy.arrayBuffer()))], { type: 'image/jpeg' });
  } finally { picture.close(); }
}
