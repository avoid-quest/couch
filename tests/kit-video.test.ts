import { describe, expect, test } from "bun:test";

import { createGuardedFetch } from "../src/server/kit-video-transport";
import { catalogueTransport } from "../src/server/providers/http";
import { inspectKitVideo, resolveKitVideo } from "./kit-video.fixture";
import { present } from "./values.fixture";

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
    await expect(
      resolveKitVideo("file:///etc/passwd", { fetch: neverFetch })
    ).rejects.toThrow(/can't play this link/);
    await expect(
      resolveKitVideo("https://user:pass@www.twitch.tv/pgl", {
        fetch: neverFetch,
      })
    ).rejects.toThrow(/can't play this link/);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        quality: "2160p" as never,
        fetch: neverFetch,
      })
    ).rejects.toThrow(/quality isn't there/);
  });

  test("preserves caller aborts without misclassifying them as extraction failures", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("Canceled", "AbortError"));
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        signal: controller.signal,
        fetch: neverFetch,
      })
    ).rejects.toThrow(/Canceled/);
  });
});

function redirectingSite(...locations: string[]) {
  const sent: { url: string; method?: string; headers: Headers }[] = [];
  catalogueTransport.fetch = ((
    url: string,
    { method, headers, redirect }: RequestInit
  ) =>
    Promise.try(() => {
      sent.push({ url, method, headers: new Headers(headers) });
      const Location = locations[sent.length - 1];
      if (Location && redirect === "error")
        throw new TypeError("can't play a redirect");
      return Location
        ? new Response(null, { status: 302, headers: { Location } })
        : new Response();
    })) as typeof fetch;
  return sent;
}

test("a player's rules hold for every redirect, and a header it lost never comes back", async () => {
  const guarded = (maxRedirects?: number) =>
    createGuardedFetch({
      maxRedirects,
      allow: (url, method) => url.protocol === "https:" && method === "GET",
      transformUrl: (url) =>
        new URL(url.href.replace("http://rai.test", "https://rai.test")),
      sanitizeHeaders: (url, headers) => {
        if (url.hostname === "cdn.test") headers.delete("range");
      },
    });
  const headers = {
    Authorization: "secret",
    Cookie: "secret",
    Range: "bytes=0-1",
  };
  const back = ["https://cdn.test/a", "http://rai.test/b"];
  let sent = redirectingSite(...back);
  const landed = await guarded(2)("https://rai.test/", { headers });
  expect(landed.url).toBe("https://rai.test/b");
  expect(sent.map(({ headers }) => [...headers.keys()])).toEqual([
    ["authorization", "cookie", "range"],
    [],
    [],
  ]);
  for (const [limit, asked] of [
    [undefined, 1],
    [1, 2],
  ] as const) {
    sent = redirectingSite(...back);
    await expect(guarded(limit)("https://rai.test/")).rejects.toThrow(
      "can't play"
    );
    expect(sent).toHaveLength(asked);
  }
  sent = redirectingSite();
  await expect(
    guarded(2)("https://rai.test/", { method: "POST" })
  ).rejects.toThrow("can't play");
  expect(sent).toEqual([]);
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
    fetch: ((input: RequestInfo | URL) =>
      Promise.try(() => {
        const url = String(input);
        if (url === page) return new Response(html);
        if (url === live)
          return new Response(
            `<script>var src = ${JSON.stringify(liveStream)};</script>`
          );
        if (url === liveStream) return new Response(hls);
        throw new Error(`Unexpected AnimeSaturn fetch: ${url}`);
      })) as typeof fetch,
  });
  expect(present(media).source).toBe(liveStream);
  expect(present(media).hls).toBe(true);
  expect(present(media).hlsMaxHeight).toBe(480);
  expect(present(media).audioSource).toBeUndefined();
  expect(present(media).videoQualities).toEqual({
    best: "Up to 720p",
    "1080p": "Up to 720p",
    "720p": "Up to 720p",
    "480p": "Up to 480p",
  });
  expect(present(media).preview).toEqual({
    kind: "hls",
    url: liveStream,
    text: hls,
  });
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
      fetch: ((input: RequestInfo | URL) =>
        Promise.try(() => {
          const url = String(input);
          if (url === page) return new Response(html);
          if (url === live)
            return new Response(
              `<script>var src = ${JSON.stringify(liveStream)};</script>`
            );
          if (url !== liveStream)
            throw new Error(`Unexpected AnimeSaturn fetch: ${url}`);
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
        })) as typeof fetch,
    })
  ).rejects.toThrow(
    "The website doesn't offer this to play. Look for it elsewhere in Search."
  );
  expect(cancelled).toBe(true);
  expect(sent).toBeLessThan(12);
});

