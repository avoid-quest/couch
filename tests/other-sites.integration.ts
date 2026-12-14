// Run with Node (Bun bundles the TS):
// bun build tests/other-sites.integration.ts --target=node --outfile=build/other-sites.integration.mjs
// COUCH_TEST_YT_DLP=/absolute/path/to/yt-dlp node --test build/other-sites.integration.mjs
// Use the executable from yt-dlp's platform zip, as Couch's helper manager does.
// The real format-selection cases explicitly skip without that optional executable.
// Helper discovery is stubbed; selection uses real yt-dlp --load-info-json, with no website requests.
import assert from "node:assert/strict";
import { test } from "node:test";
import cp from "node:child_process";
import dns from "node:dns";
import { isIP } from "node:net";
import { syncBuiltinESMExports } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { VideoQuality } from "../src/shared/protocol";

type Format = Record<string, unknown>;
const video = (
  id: string,
  width?: number,
  height?: number,
  vcodec = "avc1.640028",
  extra: Format = {},
): Format => ({
  format_id: id,
  url: `https://media.example/${id}.mp4`,
  ext: "mp4",
  protocol: "https",
  vcodec,
  acodec: "none",
  width,
  height,
  fps: 30,
  ...extra,
});
const aac: Format = {
  format_id: "aac",
  url: "https://media.example/aac.m4a",
  ext: "m4a",
  protocol: "https",
  vcodec: "none",
  acodec: "mp4a.40.2",
  abr: 128,
};
const opus: Format = {
  ...aac,
  format_id: "opus",
  url: "https://media.example/opus.webm",
  ext: "webm",
  acodec: "opus",
  abr: 160,
};

