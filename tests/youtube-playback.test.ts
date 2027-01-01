import { expect, test } from "bun:test";

import type { MediaDelivery, StreamFormat } from "@avoid.quest/sources";

import { UnavailableError } from "../src/server/media-errors";
import { catalogueTransport } from "../src/server/providers/http";
import { createWebMediaResolver } from "../src/server/web-media";
import { selectYouTubeMedia as select } from "../src/server/youtube-playback";
import { urlOf } from "./values.fixture";

type Site = { fetch: typeof fetch };
const selectYouTubeMedia = (
  delivery: MediaDelivery,
  { fetch, ...options }: Parameters<typeof select>[1] & Site
) => {
  catalogueTransport.fetch = fetch;
  return select(delivery, options);
};

const url = "https://www.youtube.com/watch?v=abcdefghijk";
const picture = (
  width: number,
  height: number,
  codec = "vp9",
  fps = 30
): StreamFormat => ({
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
    {
      url: "https://www.youtube.com/captions?fmt=vtt",
      language: "en",
      mimeType: "text/vtt",
    },
  ],
};
const options = {
  signal: new AbortController().signal,
  vp9: true,
  fetch: Object.assign(
    () => Promise.resolve(new Response("x", { status: 206 })),
    {
      preconnect: () => {},
    }
  ),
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
    metadata: {
      kind: "cues",
      cues: [{ url: "0" }, { url: "1" }, { url: "2" }],
    },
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
    fetch: Object.assign(() => Promise.resolve(new Response(text)), {
      preconnect: () => {},
    }),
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
      { ...options, vp9: false }
    )
  ).rejects.toThrow("in a way Couch can play");
});

test("HLS comes before files, which YouTube sends hardly faster than they play, but not for sound alone", async () => {
  const text = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="low",NAME="Original",DEFAULT=YES,URI="low.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="Original",DEFAULT=YES,URI="original.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=80000,RESOLUTION=256x144,CODECS="vp09.00",AUDIO="low"
144.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,CODECS="vp09.00",AUDIO="sound"
2160.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="vp09.00",AUDIO="sound"
1080.m3u8`;
  const fetch = Object.assign(() => Promise.resolve(new Response(text)), {
    preconnect: () => {},
  });
  const both = await selectYouTubeMedia(delivery, { ...options, fetch });
  expect(both.source).toBe(master.url);
  expect(both.hlsSelection?.video).toBe(
    "https://manifest.googlevideo.com/1080.m3u8"
  );
  expect(both.videoQualities).toMatchObject({
    best: "2160p",
    "1080p": "1080p",
  });
  const output = { sound: true, picture: false };
  const sound = await selectYouTubeMedia(delivery, {
    ...options,
    fetch,
    output,
  });
  expect(sound.source).toBe(audio.url);

  const refusing = Object.assign(
    (address: RequestInfo | URL, init?: RequestInit) =>
      Promise.try(() =>
        urlOf(address) === master.url
          ? new Response(text)
          : new Headers(init?.headers).get("range") === "bytes=0-0"
            ? new Response("x", { status: 206 })
            : new Response(null, { status: 403 })
      ),
    { preconnect: () => {} }
  );
  const refused = await selectYouTubeMedia(delivery, {
    ...options,
    fetch: refusing,
    output,
  });
  expect(refused.source).toBe("https://manifest.googlevideo.com/original.m3u8");
  expect(refused.hls).toBe(true);
  const renewed = await selectYouTubeMedia(delivery, {
    ...options,
    fetch,
    output,
    playlist: true,
  });
  expect(renewed.source).toBe(refused.source);
});

test("HLS gives a device with VP9 that picture, though H.264 of its size has more bits, and others H.264", async () => {
  const text = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="Default",DEFAULT=YES,URI="sound.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=7200000,RESOLUTION=1920x1080,FRAME-RATE=60,CODECS="avc1.64002A,mp4a.40.2",AUDIO="sound"
avc.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080,FRAME-RATE=60,CODECS="vp09.00.41.08,mp4a.40.2",AUDIO="sound"
vp9.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480,FRAME-RATE=30,CODECS="avc1.4D401F,mp4a.40.2",AUDIO="sound"
small.m3u8`;
  const fetch = Object.assign(() => Promise.resolve(new Response(text)), {
    preconnect: () => {},
  });
  const shownPicture = async (more: object) => {
    const { hlsSelection } = await selectYouTubeMedia(delivery, {
      ...options,
      fetch,
      ...more,
    });
    return hlsSelection?.video;
  };
  expect(await shownPicture({})).toEndWith("/vp9.m3u8");
  expect(await shownPicture({ quality: "480p" })).toEndWith("/small.m3u8");
  expect(await shownPicture({ vp9: false })).toEndWith("/avc.m3u8");
});

test("without VP9 and without HLS, an H.264 picture plays with its AAC sound beside it", async () => {
  const aac: StreamFormat = {
    ...audio,
    url: `${audio.url}-aac`,
    codec: "mp4a.40.2",
  };
  const video = [
    picture(3840, 2160),
    picture(1920, 1080, "avc1"),
    picture(640, 360, "avc1"),
  ];
  const selected = await selectYouTubeMedia(
    { ...delivery, video, audio: [audio, aac] },
    { ...options, vp9: false }
  );
  expect(selected.source).toEndWith("/avc1-1920x1080-30");
  expect(selected.audioSource).toBe(aac.url);
  expect(selected.videoQualities).toMatchObject({
    best: "1080p",
    "480p": "360p",
  });
});

