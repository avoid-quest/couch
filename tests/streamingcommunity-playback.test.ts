import { describe, expect, test } from "bun:test";

import { ExtractionError } from "../src/server/media-errors";
import { inspectKitVideo, resolveKitVideo } from "./kit-video.fixture";
import { urlOf, present } from "./values.fixture";

const SC_ORIGIN = "https://streamingcommunityz.place";
const VIX_TOKEN = "aff47512f4e237ec21d794b0d15b03c7";
const VIX_EXPIRES = "1797414595";
const VIX_EMBED = `https://vixcloud.cc/embed/803748?token=${VIX_TOKEN}&expires=${VIX_EXPIRES}&lang=it`;
const VIX_THUMB_VTT =
  "https://sc-u16-01.vix-content.net/hls/17/a/5f/thumbnails/thumbnails.vtt";
const VIX_MASTER = [
  "#EXTM3U",
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Italian",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="ita",URI="https://vixcloud.cc/playlist/803748?type=audio&rendition=ita&token=abc&expires=1797414595"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE="eng",URI="https://vixcloud.cc/playlist/803748?type=audio&rendition=eng&token=def&expires=1797414595"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="ita",URI="https://vixcloud.cc/playlist/803748?type=subtitle&rendition=ita&token=ghi&expires=1797414595"',
  '#EXT-X-STREAM-INF:BANDWIDTH=1800000,CODECS="avc1.64001f,mp4a.40.2",RESOLUTION=1280x720,AUDIO="audio",SUBTITLES="subs"',
  "https://vixcloud.cc/playlist/803748?type=video&rendition=720p",
  '#EXT-X-STREAM-INF:BANDWIDTH=1080000,CODECS="avc1.64001f,mp4a.40.2",RESOLUTION=854x480,AUDIO="audio",SUBTITLES="subs"',
  "https://vixcloud.cc/playlist/803748?type=video&rendition=480p",
].join("\n");

const inertiaHtml = (component: string, props: Record<string, unknown>) =>
  `<div id="app" data-page="${JSON.stringify({ component, props }).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></div>`;