test("sound-only HLS keeps cross-origin audio renditions behind the master when headers include signed or custom credentials", async () => {
  const { buildKitWebMedia } = await import("../src/server/kit-video-media");
  const masterUrl =
    "https://vixcloud.cc/playlist/42?token=0123456789abcdef&expires=1797414560";
  const crossOriginAudio = "https://cdn-audio.example/track/audio.m3u8";
  const master = [
    "#EXTM3U",
    `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Italian",DEFAULT=YES,URI="${crossOriginAudio}"`,
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,AUDIO="aud"',
    "video-720.m3u8",
  ].join("\n");
  const credentials: Record<string, string>[] = [
    {
      Referer: "https://vixcloud.cc/embed/42?token=secret",
      Authorization: "Bearer tok",
    },
    { "X-Api-Key": "secret-key", "X-Auth-Token": "tok-123" },
  ];
  for (const headers of credentials) {
    const media = buildKitWebMedia({
      extractor: "streamingcommunity",
      url: masterUrl,
      manifest: { url: masterUrl, text: master },
      headers,
      output: { sound: true, picture: false },
    });
    expect(media.source).toBe(masterUrl);
  }

  const crossProg = buildKitWebMedia({
    extractor: "other",
    url: "https://origin-a.example/page",
    delivery: {
      source: "other",
      url: "https://origin-a.example/page",
      primary: {
        url: "https://origin-a.example/page",
        protocol: "progressive",
        requiredHeaders: {
          Referer: "https://origin-a.example/secret?token=1",
          Authorization: "Bearer tok",
          Cookie: "sid=1",
          "X-Api-Key": "secret-key",
          "X-Auth-Token": "tok-123",
          "User-Agent": "CouchTest/1.0",
        },
      },
      audio: [
        { url: "https://cdn-b.example/audio.mp3", protocol: "progressive" },
      ],
    },
    output: { sound: true, picture: false },
  });
  expect(crossProg.source).toBe("https://cdn-b.example/audio.mp3");
  expect(crossProg.headers?.referer).toBe("https://origin-a.example/");
  expect(crossProg.headers?.["user-agent"]).toBe("CouchTest/1.0");
  expect(crossProg.headers?.authorization).toBeUndefined();
  expect(crossProg.headers?.cookie).toBeUndefined();
  expect(crossProg.headers?.["x-api-key"]).toBeUndefined();
  expect(crossProg.headers?.["x-auth-token"]).toBeUndefined();
});

test("video-delivery filters disallowed hosts out of secondary stream candidates", async () => {
  const { videoResolver } = await import("../src/server/video-delivery");
  const page = "https://animesaturn.ro/sample-sub-ita-episode-2/";
  const collection = "https://animesaturn.ro/anime/sample/";
  const player =
    "https://animesaturn.ro/wp-content/themes/animestream-child/player/?source=animesaturn_live&url=%2Fepisode%2Fsample-AbC%2Fep-2";
  const masterUrl =
    "https://srv30.sake.streampeaker.org/_t/1792273767/token/DDL/ANIME/Sample/2/playlist.m3u8";
  const allowedVariant =
    "https://srv30.sake.streampeaker.org/_t/1792273767/token/DDL/ANIME/Sample/2/720p/playlist.m3u8";
  const smuggledVariant = "https://evil-cdn.example/1080p/playlist.m3u8";
  const master = [
    "#EXTM3U",
    '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"',
    "./720p/playlist.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    smuggledVariant,
  ].join("\n");
  catalogueTransport.fetch = Object.assign(
    (input: RequestInfo | URL) =>
      Promise.try(() => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === page)
          return new Response(
            `<article itemtype="http://schema.org/Episode"><a href="${collection}"><span itemprop="name">Sample</span></a><h1 class="entry-title">Sample Episode 2</h1><iframe src="${player.replaceAll("&", "&amp;")}"></iframe></article>`,
            { headers: { "content-type": "text/html" } }
          );
        if (url === player)
          return new Response(
            `<script>var src = ${JSON.stringify(masterUrl)};</script>`,
            {
              headers: { "content-type": "text/html" },
            }
          );
        if (url === masterUrl)
          return new Response(master, {
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        return new Response("not found", { status: 404 });
      }),
    { preconnect: () => {} }
  ) as typeof fetch;
  const result = await videoResolver("animesaturn")(page);
  expect(result.url).toBe(masterUrl);
  expect(result.delivery?.video?.map((f) => f.url)).toContain(allowedVariant);
  expect(result.delivery?.video?.map((f) => f.url)).not.toContain(
    smuggledVariant
  );
});