test("Web playback selection and safe extraction errors", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "couch-other-sites-"));
  const root = join(directory, "helpers"),
    fixture = join(directory, "info.json");
  const originalEnv = {
    PATH: process.env.PATH,
    COUCH_DATA_DIR: process.env.COUCH_DATA_DIR,
    SSL_CERT_FILE: process.env.SSL_CERT_FILE,
  };
  const executable = process.env.COUCH_TEST_YT_DLP;
  const spawn = cp.spawn,
    execFile = cp.execFile,
    lookup = dns.lookup;
  let stderr: string | undefined;
  let extractions = 0,
    lookups = 0;

  const children: ReturnType<typeof cp.spawn>[] = [];
  const probes = new Map<string, string>();
  for (const [name, version] of [
    ["yt-dlp", "2026.10.21"],
    ["ffmpeg", "ffmpeg version 9.0.2"],
  ]) {
    const dir = join(root, name!, "fixture");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "helper");
    writeFileSync(path, "Fixture helper; execution is intercepted by the test.\n", { mode: 0o755 });
    probes.set(path, version!);
  }
  process.env.PATH = "";
  process.env.COUCH_DATA_DIR = directory;
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Offline test");
  });
  t.mock.method(dns, "lookup", (...args: Parameters<typeof dns.lookup>) => {
    if (isIP(args[0])) return lookup(...args);
    lookups++;
    throw new Error("Offline test forbids DNS");
  });
  t.mock.method(dns.promises, "lookup", async (host: string) => {
    if (isIP(host)) return [{ address: host, family: isIP(host) }];
    lookups++;
    throw new Error("Offline test forbids DNS");
  });
  t.mock.method(
    cp,
    "execFile",
    (file: string, args: string[], options: object, callback: (...args: unknown[]) => void) => {
      const version = probes.get(file);
      return version
        ? execFile(
            process.execPath,
            ["-e", `console.log(${JSON.stringify(version)})`],
            options,
            callback,
          )
        : execFile(file, args, options, callback);
    },
  );
  t.mock.method(cp, "spawn", (file: string, args: string[], options: cp.SpawnOptions) => {
    if (!probes.has(file)) return spawn(file, args, options);
    assert.ok(args.includes("--proxy"), "real protected proxy remains configured");
    let child: ReturnType<typeof cp.spawn>;
    if (stderr !== undefined)
      child = spawn(
        process.execPath,
        ["-e", `process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = 1;`],
        options,
      );
    else {
      assert.ok(executable, "COUCH_TEST_YT_DLP is required for real selection");
      extractions++;
      const selection = args.slice(0, args.indexOf("--"));
      child = spawn(executable, [...selection, "--load-info-json", fixture], options);
    }
    children.push(child);
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    for (const child of children)
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    t.mock.restoreAll();
    syncBuiltinESMExports();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  const { startHelpers, helper } = await import("../src/server/helpers");
  const { createWebMediaResolver } = await import("../src/server/web-media");
  const { ExtractionError } = await import("../src/server/media-errors");
  const { runYtDlp } = await import("../src/server/yt-dlp");
  startHelpers(root);
  await Promise.all([helper("yt-dlp"), helper("ffmpeg")]);
  const { catalogueTransport } = await import("../src/server/providers/http");
  catalogueTransport.fetch = Object.assign(async () => new Response(null, { status: 404 }), {
    preconnect: () => {},
  });
  const resolve = createWebMediaResolver();
  const select = (
    formats: Format[],
    quality: VideoQuality = "auto",
    vp9 = false,
    url = "https://media.example/watch?v=fixture",
  ) => {
    writeFileSync(
      fixture,
      JSON.stringify({
        id: "fixture",
        title: "Offline format selection",
        extractor: "generic",
        extractor_key: "Generic",
        webpage_url: url,
        formats,
        subtitles: {
          en: [{ url: "https://media.example/en.vtt", ext: "vtt" }],
          it: [{ url: "https://media.example/it.vtt", ext: "vtt" }],
        },
        automatic_captions: { de: [{ url: "https://media.example/automatic.vtt", ext: "vtt" }] },
      }),
    );
    return resolve(url, undefined, quality, undefined, vp9, "it");
  };
  const real = { skip: !executable && "Set COUCH_TEST_YT_DLP to run the real offline selector" };
  await t.test("other sites retain their height cap and codecs", real, async () => {
    const media = await select(
      [video("small", 240, 426, "vp9"), video("large", 480, 854, "vp9"), opus],
      "480p",
      false,
      "https://www.dailymotion.com/video/fixture",
    );
    assert.equal(new URL(media.source).pathname, "/small.mp4");
    const above = await select(
      [video("720", 1280, 720, "vp9"), video("1080", 1920, 1080, "vp9"), opus],
      "480p",
      false,
      "https://www.dailymotion.com/video/fixture",
    );
    assert.equal(new URL(above.source).pathname, "/720.mp4");
    // The closest size keeps yt-dlp's ranking at one size: HTTPS over a same-size FLV copy, and
    // a clip's landscape copy over its portrait one (quality -2). A websocket copy never plays.
    const flv = await select(
      [
        video("ws", 1280, 720, "h264", { protocol: "websocket_frag", quality: 2 }),
        video("flv", 1280, 720, "h264", { protocol: "f4m", ext: "flv" }),
        video("https", 1280, 720, "h264"),
        video("1080", 1920, 1080, "h264"),
        opus,
      ],
      "480p",
      false,
      "https://www.dailymotion.com/video/fixture",
    );
    assert.equal(new URL(flv.source).pathname, "/https.mp4");
    const clip = await select(
      [
        video("portrait-1080", undefined, 1080, "h264", { acodec: "aac", quality: -2 }),
        video("landscape-720", 1280, 720, "h264", { acodec: "aac" }),
        video("landscape-360", 640, 360, "h264", { acodec: "aac" }),
      ],
      "480p",
      false,
      "https://media.example/clip",
    );
    assert.equal(new URL(clip.source).pathname, "/landscape-360.mp4");
    assert.deepEqual(clip.videoQualities, {
      best: "720p",
      "1080p": "1080p",
      "720p": "720p",
      "480p": "360p",
    });
    const portrait = await select(
      [
        video("portrait-1080", undefined, 1080, "h264", { acodec: "aac", quality: -2 }),
        video("landscape-720", 1280, 720, "h264", { acodec: "aac" }),
      ],
      "480p",
      false,
      "https://media.example/clip",
    );
    assert.equal(new URL(portrait.source).pathname, "/landscape-720.mp4");
    // Some sites rank the Source rendition first (quality 10); every cap still plays the rung under it.
    const rung = (height: number, fps = 30, extra: Format = {}) =>
      video(`${height}p${fps}`, (height * 16) / 9, height, "avc1.64002a", {
        acodec: "mp4a.40.2",
        fps,
        ...extra,
      });
    const ranked = "https://media.example/videos/fixture";
    const ladder = [
      rung(1080, 60, { quality: 10 }),
      rung(720, 60),
      rung(480),
      rung(360),
      rung(160),
    ];
    for (const [quality, played] of [
      ["720p", "/720p60.mp4"],
      ["480p", "/480p30.mp4"],
    ] as const) {
      const media = await select(ladder, quality, false, ranked);
      assert.equal(new URL(media.source).pathname, played);
      assert.deepEqual(media.videoQualities, {
        best: "1080p60",
        "1080p": "1080p60",
        "720p": "720p60",
        "480p": "480p",
      });
    }
    // A Source above 1080p plays the 1080p transcode at the default cap.
    const source = await select(
      [rung(1440, 60, { quality: 10 }), rung(1080, 60), rung(720, 60)],
      "auto",
      false,
      ranked,
    );
    assert.equal(new URL(source.source).pathname, "/1080p60.mp4");
    // With nothing under the cap, the closest transcode plays before Source.
    for (const ladder of [
      [rung(1440, 60, { quality: 10 }), rung(1080, 60), rung(720, 60)],
      [rung(1080, 60, { quality: 10 }), rung(720, 60)],
    ]) {
      const above = await select(ladder, "480p", false, ranked);
      assert.equal(new URL(above.source).pathname, "/720p60.mp4");
      assert.equal(above.videoQualities?.["480p"], "720p60");
    }
    // A dub under the cap plays before the original language above it.
    const dub = await select(
      [rung(1080, 30, { language_preference: 10 }), rung(480)],
      "480p",
      false,
      "https://www.dailymotion.com/video/fixture",
    );
    assert.equal(new URL(dub.source).pathname, "/480p30.mp4");
    // Best keeps yt-dlp's own order, which ranks by the smaller side: landscape 1080p over portrait 720p.
    const mixed = await select(
      [
        video("portrait", 720, 1280, "h264", { acodec: "aac" }),
        video("landscape", 1920, 1080, "h264", { acodec: "aac" }),
      ],
      "best",
      false,
      "https://www.dailymotion.com/video/fixture",
    );
    assert.equal(new URL(mixed.source).pathname, "/landscape.mp4");
  });
  for (const [upstream, expected] of [
    ["Video unavailable", "This video is unavailable or was removed."],
    [
      "Sign in to confirm your age",
      "This website requires an account or browser session. Website sign-in is not supported yet.",
    ],
    ["unexpected extraction error", "Couldn't open this page. It may be unsupported."],
  ])
    await t.test(`fixed error: ${upstream}`, async () => {
      stderr = `ERROR: [youtube] fixture: ${upstream}\nhttps://media.example/stream?signature=PRIVATE`;
      await assert.rejects(
        runYtDlp(["--", "https://media.example/watch?v=fixture"]),
        (error) => error instanceof ExtractionError && error.message === expected,
      );
    });
  assert.equal(lookups, 0, "offline fixtures must make no outbound DNS requests");
  if (executable) assert.ok(extractions >= 5, "selection must run the actual executable");
  assert.ok(
    children.every((child) => child.exitCode !== null || child.signalCode !== null),
    "all owned helpers exited",
  );
});
