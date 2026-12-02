import { expect, test } from "bun:test";
import { contrast, neutralTone, readArt, toneOf, type Rgb } from "../src/client/artwork-light";

const ink: Rgb = [244, 243, 239];
const rgb = (tone: string) => tone.match(/\d+/g)!.map(Number) as unknown as Rgb;
// Quiet ink: the ink at 64% over the tone.
const quiet = (ground: Rgb) =>
  ground.map((value, index) => value + (ink[index]! - value) * 0.64) as unknown as Rgb;

test("ink and quiet ink keep AA on the tone, whatever the artwork", () => {
  for (const colour of [
    [255, 220, 0],
    [0, 255, 120],
    [255, 0, 0],
    [30, 60, 255],
    [200, 120, 255],
    [210, 150, 60],
  ] as Rgb[]) {
    const tone = rgb(toneOf(colour));
    expect(contrast(ink, tone)).toBeGreaterThanOrEqual(7);
    expect(contrast(quiet(tone), tone)).toBeGreaterThanOrEqual(4.5);
  }
});

test("a pale warm picture (sand, a white wall) gives a warm grey, not brown", () => {
  for (const colour of [
    [196, 178, 148],
    [207, 191, 172],
    [150, 120, 90],
  ] as Rgb[]) {
    const [r, , b] = rgb(toneOf(colour));
    expect(r).toBeGreaterThan(b);
    expect(r - b).toBeLessThanOrEqual(12);
  }
});

test("a grey picture gives the neutral tone", () => {
  expect(toneOf([128, 128, 128])).toBe(neutralTone);
  expect(toneOf([250, 250, 250])).toBe(neutralTone);
});

test("a read that failed isn't kept as no light: the next showing reads the picture again", async () => {
  const src = "https://example.test/cover.jpg";
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved = {
    fetch: globals.fetch,
    createImageBitmap: globals.createImageBitmap,
    document: globals.document,
  };
  let reachable = false;
  globals.fetch = async () => {
    if (!reachable) throw new TypeError("Failed to fetch");
    return new Response("picture");
  };
  globals.createImageBitmap = async () => ({ close() {} });
  const blue = Array.from({ length: 16 * 16 }, () => [30, 60, 220, 255]).flat();
  globals.document = {
    createElement: () => ({
      getContext: () => ({ drawImage() {}, getImageData: () => ({ data: blue }) }),
    }),
  };
  try {
    expect(await readArt(src)).toBeNull();
    reachable = true;
    expect((await readArt(src))?.tone).toBe(toneOf([30, 60, 220]));
  } finally {
    Object.assign(globals, saved);
  }
});
