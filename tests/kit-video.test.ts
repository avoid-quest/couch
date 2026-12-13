import { describe, expect, test } from "bun:test";
import { inspectKitVideo, resolveKitVideo } from "../src/server/kit-video";
import { ExtractionError } from "../src/server/media-errors";

const neverFetch = (() => {
  throw new Error("Unexpected network request");
}) as unknown as typeof fetch;

describe("routing and input validation", () => {
  test("returns undefined for non-Kit-video URLs without fetching", async () => {
    for (const url of [
      "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
      "https://artist.bandcamp.com/track/song",
      "https://soundcloud.com/artist/track",
      "https://vimeo.com/123456789",
      "https://media.example/video.mp4",
    ]) {
      expect(await resolveKitVideo(url, { fetch: neverFetch })).toBeUndefined();
      expect(await inspectKitVideo(url, { fetch: neverFetch })).toBeUndefined();
    }
  });

  test("rejects non-HTTP(S) URLs, embedded credentials and unsupported quality before fetching", async () => {
    await expect(resolveKitVideo("file:///etc/passwd", { fetch: neverFetch })).rejects.toThrow(
      /HTTP or HTTPS/,
    );
    await expect(
      resolveKitVideo("https://user:pass@www.twitch.tv/pgl", { fetch: neverFetch }),
    ).rejects.toThrow(/embedded credentials/);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        quality: "2160p" as never,
        fetch: neverFetch,
      }),
    ).rejects.toThrow(/available video quality/);
  });

  test("preserves caller aborts without misclassifying them as extraction failures", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("Canceled", "AbortError"));
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        signal: controller.signal,
        fetch: neverFetch,
      }),
    ).rejects.toThrow(/Canceled/);
  });
});

test("uses the AnimeSaturn HLS master for picture quality and previews", async () => {
  const page = "https://animesaturn.ro/one-piece-sub-ita-episode-1180/";
  const collection = "https://animesaturn.ro/anime/one-piece/";
  const live =
    "https://animesaturn.ro/wp-content/themes/animestream-child/player/?source=animesaturn_live&url=%2Fepisode%2Fone-piece-PmTvj%2Fep-1180";
  const liveStream =
    "https://srv30.sake.streampeaker.org/_t/1792273767/token/DDL/ANIME/OnePiece/1180/playlist.m3u8";
  const html = `<article itemtype="http://schema.org/Episode"><a href="${collection}"><span itemprop="name">One Piece Sub ITA</span></a><h1 class="entry-title">One Piece Episode 1180</h1><iframe src="${live.replaceAll("&", "&amp;")}"></iframe></article>`;
  const hls = [
    "#EXTM3U",
    '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"',
    "./720p/playlist.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480,CODECS="avc1.64001f,mp4a.40.2"',
    "./480p/playlist.m3u8",
    '#EXT-X-IMAGE-STREAM-INF:BANDWIDTH=12000,RESOLUTION=160x90,CODECS="jpeg",URI="./images.m3u8"',
  ].join("\n");
  const media = await resolveKitVideo(page, {
    quality: "480p",
    output: { picture: true, sound: false },
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === page) return new Response(html);
      if (url === live)
        return new Response(`<script>var src = ${JSON.stringify(liveStream)};</script>`);
      if (url === liveStream) return new Response(hls);
      throw new Error(`Unexpected AnimeSaturn fetch: ${url}`);
    }) as typeof fetch,
  });
  expect(media!.source).toBe(liveStream);
  expect(media!.hls).toBe(true);
  expect(media!.hlsMaxHeight).toBe(480);
  expect(media!.audioSource).toBeUndefined();
  expect(media!.videoQualities).toEqual({
    best: "Up to 720p",
    "1080p": "Up to 720p",
    "720p": "Up to 720p",
    "480p": "Up to 480p",
  });
  // Reuses the captured HLS master bytes for HLS image-track preview discovery.
  expect(media!.preview).toEqual({ kind: "hls", url: liveStream, text: hls });
});

test("video-delivery stops reading a chunked oversized HLS playlist early", async () => {
  const page = "https://animesaturn.ro/one-piece-sub-ita-episode-1180/";
  const collection = "https://animesaturn.ro/anime/one-piece/";
  const live =
    "https://animesaturn.ro/wp-content/themes/animestream-child/player/?source=animesaturn_live&url=%2Fepisode%2Fone-piece-PmTvj%2Fep-1180";
  const liveStream =
    "https://srv30.sake.streampeaker.org/_t/1792273767/token/DDL/ANIME/OnePiece/1180/playlist.m3u8";
  const html = `<article itemtype="http://schema.org/Episode"><a href="${collection}"><span itemprop="name">One Piece Sub ITA</span></a><h1 class="entry-title">One Piece Episode 1180</h1><iframe src="${live.replaceAll("&", "&amp;")}"></iframe></article>`;
  let cancelled = false;
  let sent = 0;
  await expect(
    resolveKitVideo(page, {
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === page) return new Response(html);
        if (url === live)
          return new Response(`<script>var src = ${JSON.stringify(liveStream)};</script>`);
        if (url !== liveStream) throw new Error(`Unexpected AnimeSaturn fetch: ${url}`);
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (++sent > 12) controller.close();
              else controller.enqueue(new Uint8Array(64 * 1024));
            },
            cancel() {
              cancelled = true;
            },
          }),
        );
      }) as typeof fetch,
    }),
  ).rejects.toBeInstanceOf(ExtractionError);
  expect(cancelled).toBe(true);
  expect(sent).toBeLessThan(12);
});
