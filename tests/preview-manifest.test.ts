import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { previewAt } from "@avoid.quest/sources";

import {
  playbackPreviewResponse,
  createPreviewImages,
} from "../src/server/playback-preview";
import {
  createPreviewResolver,
  parsePreviewVtt,
  previewManifestLimit,
  vttPreview,
} from "../src/server/preview-manifest";
import { present } from "./values.fixture";

const base = "https://images.example/track/previews.vtt";
const signal = () => new AbortController().signal;
const sample =
  "WEBVTT\n\nfirst\n00:00.000 --> 00:00.995\nfirst.png\n\n00:02.000 --> 00:05.000\n../sheet.jpg#xywh=160,90,160,90\n";
const response = (body = sample) =>
  new Response(body, {
    headers: { "Content-Type": "application/octet-stream" },
  });
const request = () =>
  new Request("https://couch.test/api/playback-preview?playbackId=one");

test("real 200-cell Twitch geometry survives binary-MIME JPEG responses", async () => {
  const source = {
    metadata: {
      kind: "grid" as const,
      width: 160,
      height: 90,
      columns: 5,
      rows: 40,
      intervalSec: 128,
      count: 200,
      url: "0",
    },
    images: ["https://images.example/2911384262-low-0.jpg"],
  };
  expect(previewAt(source.metadata, 25593)).toMatchObject({ x: 640, y: 3510 });
  const read = createPreviewImages((() =>
    Promise.try(
      () =>
        new Response(
          readFileSync(
            new URL("./fixtures/twitch-preview.jpg", import.meta.url)
          ),
          {
            headers: { "content-type": "binary/octet-stream" },
          }
        )
    )) as typeof fetch);
  const result = await playbackPreviewResponse(
    new Request(`${request().url}&image=0`),
    () => Promise.resolve(source),
    () => {},
    read
  );
  expect(result.status).toBe(200);
  expect(result.headers.get("content-type")).toBe("image/jpeg");
});

test("VTT preserves actual fractional ranges, relative URLs, full images, crops and gaps", () => {
  const source = present(parsePreviewVtt(sample, base));
  expect(source.images).toEqual([
    "https://images.example/track/first.png",
    "https://images.example/sheet.jpg",
  ]);
  expect(source.metadata).toEqual({
    kind: "cues",
    cues: [
      { url: "0", startSec: 0, endSec: 0.995 },
      {
        url: "1",
        startSec: 2,
        endSec: 5,
        width: 160,
        height: 90,
        x: 160,
        y: 90,
      },
    ],
  });
  expect(previewAt(source.metadata, 1.999)).toBeUndefined();
  expect(
    parsePreviewVtt(sample.replaceAll("\n", "\r\n"), base)?.metadata
  ).toEqual(source.metadata);
  expect(parsePreviewVtt(`﻿${sample}`, base)?.metadata).toEqual(source.metadata);
  for (const [name, cues, images, duration] of [
    ["streamingcommunity", 210, 4, 3360],
    ["animeunity", 80, 2, 1280],
    ["raiplay", 100, 4, 280],
  ] as const) {
    const source = present(
      parsePreviewVtt(
        readFileSync(
          new URL(`./fixtures/${name}-preview.vtt`, import.meta.url),
          "utf8"
        ),
        base
      )
    );
    expect(source.images).toHaveLength(images);
    if (source.metadata.kind !== "cues") throw new Error();
    expect(source.metadata.cues).toHaveLength(cues);
    expect(source.metadata.cues.at(-1)?.endSec).toBe(duration);
  }
});

test("invalid, overlapping, unbounded and non-image cue metadata fail locally", () => {
  for (const body of [
    "<html>Error</html>",
    sample.replace("00:02.000", "00:00.500"),
    sample.replace("00:05.000", "25:00:00.000"),
    sample.replace("160,90,160,90", "0,0,4000,4000"),
    sample.replace("first.png", "file:///etc/passwd"),
    sample.replace("first.png", "https://user:pass@images.example/p.png"),
    sample.replace("first.png", "Subtitle text"),
    `WEBVTT\n\n${"x".repeat(previewManifestLimit)}`,
  ])
    expect(parsePreviewVtt(body, base)).toBeUndefined();
});

test("lazy manifests deduplicate per source, use the final redirect base and never expose URLs", async () => {
  let calls = 0;
  const read = createPreviewResolver(((_url, options) =>
    Promise.try(() => {
      expect(options?.credentials).toBe("omit");
      calls++;
      const result = response();
      Object.defineProperty(result, "url", {
        value: "https://cdn.example/redirected/track.vtt",
      });
      return result;
    })) as typeof fetch);
  const source = present(vttPreview(base));
  const readImage = () => Promise.resolve(null);
  const results = await Promise.all(
    [1, 2, 3].map(() =>
      playbackPreviewResponse(
        request(),
        () => Promise.resolve(source),
        () => {},
        readImage,
        read
      )
    )
  );
  expect(results.map((result) => result.status)).toEqual([200, 200, 200]);
  expect(calls).toBe(1);
  expect(await present(results[0]).text()).not.toContain("example");
  const preview = await read(source, signal());
  expect(preview?.images[0]).toBe("https://cdn.example/redirected/first.png");
  const denied = await playbackPreviewResponse(
    request(),
    () => Promise.resolve(source),
    () => {
      throw new Error("Revoked");
    },
    readImage,
    read
  );
  expect(denied.status).toBe(404);
  expect(calls).toBe(1);
});

test("oversized manifest bodies cancel before retaining them", async () => {
  for (const declared of [true, false]) {
    let canceled = false;
    const read = createPreviewResolver((() =>
      Promise.try(
        () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(previewManifestLimit + 1));
              },
              cancel() {
                canceled = true;
              },
            }),
            {
              headers: declared
                ? { "content-length": String(previewManifestLimit + 1) }
                : {},
            }
          )
      )) as typeof fetch);
    await expect(read(vttPreview(base), signal())).rejects.toThrow("too big");
    expect(canceled).toBe(true);
  }
});
