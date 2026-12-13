import { expect, test } from "bun:test";
import type { MediaDelivery, StreamFormat } from "@avoid.quest/sources";
import { selectYouTubeMedia } from "../src/server/youtube-playback";
import { createWebMediaResolver } from "../src/server/web-media";
import { inspectOtherSite } from "../src/server/other-sites";
import { UnavailableError } from "../src/server/media-errors";

const url = "https://www.youtube.com/watch?v=abcdefghijk";
const picture = (width: number, height: number, codec = "vp9", fps = 30): StreamFormat => ({
  url: `https://cdn.googlevideo.com/${codec}-${width}x${height}-${fps}`,
  protocol: "progressive",
  codec,
  width,
  height,
  fps,
  videoOnly: true,
});
const audio: StreamFormat = {
  url: "https://cdn.googlevideo.com/audio",
  codec: "opus",
  protocol: "progressive",
};
const master: StreamFormat = {
  url: "https://manifest.googlevideo.com/master.m3u8",
  protocol: "hls",
};
const delivery: MediaDelivery = {
  source: "youtube",
  url,
  video: [
    picture(3840, 2160),
    picture(1080, 1920, "avc1"),
    picture(1080, 1920, "vp9", 60),
    picture(720, 1280),
    master,
  ],
  audio: [audio],
  previews: {
    kind: "cues",
    cues: [0, 1, 2].map((n) => ({
      url: `https://i.ytimg.com/sheet-${n}.jpg`,
      startSec: n * 75,
      endSec: (n + 1) * 75,
      width: 160,
      height: 90,
      x: 0,
      y: 0,
    })),
  },
  subtitles: [
    { url: "https://www.youtube.com/captions?fmt=vtt", language: "en", mimeType: "text/vtt" },
  ],
};
const options = {
  signal: new AbortController().signal,
  vp9: true,
  fetch: Object.assign(async () => new Response("x", { status: 206 }), { preconnect: () => {} }),
};

test("YouTube caps Shorts by width, prefers VP9 at 60 fps, and keeps separate sound, captions and all preview sheets", async () => {
  const selected = await selectYouTubeMedia(delivery, options);
  expect(selected.source).toEndWith("/vp9-1080x1920-60");
  expect(selected.audioSource).toBe(audio.url);
  expect(selected.videoQualities).toEqual({
    best: "2160p",
    "1080p": "1080p60",
    "720p": "720p",
    "480p": "720p",
  });
  expect(selected.preview).toMatchObject({
    images: [0, 1, 2].map((n) => `https://i.ytimg.com/sheet-${n}.jpg`),
    metadata: { kind: "cues", images: 3 },
  });
  expect(selected.subtitles?.[0]?.language).toBe("en");
  const sound = await selectYouTubeMedia(delivery, {
    ...options,
    output: { sound: true, picture: false },
  });
  expect(sound.source).toBe(audio.url);
  expect(sound.audioOnly).toBeUndefined();
  const video = await selectYouTubeMedia(delivery, {
    ...options,
    output: { sound: false, picture: true },
    quality: "best",
  });
  expect(video.source).toEndWith("/vp9-3840x2160-30");
  expect(video.audioSource).toBeUndefined();
});

test("WebKit uses the compatible HLS picture and original soundtrack, excluding dubs and DASH video", async () => {
  const text = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="Dub",DEFAULT=YES,URI="dub.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="English original",DEFAULT=NO,URI="original.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="vp09.00",AUDIO="sound"
incompatible.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.123",AUDIO="sound"
picture.m3u8`;
  const selected = await selectYouTubeMedia(delivery, {
    ...options,
    vp9: false,
    fetch: Object.assign(async () => new Response(text), { preconnect: () => {} }),
  });
  expect(selected.source).toBe(master.url);
  expect(selected.hlsSelection).toEqual({
    video: "https://manifest.googlevideo.com/picture.m3u8",
    audio: "https://manifest.googlevideo.com/original.m3u8",
    bandwidth: 3000000,
  });
  expect(selected.videoQualities?.best).toBe("720p");
  await expect(
    selectYouTubeMedia(
      { ...delivery, video: [picture(1280, 720, "avc1")] },
      { ...options, vp9: false },
    ),
  ).rejects.toThrow("no compatible");
});

test("a refused picture falls back once and reuses the successful audio probe", async () => {
  const calls: string[] = [];
  const selected = await selectYouTubeMedia(
    { ...delivery, video: [picture(1920, 1080), picture(1280, 720)] },
    {
      ...options,
      fetch: Object.assign(
        async (input: RequestInfo | URL) => {
          calls.push(String(input));
          return new Response(null, { status: String(input).includes("1080") ? 403 : 206 });
        },
        { preconnect: () => {} },
      ),
    },
  );
  expect(selected.source).toEndWith("/vp9-1280x720-30");
  expect(selected.audioSource).toBe(audio.url);
  expect(calls).toHaveLength(3);
  expect(selected.videoQualities?.["1080p"]).toBe("720p");
});

test("a login requirement is reported without invoking an extractor or sending a media request", async () => {
  let requests = 0;
  const resolve = createWebMediaResolver({
    fetch: Object.assign(
      async (input: RequestInfo | URL) => {
        if (String(input) === "https://news.example/article")
          return new Response(
            '<!-- <video src="/promo.mp4"> --><iframe src="//www.youtube-nocookie.com/embed/abcdefghijk"></iframe>',
            { headers: { "content-type": "text/html" } },
          );
        requests++;
        return Response.json({
          playabilityStatus: { status: "LOGIN_REQUIRED" },
          videoDetails: { videoId: "abcdefghijk", title: "A recording" },
        });
      },
      { preconnect: () => {} },
    ),
  });
  await expect(resolve(url)).rejects.toBeInstanceOf(UnavailableError);
  await expect(resolve("https://news.example/article")).rejects.toBeInstanceOf(UnavailableError);
  expect(requests).toBe(2);
});

test("plain audio pages use the Kit stream scanner without a helper", async () => {
  const fetch = Object.assign(
    async () =>
      new Response(
        '<title>Concert &amp; Interview</title><meta property="og:video" content="https://media.example/promo.mp4"><audio src="/shows/file.mp3?edition=2"></audio>',
        { headers: { "Content-Type": "text/html" } },
      ),
    { preconnect: () => {} },
  );
  const url = "https://media.example/episode";
  const media = await createWebMediaResolver({ fetch })(url);
  expect(await inspectOtherSite(url, undefined, fetch)).toEqual({ title: "Concert & Interview" });
  expect(media).toMatchObject({
    source: "https://media.example/shows/file.mp3?edition=2",
    audioOnly: true,
    publicNetwork: true,
  });
});
