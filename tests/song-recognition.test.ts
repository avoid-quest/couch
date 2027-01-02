import { expect, test } from "bun:test";

import {
  recognizeSong,
  SongRecognitionError,
} from "../src/server/song-recognition";
import { canIdentify } from "../src/shared/identified-song";
import type { QueueEntry } from "../src/shared/protocol";
import { jsonIn, sentIn } from "./values.fixture";

function audio(silence = false) {
  const pcm = Buffer.alloc(3 * 16000 * 2);
  if (!silence)
    for (let index = 0; index < pcm.length / 2; index++) {
      const t = index / 16000;
      pcm.writeInt16LE(
        Math.round(
          12000 * Math.sin(2 * Math.PI * (440 * t + 180 * t * t)) +
            5000 * Math.sin(2 * Math.PI * 1700 * t)
        ),
        index * 2
      );
    }
  return pcm;
}
const sample = audio();
const signal = () => new AbortController().signal;
const match = {
  matches: [{ id: "123" }],
  track: {
    title: " I Will Survive ",
    subtitle: "Gloria Gaynor",
    sections: [{ metadata: [{ title: "Album", text: "Love Tracks" }] }],
    url: "https://www.shazam.com/track/53982678/i-will-survive",
    images: { coverarthq: "javascript:alert(1)" },
  },
};

test("one request sends a fingerprint, duration and empty location, returning only supported song metadata", async () => {
  let calls = 0;
  const track = await recognizeSong(sample, signal(), (url, options) =>
    Promise.try(() => {
      calls++;
      expect(url).toStartWith(
        "https://amp.shazam.com/discovery/v5/en-US/US/iphone/-/tag/"
      );
      expect(options.redirect).toBe("manual");
      const sent = sentIn(options);
      const body = jsonIn<Record<string, unknown>>(sent);
      expect(Object.keys(body).toSorted()).toEqual([
        "context",
        "geolocation",
        "signature",
        "timestamp",
        "timezone",
      ]);
      expect(body.geolocation).toEqual({});
      expect(body.context).toEqual({});
      expect(sent).not.toContain(sample.toString("base64"));
      return Response.json({ ...match, privateProviderField: "discard this" });
    })
  );
  expect(calls).toBe(1);
  expect(track).toEqual({
    title: "I Will Survive",
    artist: "Gloria Gaynor",
    album: "Love Tracks",
    provider: "shazam",
    url: match.track.url,
  });
});

test("authorization is checked again after fingerprinting yields and before contacting the service", async () => {
  let allowed = true,
    calls = 0;
  const reason = new Error("Device removed during fingerprinting");
  const result = recognizeSong(
    sample,
    signal(),
    () =>
      Promise.try(() => {
        calls++;
        return Response.json(match);
      }),
    () => {
      if (!allowed) throw reason;
    }
  );
  allowed = false;
  await expect(result).rejects.toBe(reason);
  expect(calls).toBe(0);
});

test("provider bodies are bounded and private errors are kept out of responses", async () => {
  let canceled = false;
  await expect(
    recognizeSong(sample, signal(), () =>
      Promise.try(
        () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(64 * 1024));
              },
              cancel() {
                canceled = true;
              },
            })
          )
      )
    )
  ).rejects.toMatchObject({ status: 502 });
  expect(canceled).toBe(true);
  for (const request of [
    () => Promise.resolve(new Response("private provider response")),
    () => Promise.reject(new Error("private network address")),
    () => Promise.resolve(new Response("private", { status: 500 })),
    () => Promise.resolve(Response.json({ track: { title: ["private"] } })),
    () =>
      Promise.resolve(
        Response.json({ matches: [{ id: "1" }], track: { title: ["private"] } })
      ),
    () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start: (controller) => controller.error(new Error("private")),
          })
        )
      ),
  ]) {
    try {
      await recognizeSong(sample, signal(), request);
      throw new Error("Expected provider error");
    } catch (error) {
      expect(error).toBeInstanceOf(SongRecognitionError);
      expect(String(error)).not.toContain("private");
    }
  }
});

test("unsafe or unrelated service links are not exposed", async () => {
  for (const url of [
    "javascript:alert(1)",
    "https://shazam.com.attacker.invalid/song",
    "https://user:secret@www.shazam.com/track/1",
    "http://www.shazam.com/track/1",
  ]) {
    const track = await recognizeSong(sample, signal(), () =>
      Promise.resolve(
        Response.json({ ...match, track: { ...match.track, url } })
      )
    );
    expect(track?.url).toBeUndefined();
  }
});

const entry = (source: string, more: Partial<QueueEntry> = {}): QueueEntry => ({
  id: "1",
  title: "Title",
  source,
  ...more,
});
test("everything that plays can be identified, except a track that says which song it is", () => {
  for (const [known, playing] of [
    [
      true,
      entry("web:https://c418.bandcamp.com/track/sweden", { duration: 215 }),
    ],
    [
      true,
      entry("web:https://www.youtube.com/watch?v=sWcLccMuCA8", {
        duration: 294,
        creator: {
          title: "Aphex Twin - Topic",
          url: "https://www.youtube.com/channel/x",
        },
      }),
    ],
    [
      false,
      entry("web:https://soundcloud.com/a/a-long-mix", { duration: 6630 }),
    ],
    [
      false,
      entry("web:https://radioblackout.org/podcast/arsider-maranzato/", {
        duration: 600,
      }),
    ],
    [
      false,
      entry("radio:01234567-89ab-4cde-8fab-0123456789ab", { endless: true }),
    ],
    [false, entry("web:https://files.example/song.mp3", { duration: 200 })],
  ] as const)
    expect(canIdentify(playing), playing.source).toBe(!known);
});
