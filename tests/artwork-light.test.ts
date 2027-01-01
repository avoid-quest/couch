import { expect, test } from "bun:test";
import {
  contrast,
  cropOf,
  shapeWithin,
  dimmed,
  holdPicture,
  lightPeak,
  luminance,
  readArt,
  readPicture,
  type Rgb,
} from "../src/client/artwork-light";

const quiet: Rgb = [161, 157, 151];

test("the quietest ink keeps 4.5:1 over the light, whatever the picture", () => {
  for (const colour of [
    [255, 255, 255],
    [255, 220, 0],
    [0, 255, 120],
    [255, 0, 0],
    [30, 60, 255],
    [200, 120, 255],
    [0, 255, 255],
  ]) {
    const [light] = dimmed([...colour, 255]);
    expect(luminance(light!)).toBeLessThanOrEqual(lightPeak);
    expect(contrast(quiet, light!)).toBeGreaterThanOrEqual(4.5);
  }
});

test("a film between black bars has the shape of its picture, and a dark one keeps its own", () => {
  const picture = (isBar: (x: number, y: number) => boolean) =>
    Array.from({ length: 64 * 64 }, (_, index) =>
      isBar(index % 64, Math.floor(index / 64)) ? [0, 0, 0, 255] : [120, 110, 60, 255],
    ).flat();
  const shape = (isBar: (x: number, y: number) => boolean) =>
    shapeWithin(16 / 9, cropOf(picture(isBar), 64));
  // 4:3 in 16:9, then a wide film between bars above and below.
  expect(shape((x) => x < 8 || x > 55)).toBeCloseTo(4 / 3, 1);
  expect(shape((_, y) => y < 8 || y > 55)).toBeCloseTo(2.4, 1);
  // One side alone, or most of it, is a dark picture.
  expect(shape((x) => x < 8)).toBe(16 / 9);
  expect(shape((x) => x < 24 || x > 40)).toBe(16 / 9);
});

test("a read that failed isn't kept as no light: the next showing reads the picture again", async () => {
  const src = "https://example.test/cover.jpg";
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved = {
    fetch: globals.fetch,
    createImageBitmap: globals.createImageBitmap,
    document: globals.document,
    ImageData: globals.ImageData,
  };
  let reachable = false;
  globals.fetch = async () => {
    if (!reachable) throw new TypeError("Failed to fetch");
    return new Response("picture");
  };
  globals.createImageBitmap = async () => ({ close() {} });
  globals.ImageData = class {
    data = new Uint8ClampedArray(16 * 16 * 4);
  };
  globals.document = {
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        putImageData() {},
        getImageData: (_x: number, _y: number, wide: number, high: number) => ({
          data: Array.from({ length: wide * high }, () => [30, 60, 220, 255]).flat(),
        }),
      }),
      toDataURL: () => "data:image/png;base64,blue",
    }),
  };
  try {
    expect(await readArt(src)).toBeNull();
    reachable = true;
    expect((await readArt(src))?.light).toStartWith("data:");
  } finally {
    Object.assign(globals, saved);
  }
});

test("a picture of a kind Core never reads is asked for once, and has no light", async () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved = { fetch: globals.fetch, createImageBitmap: globals.createImageBitmap };
  let asked = 0;
  globals.fetch = async () => {
    asked++;
    return Response.json({ error: "Couldn't read that picture." }, { status: 415 });
  };
  globals.createImageBitmap = async () => ({ close() {} });
  try {
    const credentials = { origin: "http://couch.test", token: "token" };
    for (let showing = 0; showing < 2; showing++)
      expect(await readArt("https://example.test/logo.svg", credentials)).toEqual({
        light: null,
        glare: { title: 1, top: 1 },
        crop: { across: 1, down: 1 },
        clear: false,
      });
    expect(asked).toBe(1);
  } finally {
    Object.assign(globals, saved);
  }
});

test("pictures leave connections to Core for sound while their hosts don't answer, and those still shown turn up once they do", async () => {
  // Without internet the browser gets none of a page's pictures, so each is read through Core, which waits for its host.
  const asked: { url: string; answer: (response: Response | Promise<Response>) => void }[] = [];
  const { fetch } = globalThis;
  globalThis.fetch = ((url: string) =>
    new Promise<Response>((answer) => asked.push({ url, answer }))) as unknown as typeof fetch;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  try {
    const credentials = { origin: "https://couch.test", token: "fixture" };
    const read = (name: number) => {
      const { url, release } = readPicture(`https://img.example/${name}.jpg`, credentials);
      return { release, url: url.catch(() => "failed") };
    };
    const left = Array.from({ length: 8 }, (_, index) => read(index));
    // A picture's light is read apart from it, in the same line.
    const logo = "https://img.example/99.jpg",
      letGo = holdPicture(logo),
      light = readArt(logo, credentials);
    await settle();
    // A browser has six connections to Core.
    expect(asked).toHaveLength(3);
    // The page is left: its pictures that haven't had their turn aren't read, but for one the next page shows as well.
    const next = [4, 8, 9, 10].map(read);
    for (const { release } of left) release();
    letGo();
    // One that fails or is refused makes room too, each for one other.
    const failures = [
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => new Response("{}", { status: 502 }),
    ];
    for (let done = 0; done < 7; done++) {
      asked[done]!.answer(failures[done]?.() ?? new Response("picture"));
      await settle();
      expect(asked).toHaveLength(Math.min(7, done + 4));
    }
    expect(asked.slice(3).map(({ url }) => Number(/(\d+)\.jpg/.exec(url)?.[1]))).toEqual([
      4, 8, 9, 10,
    ]);
    for (const { url } of next) expect(await url).toStartWith("blob:");
    expect(await Promise.all(left.map(({ url }) => url))).toEqual([
      "failed",
      "failed",
      expect.stringContaining("blob:"),
      "failed",
      expect.stringContaining("blob:"),
      "failed",
      "failed",
      "failed",
    ]);
    expect(await light).toBeNull();
    // All three places are free again.
    for (const name of [11, 12, 13, 14]) read(name);
    await settle();
    expect(asked).toHaveLength(10);
    for (const { answer } of asked) answer(new Response("picture"));
    await settle();
    asked[10]!.answer(new Response("picture"));
  } finally {
    globalThis.fetch = fetch;
  }
});
