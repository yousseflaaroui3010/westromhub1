import { describe, expect, it } from 'vitest';
import { bare, fit } from './cleanPhoto';

describe("the owner's copy of a photo", () => {
  it('fits in 1600 pixels, keeps its shape, and is never enlarged', () => {
    expect(fit(4032, 3024)).toEqual([1600, 1200]);
    expect(fit(3024, 4032)).toEqual([1200, 1600]);
    expect(fit(800, 600)).toEqual([800, 600]);
    expect(fit(9000, 3)).toEqual([1600, 1]);
  });
  it("drops what Safari's encoder adds, and keeps the picture byte for byte", () => {
    const part = (m: number, ...body: number[]) => [0xff, m, 0, body.length + 2, ...body];
    const picture = [0xff, 0xda, 0, 2, 9, 0xff, 0, 0xe1, 8, 0xff, 0xd9];
    const made = new Uint8Array([0xff, 0xd8, ...part(0xe0, 1, 2), ...part(0xe1, 3, 4, 5), ...part(0xed, 6), ...part(0xe2, 7), ...part(0xfe, 8), ...part(0xdb, 9), ...picture]);
    expect([...bare(made)]).toEqual([0xff, 0xd8, ...part(0xe0, 1, 2), ...part(0xe2, 7), ...part(0xdb, 9), ...picture]);
  });
});
