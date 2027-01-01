import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { createPassThrough } from "../src/server/pass-through";
import { createSession, type MediaSource } from "../src/server/session";
import { openStore } from "../src/server/store";
import { present } from "./values.fixture";

let fetch: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
beforeEach(() => {
  fetch = spyOn(globalThis, "fetch");
});
afterEach(() => fetch.mockRestore());
const target = { origin: "https://couch.example", userAgent: "Fixture" };

test("Direct media needs no relay when off, but Web Audio requires CORS-readable bytes", async () => {
  const source = "https://radio.example/audio.mp3",
    relay = createPassThrough(() => true);
  fetch.mockImplementation(() =>
    Promise.resolve(
      new Response("audio", { headers: { "Content-Type": "audio/mpeg" } })
    )
  );
  const normal = await relay.prepare(
    "playing",
    { source },
    {},
    target,
    AbortSignal.timeout(3000)
  );
  expect(normal.source).toBe(source);
  const readable = await relay.prepare(
    "playing",
    { source },
    {},
    target,
    AbortSignal.timeout(3000),
    true
  );
  expect(new URL(readable.source).origin).toBe(target.origin);
  expect(new URL(readable.source).pathname).toContain(
    "/api/relay/playing/bytes/"
  );
  const response = await relay.serve(new Request(readable.source));
  expect(await response.text()).toBe("audio");
  await relay.close();
});

test("compressed HLS protects every segment and key even when its playlist allows CORS", async () => {
  const source = "https://radio.example/audio.m3u8",
    relay = createPassThrough(() => true);
  fetch.mockImplementation(() =>
    Promise.resolve(
      new Response(
        '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example/key"\n#EXTINF:2,\nhttps://first.example/segment.ts\n#EXTINF:2,\nhttps://second.example/segment.ts\n',
        {
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Access-Control-Allow-Origin": "*",
          },
        }
      )
    )
  );
  const readable = await relay.prepare(
    "playing",
    { source },
    {},
    target,
    AbortSignal.timeout(3000),
    true
  );
  const response = await relay.serve(new Request(readable.source));
  const playlist = await response.text();
  const urls = [
    ...playlist.matchAll(/https:\/\/couch\.example\/api\/relay\/[^\s"]+/gu),
  ].map((match) => match[0]);
  expect(urls).toHaveLength(3);
  expect(urls.map((url) => new URL(url).searchParams.get("url"))).toEqual([
    "https://keys.example/key",
    "https://first.example/segment.ts",
    "https://second.example/segment.ts",
  ]);
  await relay.close();
});

const answer = (type: string, status = 200) =>
  new Response("sound", { status, headers: { "Content-Type": type } });
const played = async (source: string, kind?: "radio") => {
  const relay = createPassThrough(() => true),
    store = openStore(":memory:"),
    formats: (string | undefined)[] = [];
  const prepare = (playbackId: string) =>
    relay.prepare<MediaSource>(
      playbackId,
      { source },
      {},
      target,
      AbortSignal.timeout(3000)
    );
  const session = createSession(
    { ...store, ...store.playback("one") },
    (command) => {
      if (command.type === "load") formats.push(command.mimeType);
    },
    () => {},
    { resolveSource: (_entry, playbackId) => prepare(playbackId) }
  );
  await session.command({
    type: "enqueue",
    playNow: true,
    entry: { id: "a", title: "Item", source, ...(kind ? { kind } : {}) },
  });
  while (!formats.length) await Bun.sleep(1);
  return {
    formats,
    reload: async () =>
      session.reload(await prepare(present(session.state.player.playbackId))),
    async close() {
      session.close();
      store.close();
      await relay.close();
    },
  };
};

test.each([
  ["a station", "https://radio.example/live", "audio/aacp", 1, "audio/aacp"],
  [
    "a station relayed to a secure page",
    "http://radio.example/live",
    "application/ogg",
    1,
    "application/ogg",
  ],
  [
    "a station that refuses the page",
    "https://strict.example/live",
    "audio/aac",
    2,
    "audio/aac",
  ],
  [
    "a station that names no sound",
    "https://radio.example/live",
    "application/octet-stream",
    1,
    undefined,
  ],
  ["a song", "https://radio.example/song.ogg", "audio/ogg", 1, undefined],
])(
  "the page is told the format of %s",
  async (name, source, type, asked, told) => {
    fetch.mockImplementation((_url: unknown, init?: RequestInit) =>
      Promise.try(() =>
        source.includes("strict") && new Headers(init?.headers).has("origin")
          ? answer("text/html", 403)
          : answer(type)
      )
    );
    const item = await played(source, name === "a song" ? undefined : "radio");
    expect(item.formats).toEqual([told]);
    expect(fetch).toHaveBeenCalledTimes(asked);
    await item.close();
  }
);

test("a station loaded again forgets the format its server no longer names", async () => {
  fetch.mockImplementation(() => Promise.try(() => answer("audio/aacp")));
  const station = await played("https://radio.example/live", "radio");
  fetch.mockImplementation(() =>
    Promise.try(() => answer("application/octet-stream"))
  );
  await station.reload();
  expect(station.formats).toEqual(["audio/aacp", undefined]);
  await station.close();
});
