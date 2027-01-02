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
import { present } from "./values.fixture";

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
    expect(luminance(present(light))).toBeLessThanOrEqual(lightPeak);
    expect(contrast(quiet, present(light))).toBeGreaterThanOrEqual(4.5);
  }
});

const picture = (isBar: (x: number, y: number) => boolean) =>
  Array.from({ length: 64 * 64 }, (_, index) =>
    isBar(index % 64, Math.floor(index / 64))
      ? [0, 0, 0, 255]
      : [120, 110, 60, 255]
  ).flat();
const shapeOf = (isBar: (x: number, y: number) => boolean) =>
  shapeWithin(16 / 9, cropOf(picture(isBar), 64));
test("a film between black bars has the shape of its picture, and a dark one keeps its own", () => {
  expect(shapeOf((x) => x < 8 || x > 55)).toBeCloseTo(4 / 3, 1);
  expect(shapeOf((_, y) => y < 8 || y > 55)).toBeCloseTo(2.4, 1);
  expect(shapeOf((x) => x < 8)).toBe(16 / 9);
  expect(shapeOf((x) => x < 24 || x > 40)).toBe(16 / 9);
});

test("a read that failed isn't kept as no light: the next showing reads the picture again", async () => {
  const src = "https://example.test/cover.jpg";
  const globals = globalThis as Record<string, unknown>;
  const saved = {
    fetch: globals.fetch,
    createImageBitmap: globals.createImageBitmap,
    document: globals.document,
    ImageData: globals.ImageData,
  };
  let reachable = false;
  globals.fetch = () =>
    Promise.try(() => {
      if (!reachable) throw new TypeError("Failed to fetch");
      return new Response("picture");
    });
  globals.createImageBitmap = () => Promise.resolve({ close() {} });
  globals.ImageData = class {
    data = new Uint8ClampedArray(16 * 16 * 4);
  };
  globals.document = {
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        putImageData() {},
        getImageData: (_x: number, _y: number, wide: number, high: number) => ({
          data: Array.from({ length: wide * high }, () => [
            30, 60, 220, 255,
          ]).flat(),
        }),
      }),
      toDataURL: () => "data:image/png;base64,blue",
    }),
  };
  try {
    expect(await readArt(src)).toBeNull();
    reachable = true;
    const art = await readArt(src);
    expect(art?.light).toStartWith("data:");
  } finally {
    Object.assign(globals, saved);
  }
});

test("a picture of a kind Core never reads is asked for once, and has no light", async () => {
  const globals = globalThis as Record<string, unknown>;
  const saved = {
    fetch: globals.fetch,
    createImageBitmap: globals.createImageBitmap,
  };
  let asked = 0;
  globals.fetch = () =>
    Promise.try(() => {
      asked++;
      return Response.json(
        { error: "Couldn't read that picture." },
        { status: 415 }
      );
    });
  globals.createImageBitmap = () => Promise.resolve({ close() {} });
  try {
    const credentials = { origin: "http://couch.test", token: "token" };
    for (let showing = 0; showing < 2; showing++)
      expect(
        await readArt("https://example.test/logo.svg", credentials)
      ).toEqual({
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

const settle = () => Bun.sleep(5);
test("pictures leave connections to Core for sound while their hosts don't answer, and those still shown turn up once they do", async () => {
  const asked: {
    url: string;
    answer: (response: Response | Promise<Response>) => void;
  }[] = [];
  const { fetch } = globalThis;
  globalThis.fetch = ((url: string) => {
    const { promise, resolve: answer } = Promise.withResolvers<Response>();
    asked.push({ url, answer });
    return promise;
  }) as typeof fetch;
  try {
    const credentials = { origin: "https://couch.test", token: "fixture" };
    const read = (name: number) => {
      const { url, release } = readPicture(
        `https://img.example/${name}.jpg`,
        credentials
      );
      return { release, url: url.catch(() => "failed") };
    };
    const left = Array.from({ length: 8 }, (_, index) => read(index));
    const logo = "https://img.example/99.jpg",
      letGo = holdPicture(logo),
      light = readArt(logo, credentials);
    await settle();
    expect(asked).toHaveLength(3);
    const next = [4, 8, 9, 10].map(read);
    for (const { release } of left) release();
    letGo();
    const failures = [
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => new Response("{}", { status: 502 }),
    ];
    for (let done = 0; done < 7; done++) {
      present(asked[done]).answer(
        failures[done]?.() ?? new Response("picture")
      );
      await settle();
      expect(asked).toHaveLength(Math.min(7, done + 4));
    }
    expect(
      asked
        .slice(3)
        .map(({ url }) =>
          Number(/(?<number>\d+)\.jpg/u.exec(url)?.groups?.number)
        )
    ).toEqual([4, 8, 9, 10]);
    for (const { url } of next) expect(await url).toStartWith("blob:");
    const urls: unknown[] = await Promise.all(left.map(({ url }) => url));
    expect(urls).toEqual([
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
    for (const name of [11, 12, 13, 14]) read(name);
    await settle();
    expect(asked).toHaveLength(10);
    for (const { answer } of asked) answer(new Response("picture"));
    await settle();
    present(asked[10]).answer(new Response("picture"));
  } finally {
    globalThis.fetch = fetch;
  }
});