describe("StreamingCommunity playback and inspect", () => {
  const watchPage = `${SC_ORIGIN}/it/watch/66767`;
  const iframePage = `${SC_ORIGIN}/it/iframe/66767`;
  const masterUrl = `https://vixcloud.cc/playlist/803748?token=${VIX_TOKEN}&expires=${VIX_EXPIRES}&h=1`;
  const watchHtml = inertiaHtml("Titles/Watch", {
    cdn_url: `https://cdn.${new URL(SC_ORIGIN).hostname}`,
    embedUrl: iframePage,
    title: {
      id: 66767,
      slug: "in-nome-di-altri",
      name: "In nome di altri",
      type: "movie",
      runtime: 95,
      images: [{ type: "poster", filename: "poster.jpg" }],
    },
  });
  const vixHtml = `<script>window.masterPlaylist = { params: { 'token': '${VIX_TOKEN}', 'expires': '${VIX_EXPIRES}' }, url: 'https://vixcloud.cc/playlist/803748' }; window.canPlayFHD = true; window.thumbnailsUrl = '${VIX_THUMB_VTT}';</script>`;

  test("resolves watch URL and strips cross-origin VTT Referer", async () => {
    const seen: string[] = [];
    const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) =>
      Promise.try(() => {
        const url = urlOf(input);
        seen.push(url);
        const referer = new Headers(init?.headers).get("referer");
        if (url === watchPage) return new Response(watchHtml);
        if (url === iframePage)
          return new Response(`<iframe src="${VIX_EMBED}"></iframe>`);
        if (url === VIX_EMBED) return new Response(vixHtml);
        if (url === masterUrl) return new Response(VIX_MASTER);
        if (url === VIX_THUMB_VTT) {
          expect(referer).toBeNull();
          return new Response(
            "WEBVTT\n\n00:00:00.000 --> 00:00:16.000\nsprite-01.webp#xywh=0,0,180,101\n"
          );
        }
        throw new Error(`Unexpected StreamingCommunity fetch: ${url}`);
      });

    const media = await resolveKitVideo(
      "https://streamingcommunityz.old/watch/66767",
      {
        streamingCommunityOrigin: SC_ORIGIN,
        quality: "480p",
        fetch: fetchImpl,
      }
    );
    expect(present(media).source).toBe(masterUrl);
    expect(seen.filter((url) => url === watchPage)).toHaveLength(1);
    expect(present(media).hls).toBe(true);
    expect(present(media).hlsMaxHeight).toBe(480);
    expect(present(media).videoQualities).toEqual({
      best: "Up to 720p",
      "1080p": "Up to 720p",
      "720p": "Up to 720p",
      "480p": "Up to 480p",
    });
    expect(present(media).subtitles).toBeUndefined();
    expect(present(media).preview?.metadata?.kind).toBe("cues");
    expect(present(media).headers?.referer).toBe(VIX_EMBED);
    expect(present(media).metadata).toEqual({
      title: "In nome di altri",
      thumbnail: `https://cdn.${new URL(SC_ORIGIN).hostname}/images/poster.jpg`,
      duration: 5700,
      endless: false,
    });
  });

  test("a chunked oversized playlist stops the read before the upstream finishes", async () => {
    let cancelled = false;
    const request = (input: RequestInfo | URL) =>
      Promise.try(() => {
        const url = urlOf(input);
        if (url === watchPage) return new Response(watchHtml);
        if (url === iframePage)
          return new Response(`<iframe src="${VIX_EMBED}"></iframe>`);
        if (url === VIX_EMBED) return new Response(vixHtml);
        if (url !== masterUrl) throw new Error("Unexpected origin");
        let sent = 0;
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (++sent > 12) controller.close();
              else controller.enqueue(new Uint8Array(64 * 1024));
            },
            cancel() {
              cancelled = true;
            },
          })
        );
      });
    await expect(
      resolveKitVideo(watchPage, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: request,
      })
    ).rejects.toThrow("can't play");
    expect(cancelled).toBe(true);
  });

  test("rejects series title URLs on resolve and inspect without contacting VixCloud", async () => {
    const seriesHtml = inertiaHtml("Titles/Title", {
      title: {
        id: 55,
        slug: "some-series",
        name: "Some Series",
        type: "tv",
        seasons: [{ number: 1, episodes_count: 8 }],
      },
    });
    const calls: string[] = [];
    const fetchImpl = (input: RequestInfo | URL) =>
      Promise.try(() => {
        calls.push(urlOf(input));
        return new Response(seriesHtml);
      });

    await expect(
      resolveKitVideo(`${SC_ORIGIN}/it/titles/55-some-series`, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: fetchImpl,
      })
    ).rejects.toThrow(/film or episode/u);
    expect(calls.every((url) => new URL(url).origin === SC_ORIGIN)).toBe(true);

    await expect(
      inspectKitVideo(`${SC_ORIGIN}/it/titles/55-some-series`, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: fetchImpl,
      })
    ).rejects.toThrow(/film or episode/u);

    expect(
      await inspectKitVideo(watchPage, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: () => Promise.resolve(new Response(watchHtml)),
      })
    ).toEqual({
      title: "In nome di altri",
      thumbnail: `https://cdn.${new URL(SC_ORIGIN).hostname}/images/poster.jpg`,
      duration: 5700,
      endless: false,
    });
  });

  test("keeps a movie’s multi-audio master on sound-only and rejects untrusted VixCloud hosts", async () => {
    const titlePage = `${SC_ORIGIN}/it/titles/66767-in-nome-di-altri`;
    const titleHtml = inertiaHtml("Titles/Title", {
      cdn_url: `https://cdn.${new URL(SC_ORIGIN).hostname}`,
      title: {
        id: 66767,
        slug: "in-nome-di-altri",
        name: "In nome di altri",
        type: "movie",
        runtime: 95,
        images: [{ type: "poster", filename: "poster.jpg" }],
      },
    });
    const fetchImpl = (input: RequestInfo | URL) =>
      Promise.try(() => {
        const url = urlOf(input);
        if (url === titlePage) return new Response(titleHtml);
        if (url === watchPage) return new Response(watchHtml);
        if (url === iframePage)
          return new Response(`<iframe src="${VIX_EMBED}"></iframe>`);
        if (url === VIX_EMBED) return new Response(vixHtml);
        if (url === masterUrl) return new Response(VIX_MASTER);
        if (url === VIX_THUMB_VTT) return new Response("WEBVTT\n");
        throw new Error(`Unexpected SC movie title fetch: ${url}`);
      });

    const media = await resolveKitVideo(titlePage, {
      streamingCommunityOrigin: SC_ORIGIN,
      output: { picture: false, sound: true },
      fetch: fetchImpl,
    });
    expect(present(media).source).toBe(masterUrl);
    expect(present(media).hls).toBe(true);
    expect(present(media).hlsMaxHeight).toBeUndefined();
    expect(present(media).audioOnly).toBeUndefined();

    for (const [iframeBody, embedBody] of [
      [`<iframe src="https://evil.example/embed/803748"></iframe>`, vixHtml],
      [
        `<iframe src="${VIX_EMBED}"></iframe>`,
        vixHtml.replace("vixcloud.cc/playlist", "evil.example/playlist"),
      ],
      [
        `<iframe src="${VIX_EMBED}"></iframe>`,
        vixHtml.replace("playlist/803748", "playlist/803749"),
      ],
      [
        `<iframe src="${VIX_EMBED}"></iframe>`,
        vixHtml.replace(
          `'expires': '${VIX_EXPIRES}'`,
          `'expires': '${VIX_EXPIRES}', 'extra': '1'`
        ),
      ],
    ] as const) {
      const requested: string[] = [];
      await expect(
        resolveKitVideo(watchPage, {
          streamingCommunityOrigin: SC_ORIGIN,
          fetch: (input: RequestInfo | URL) =>
            Promise.try(() => {
              const url = urlOf(input);
              requested.push(url);
              if (url === watchPage) return new Response(watchHtml);
              if (url === iframePage) return new Response(iframeBody);
              if (url === VIX_EMBED) return new Response(embedBody);
              throw new Error(`Must not reach untrusted host: ${url}`);
            }),
        })
      ).rejects.toBeInstanceOf(ExtractionError);
      expect(
        requested.filter(
          (url) => ![watchPage, iframePage, VIX_EMBED].includes(url)
        )
      ).toEqual([]);
    }
  });
});