test("a refused picture falls back once and reuses the successful audio probe", async () => {
  const calls: string[] = [];
  const selected = await selectYouTubeMedia(
    { ...delivery, video: [picture(1920, 1080), picture(1280, 720)] },
    {
      ...options,
      fetch: Object.assign(
        (input: RequestInfo | URL) =>
          Promise.try(() => {
            calls.push(urlOf(input));
            return new Response(null, {
              status: urlOf(input).includes("1080") ? 403 : 206,
            });
          }),
        { preconnect: () => {} }
      ),
    }
  );
  expect(selected.source).toEndWith("/vp9-1280x720-30");
  expect(selected.audioSource).toBe(audio.url);
  expect(calls).toHaveLength(3);
  expect(selected.videoQualities?.["1080p"]).toBe("720p");
});

test("a login requirement is reported without invoking an extractor or sending a media request", async () => {
  const seenUrls: string[] = [];
  catalogueTransport.fetch = Object.assign(
    (input: RequestInfo | URL) =>
      Promise.try(() => {
        const target = urlOf(input);
        if (target === "https://news.example/article")
          return new Response(
            '<!-- <video src="/promo.mp4"> --><iframe src="//www.youtube-nocookie.com/embed/abcdefghijk"></iframe>',
            { headers: { "content-type": "text/html" } }
          );
        seenUrls.push(target);
        return Response.json({
          playabilityStatus: { status: "LOGIN_REQUIRED" },
          videoDetails: { videoId: "abcdefghijk", title: "A recording" },
        });
      }),
    { preconnect: () => {} }
  );
  const resolve = createWebMediaResolver();
  await expect(resolve(url)).rejects.toBeInstanceOf(UnavailableError);
  await expect(resolve("https://news.example/article")).rejects.toBeInstanceOf(
    UnavailableError
  );
  expect(
    seenUrls.filter((target) => target.includes("youtubei/v1/player"))
  ).toHaveLength(2);
  expect(seenUrls.some((target) => target.includes("googlevideo.com"))).toBe(
    false
  );
});

test("where HLS fails, a refused audio stream tries a second compatible audio, and muxed when all audio fails", async () => {
  const aac: StreamFormat = {
    url: "https://cdn.googlevideo.com/audio-aac",
    codec: "mp4a.40.2",
    protocol: "progressive",
  };
  const muxed: StreamFormat = {
    url: "https://cdn.googlevideo.com/muxed-360",
    codec: "avc1.42001E",
    protocol: "progressive",
    width: 640,
    height: 360,
    fps: 30,
    videoOnly: false,
  };

  const calls1: string[] = [];
  const recovered = await selectYouTubeMedia(
    {
      ...delivery,
      video: [picture(1920, 1080), master],
      audio: [audio, aac],
    },
    {
      ...options,
      fetch: Object.assign(
        (input: RequestInfo | URL) =>
          Promise.try(() => {
            const target = urlOf(input);
            calls1.push(target);
            if (target === audio.url)
              return new Response(null, { status: 403 });
            return new Response("x", { status: 206 });
          }),
        { preconnect: () => {} }
      ),
    }
  );
  expect(recovered.source).toEndWith("/vp9-1920x1080-30");
  expect(recovered.audioSource).toBe(aac.url);
  expect(calls1).toEqual([
    master.url,
    "https://cdn.googlevideo.com/vp9-1920x1080-30",
    audio.url,
    aac.url,
  ]);

  const calls2: string[] = [];
  const muxedFallback = await selectYouTubeMedia(
    {
      ...delivery,
      video: [picture(1920, 1080), muxed],
      audio: [audio, aac],
    },
    {
      ...options,
      fetch: Object.assign(
        (input: RequestInfo | URL) =>
          Promise.try(() => {
            const target = urlOf(input);
            calls2.push(target);
            if (target === audio.url || target === aac.url)
              return new Response(null, { status: 403 });
            return new Response("x", { status: 206 });
          }),
        { preconnect: () => {} }
      ),
    }
  );
  expect(muxedFallback.source).toBe(muxed.url);
  expect(muxedFallback.audioSource).toBeUndefined();
  expect(calls2).toEqual([
    "https://cdn.googlevideo.com/vp9-1920x1080-30",
    audio.url,
    aac.url,
    muxed.url,
  ]);

  const calls3: string[] = [];
  const afterRefusedHls = await selectYouTubeMedia(
    {
      ...delivery,
      video: [picture(1920, 1080), picture(1280, 720), master],
      audio: [audio],
    },
    {
      ...options,
      fetch: Object.assign(
        (input: RequestInfo | URL) =>
          Promise.try(() => {
            const target = urlOf(input);
            calls3.push(target);
            if (target.includes("1080") || target === master.url)
              return new Response(null, { status: 403 });
            return new Response("x", { status: 206 });
          }),
        { preconnect: () => {} }
      ),
    }
  );
  expect(afterRefusedHls.source).toEndWith("/vp9-1280x720-30");
  expect(calls3).toContain(master.url);

  const webkitCalls: string[] = [];
  const webkitMuxed = await selectYouTubeMedia(
    {
      ...delivery,
      video: [muxed, master],
      audio: [aac],
    },
    {
      ...options,
      vp9: false,
      fetch: Object.assign(
        (input: RequestInfo | URL) =>
          Promise.try(() => {
            const target = urlOf(input);
            webkitCalls.push(target);
            if (target === master.url)
              return new Response(null, { status: 403 });
            return new Response("x", { status: 206 });
          }),
        { preconnect: () => {} }
      ),
    }
  );
  expect(webkitMuxed.source).toBe(muxed.url);
  expect(webkitCalls).toEqual([master.url, muxed.url]);
});
