import { expect, test } from "bun:test";

import {
  artworkResponse,
  artworkSizeLimit,
  createArtworkCache,
  currentPicture,
} from "../src/server/artwork";
import { statusOf } from "./values.fixture";

const ask = (url: string, init?: RequestInit) =>
  new Request(
    `http://couch.test/api/artwork?${new URLSearchParams({ url })}`,
    init
  );
const paired = () => {};
const stays = () => Promise.resolve(undefined);
const picture = (type: string, body: BodyInit = new Uint8Array([1, 2, 3])) =>
  (() =>
    Promise.resolve(
      new Response(body, {
        headers: { "content-type": type },
      })
    )) as unknown as typeof fetch;

test("returns a public picture's bytes from Core's origin, marked so nothing in it runs", async () => {
  const response = await artworkResponse(
    ask("https://img.example/cover.jpg"),
    paired,
    stays,
    picture("image/jpeg")
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/jpeg");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("content-security-policy")).toContain("sandbox");
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
});

test("asks only for pairs, web addresses and raster pictures within the limit", async () => {
  expect(
    await statusOf(
      artworkResponse(
        ask("https://img.example/a.jpg"),
        () => {
          throw new Error("Pair this device first.");
        },
        stays,
        picture("image/jpeg")
      )
    )
  ).toBe(401);
  for (const address of [
    "file:///etc/passwd",
    "https://user:secret@img.example/a.jpg",
    "not an address",
  ])
    expect(
      await statusOf(
        artworkResponse(ask(address), paired, stays, picture("image/jpeg"))
      )
    ).toBe(400);
  expect(
    await statusOf(
      artworkResponse(
        ask("https://img.example/logo.svg"),
        paired,
        stays,
        picture("image/svg+xml")
      )
    )
  ).toBe(415);
  expect(
    await statusOf(
      artworkResponse(
        ask("https://img.example/page"),
        paired,
        stays,
        picture("text/html")
      )
    )
  ).toBe(502);
  expect(
    await statusOf(
      artworkResponse(
        ask("https://img.example/huge.png"),
        paired,
        stays,
        picture("image/png", new Uint8Array(artworkSizeLimit + 1))
      )
    )
  ).toBe(502);
});

test("a picture read before comes from Core's memory, not its host, and still only for pairs", async () => {
  const cache = createArtworkCache();
  let fetches = 0;
  const counted = (() =>
    Promise.try(() => {
      fetches++;
      return new Response(new Uint8Array([4, 5, 6]), {
        headers: { "content-type": "image/png" },
      });
    })) as unknown as typeof fetch;
  for (let read = 0; read < 2; read++) {
    const response = await artworkResponse(
      ask("https://img.example/kept.png"),
      paired,
      stays,
      counted,
      cache
    );
    expect(response.headers.get("content-security-policy")).toContain(
      "sandbox"
    );
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
      4, 5, 6,
    ]);
  }
  expect(fetches).toBe(1);
  expect(
    await statusOf(
      artworkResponse(
        ask("https://img.example/kept.png"),
        () => {
          throw new Error("Pair this device first.");
        },
        stays,
        counted,
        cache
      )
    )
  ).toBe(401);
  await artworkResponse(
    ask("https://img.example/page"),
    paired,
    stays,
    picture("text/html"),
    cache
  );
  expect(
    await statusOf(
      artworkResponse(
        ask("https://img.example/page"),
        paired,
        stays,
        picture("image/jpeg"),
        cache
      )
    )
  ).toBe(200);
});

test("the cache keeps the newest pictures within its byte budget, counting their addresses", () => {
  const cache = createArtworkCache(404);
  cache.set("a", "image/png", new Uint8Array(100));
  cache.set("b", "image/png", new Uint8Array(100));
  cache.set("c", "image/png", new Uint8Array(100));
  cache.get("a");
  cache.set("d", "image/png", new Uint8Array(100));
  cache.set("e", "image/png", new Uint8Array(100));
  expect(cache.size).toBe(404);
  expect(cache.get("b")).toBeUndefined();
  for (const key of ["a", "c", "d", "e"]) expect(cache.get(key)).toBeDefined();
});

test("a saved picture is read from its address, or else from where it is by now", async () => {
  const video = "https://i.ytimg.com/vi/P60oN47lTrc/hq720";
  const old = "https://cdn.streamingcommunityz.old/images/a.webp";
  const moved = "https://cdn.streamingunity.now/images/a.webp";
  const picture = () =>
    new Response("picture", { headers: { "content-type": "Image/WebP" } });
  const page = () =>
    new Response("page", { headers: { "content-type": "text/html" } });
  const cutShort = () =>
    new Response(
      new ReadableStream({ start: (body) => body.error(new Error("reset")) }),
      {
        headers: { "content-type": "image/webp" },
      }
    );
  const read = async (
    saved: string,
    answers: Record<string, () => Response>
  ) => {
    const asked: string[] = [];
    const { status } = await artworkResponse(
      ask(saved),
      paired,
      (address) =>
        currentPicture(address, () =>
          Promise.resolve("https://streamingunity.now")
        ),
      ((address: string) =>
        Promise.try(() => {
          asked.push(address);
          return (answers[address] ?? page)();
        })) as unknown as typeof fetch,
      createArtworkCache()
    );
    return [status, ...asked];
  };
  expect(await read(old, { [old]: picture })).toEqual([200, old]);
  expect(await read(old, { [moved]: picture })).toEqual([200, old, moved]);
  expect(await read(old, { [old]: cutShort, [moved]: picture })).toEqual([
    200,
    old,
    moved,
  ]);
  expect(await read(moved, {})).toEqual([502, moved]);
  const trial = `${video}_custom_2.jpg?sqp=x&rs=y`;
  expect(await read(trial, { [`${video}.jpg`]: picture })).toEqual([
    200,
    trial,
    `${video}.jpg`,
  ]);
});
