import { expect, test } from "bun:test";

import { previewAt } from "@avoid.quest/sources";

import {
  hlsImageTrack,
  hlsPreview,
  hlsPreviewVod,
  parseHlsImages,
} from "../src/server/hls-preview";
import { createPreviewResolver } from "../src/server/preview-manifest";
import { urlOf, present } from "./values.fixture";

const base = "https://media.example/path/master.m3u8";
const declaration =
  '#EXT-X-IMAGE-STREAM-INF:BANDWIDTH=16460,RESOLUTION=320x180,CODECS="jpeg",URI="images/index.m3u8"';
const master = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvideo.m3u8\n${declaration}\n`;
const track = present(hlsImageTrack(master, base)).image;
const playlist = (body: string, images = true) =>
  `#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n${images ? "#EXT-X-IMAGES-ONLY\n" : ""}${body}#EXT-X-ENDLIST\n`;
const video = playlist("#EXTINF:30.030,\nvideo.ts\n", false);
const images = playlist(
  "#EXTINF:6.006,\none.jpg\n#EXTINF:9.009,\n#EXT-X-TILES:RESOLUTION=160x90,LAYOUT=2x2,DURATION=2.002\ntwo.jpg\n#EXT-X-GAP\n#EXTINF:3.003,\nmissing.jpg\n#EXTINF:3.003,\n#EXT-X-TILES:RESOLUTION=160x90,LAYOUT=2x2,DURATION=2.002\nthree.jpg\n"
);
const signal = () => new AbortController().signal;

test("declared JPEG tracks alone are eligible; quality selection and redirected bases are respected", () => {
  expect(track).toEqual({
    url: "https://media.example/path/images/index.m3u8",
    width: 320,
    height: 180,
  });
  expect(
    hlsImageTrack(
      master +
        declaration
          .replace("320x180", "160x90")
          .replace("images/index", "smaller"),
      base
    )?.image.width
  ).toBe(160);
  for (const body of [
    master.replace("IMAGE-STREAM", "I-FRAME-STREAM"),
    master.replace('CODECS="jpeg"', 'CODECS="jpeg,png"'),
    master.replace("jpeg", "avc1"),
    master.replace("images/index.m3u8", "file:///private"),
    master.replace(
      "images/index.m3u8",
      "https://user:password@media.example/private"
    ),
    master.replace("images/index.m3u8", "{$path}/index.m3u8"),
  ])
    expect(hlsImageTrack(body, base)).toBeUndefined();
});

test("single images and row-major tiles preserve fractions, clamp EXTINF, hold the last tile, and keep gaps", () => {
  const source = present(parseHlsImages(images, track));
  expect(source.images).toEqual(
    ["one.jpg", "two.jpg", "three.jpg"].map(
      (name) => `https://media.example/path/images/${name}`
    )
  );
  expect(source.metadata.kind).toBe("cues");
  if (source.metadata.kind !== "cues")
    throw new Error("The preview has no cues.");
  const cues = source.metadata.cues;
  expect(cues).toHaveLength(7);
  expect(cues[0]).toEqual({ url: "0", startSec: 0, endSec: 6.006 });
  expect(cues[3]).toMatchObject({ x: 0, y: 90 });
  expect(cues[4]?.endSec).toBe(6.006 + 9.009);
  expect(previewAt(source.metadata, 16)).toBeUndefined();
  expect(cues[6]?.endSec).toBe(6.006 + 9.009 + 3.003 + 3.003);
  expect(hlsPreviewVod(video)).toBe(true);
});

test("unmapped live, sliding, EVENT, discontinuities and unsupported image archive transports are absent", () => {
  for (const body of [
    images.replace("#EXT-X-ENDLIST", ""),
    images.replace("MEDIA-SEQUENCE:0", "MEDIA-SEQUENCE:1"),
    images.replace("TYPE:VOD", "TYPE:EVENT"),
    images.replace("#EXTINF:6.006,", "#EXT-X-DISCONTINUITY\n#EXTINF:6.006,"),
    images.replace("#EXT-X-IMAGES-ONLY\n", ""),
    images.replace("#EXTINF:6.006,", "#EXT-X-BYTERANGE:200@0\n#EXTINF:6.006,"),
    images.replace(
      "#EXTINF:6.006,",
      '#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:6.006,'
    ),
  ])
    expect(parseHlsImages(body, track)).toBeUndefined();
  for (const body of [
    video.replace("#EXT-X-ENDLIST", ""),
    video.replace("#EXTINF:", "#EXT-X-DISCONTINUITY\n#EXTINF:"),
    master,
  ])
    expect(hlsPreviewVod(body)).toBe(false);
});

test("malformed timings, geometry and URLs cannot produce cues", () => {
  for (const body of [
    images.replace("6.006", "-1"),
    images.replace("6.006", "NaN"),
    images.replace("DURATION=2.002", "DURATION=0"),
    images.replace("LAYOUT=2x2", "LAYOUT=100x100"),
    images.replace("one.jpg", "https://u:p@images.example/a.jpg"),
    images.replace("one.jpg", "file:///private"),
  ])
    expect(parseHlsImages(body, track)).toBeUndefined();
});

test("lazy chains use relative final redirect bases, one track, no credentials, and share completed metadata", async () => {
  const calls: string[] = [];
  const read = createPreviewResolver((input, init) =>
    Promise.try(() => {
      const url = urlOf(input);
      calls.push(url);
      expect(init?.credentials).toBe("omit");
      expect(init?.redirect).toBe("manual");
      expect([...new Headers(init?.headers).keys()].toSorted()).toEqual([
        "accept",
        "user-agent",
      ]);
      if (url === base)
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example/redirect/master.m3u8" },
        });
      if (url.endsWith("master.m3u8")) return new Response(master);
      if (url.endsWith("video.m3u8")) return new Response(video);
      if (url.endsWith("index.m3u8"))
        return new Response(null, {
          status: 307,
          headers: { location: "../final/images.m3u8" },
        });
      return new Response(images);
    })
  );
  const descriptor = present(hlsPreview(base));
  const [first, second] = await Promise.all([
    read(descriptor, signal()),
    read(descriptor, signal()),
  ]);
  expect(second).toBe(first);
  expect(calls).toHaveLength(5);
  expect(first?.images[0]).toBe("https://cdn.example/redirect/final/one.jpg");
  expect(JSON.stringify(first?.metadata)).not.toContain("https:");
});

test("all redirects share a three-hop bound", async () => {
  let calls = 0;
  const redirect = createPreviewResolver(() =>
    Promise.try(() => {
      calls++;
      return new Response(null, { status: 302, headers: { location: base } });
    })
  );
  await expect(redirect(hlsPreview(base), signal())).rejects.toThrow(
    "redirected"
  );
  expect(calls).toBe(4);
});
