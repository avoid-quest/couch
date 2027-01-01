import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
  createPreviewImages,
  playbackPreviewResponse,
  previewImageLimit,
  type PreviewSource,
} from "../src/server/playback-preview";
import { statusOf } from "./values.fixture";

const source = (): PreviewSource => ({
  metadata: {
    kind: "grid",
    width: 160,
    height: 90,
    columns: 5,
    rows: 5,
    intervalSec: 4.95,
    count: 140,
    url: "0",
  },
  images: [0, 1, 2, 3, 4, 5].map(
    (sheet) =>
      `https://i.ytimg.com/sb/vWLJeqLPfSU/storyboard3_L2/M${sheet}.jpg?sigh=fixture`
  ),
});
const request = (image?: string) =>
  new Request(
    `https://couch.test/api/playback-preview?playbackId=one${image === undefined ? "" : `&image=${image}`}`
  );
const paired = () => {};
const sheet = readFileSync(
  new URL("./fixtures/preview-sheet.png", import.meta.url)
);
const picture = () =>
  new Response(sheet, { headers: { "content-type": "image/png" } });

test("metadata hides private descriptors; absent or unauthorized sources do no image work", async () => {
  const response = await playbackPreviewResponse(
    request(),
    () => Promise.try(() => source()),
    paired
  );
  expect(await response.json()).toEqual(source().metadata);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(
    await statusOf(
      playbackPreviewResponse(
        request(),
        () => Promise.resolve(undefined),
        paired
      )
    )
  ).toBe(204);
  let read = false;
  const denied = () => {
    throw new Error("No permission");
  };
  expect(
    await statusOf(
      playbackPreviewResponse(
        request("0"),
        () =>
          Promise.try(() => {
            read = true;
            return source();
          }),
        denied
      )
    )
  ).toBe(404);
  expect(read).toBe(false);
  expect(
    await statusOf(
      playbackPreviewResponse(
        request("99"),
        () => Promise.try(() => source()),
        paired
      )
    )
  ).toBe(404);
});

test("image reads deduplicate and enforce byte, raster dimension and signature limits", async () => {
  let calls = 0;
  const read = createPreviewImages((() =>
    Promise.try(() => {
      calls++;
      return picture();
    })) as typeof fetch);
  const a = await playbackPreviewResponse(
    request("0"),
    () => Promise.try(() => source()),
    paired,
    read
  );
  expect(a.status).toBe(200);
  expect(a.headers.get("content-type")).toBe("image/png");
  await playbackPreviewResponse(
    request("0"),
    () => Promise.try(() => source()),
    paired,
    read
  );
  expect(calls).toBe(1);
  const large = Buffer.from(sheet);
  large.writeUInt32BE(8192, 16);
  large.writeUInt32BE(8192, 20);
  for (const [type, bytes] of [
    ["image/svg+xml", new TextEncoder().encode("<svg></svg>")],
    ["image/jpeg", new Uint8Array(previewImageLimit + 1)],
    ["image/png", large],
    ["image/jpeg", new TextEncoder().encode("NOT AN IMAGE")],
  ] as const) {
    const read = createPreviewImages((() =>
      Promise.resolve(
        new Response(bytes, {
          headers: { "content-type": type },
        })
      )) as typeof fetch);
    expect(
      await statusOf(
        playbackPreviewResponse(
          request("0"),
          () => Promise.try(() => source()),
          paired,
          read
        )
      )
    ).not.toBe(200);
  }
});
