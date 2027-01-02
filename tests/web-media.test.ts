import { expect, spyOn, test } from "bun:test";

import { Blocked } from "@avoid.quest/sources";

import { videoQualityOffers } from "../src/client/video-quality";
import { ExtractionError, UnavailableError } from "../src/server/media-errors";
import { inspectOtherSite } from "../src/server/other-sites";
import { catalogueTransport } from "../src/server/providers/http";
import * as spotify from "../src/server/providers/spotify";
import { createWebMediaResolver } from "../src/server/web-media";
import * as youtube from "../src/server/youtube-playback";
import { supportsWebVideoQuality } from "../src/shared/video-quality";
import { urlOf, present } from "./values.fixture";

test("the player offers each picture once, as its strictest choice", () => {
  const labels = {
    best: "1440p",
    "1080p": "720p",
    "720p": "720p",
    "480p": "720p",
  };
  expect(videoQualityOffers(labels, "auto")).toEqual({
    options: [
      { value: "best", label: "1440p" },
      { value: "480p", label: "720p" },
    ],
    value: "480p",
    label: "720p",
  });
  expect(
    videoQualityOffers({ best: "1080p60", "480p": "720p60" }, "720p")
  ).toEqual({
    options: [
      { value: "best", label: "1080p60" },
      { value: "480p", label: "720p60" },
    ],
    value: "720p",
    label: "",
  });
});

test("a video quality is offered for a pasted video, not for a song, a mix, a radio episode or a sound file", () => {
  for (const url of [
    "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    "https://www.twitch.tv/nts_radio",
    "https://media.example/film.mp4",
  ])
    expect(supportsWebVideoQuality(url)).toBe(true);
  for (const url of [
    "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
    "https://www.mixcloud.com/worldwidefm/some-mix/",
    "https://www.nts.live/shows/the-trilogy-tapes/episodes/the-trilogy-tapes-1st-october-2024",
    "https://lyl.live/episode/dj-ale",
    "https://soundcloud.com/artist/track",
    "https://media.example/song.flac",
  ])
    expect(supportsWebVideoQuality(url)).toBe(false);
});

test("a page plays its own audio player, not a trailer in its social metadata", async () => {
  const fetch = Object.assign(
    () =>
      Promise.resolve(
        new Response(
          '<title>Concert &amp; Interview</title><meta property="og:video" content="https://media.example/promo.mp4"><audio src="/shows/file.mp3?edition=2"></audio>',
          { headers: { "Content-Type": "text/html" } }
        )
      ),
    { preconnect: () => {} }
  );
  const url = "https://media.example/episode";
  catalogueTransport.fetch = fetch;
  const media = await createWebMediaResolver()(url);
  expect(await inspectOtherSite(url)).toEqual({ title: "Concert & Interview" });
  expect(media).toMatchObject({
    source: "https://media.example/shows/file.mp3?edition=2",
    audioOnly: true,
    publicNetwork: true,
  });
});

const page = (html: string) =>
  Object.assign(
    () =>
      Promise.resolve(
        new Response(html, { headers: { "Content-Type": "text/html" } })
      ),
    {
      preconnect: () => {},
    }
  );

test("a page whose only player is a YouTube embed plays through YouTube", async () => {
  catalogueTransport.fetch = page(
    '<title>Talk</title><iframe src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0"></iframe>'
  );
  const played = {
    source: "https://rr1.googlevideo.com/videoplayback?itag=18",
  };
  const resolveYouTube = spyOn(youtube, "resolveYouTube").mockResolvedValue(
    played
  );
  try {
    const media = await createWebMediaResolver()("https://media.example/talk");
    expect(resolveYouTube).toHaveBeenCalledTimes(1);
    expect(present(resolveYouTube.mock.calls[0])[0]).toBe(
      "https://www.youtube.com/watch?v=aqz-KE-bpKQ"
    );
    expect(media.source).toBe(played.source);
  } finally {
    resolveYouTube.mockRestore();
  }
});

test("a Spotify track plays as a song: its own artist, and nothing of its upload's picture", async () => {
  const track = "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC";
  const subtitle = "The Artist, plays from YouTube";
  const match = spyOn(spotify, "matchSpotifyTrack").mockResolvedValue({
    url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    item: {
      provider: "spotify",
      id: "1",
      url: track,
      title: "The Song",
      kind: "media",
      subtitle,
    },
  });
  const resolveYouTube = spyOn(youtube, "resolveYouTube").mockResolvedValue({
    source: "https://rr1.googlevideo.com/videoplayback?itag=251",
    videoQualities: { best: "1080p" },
    subtitles: [
      {
        source: "https://www.youtube.com/captions",
        language: "en",
        title: "English",
      },
    ],
    metadata: {
      title: "The Song (Lyrics)",
      creator: {
        title: "Lyrics Channel",
        url: "https://www.youtube.com/@lyrics",
      },
      duration: 223,
    },
  });
  try {
    const media = await createWebMediaResolver()(track);
    expect(present(resolveYouTube.mock.calls[0])[1].output).toEqual({
      picture: false,
      sound: true,
    });
    expect(media).toMatchObject({
      audioOnly: true,
      metadata: { title: "The Song", subtitle, duration: 223 },
    });
    expect(present(media.metadata).creator).toBeUndefined();
    expect(
      media.videoQualities ?? media.subtitles ?? media.preview
    ).toBeUndefined();
  } finally {
    match.mockRestore();
    resolveYouTube.mockRestore();
  }
});

test("a link no source, YouTube or Kit Web source plays says the website isn't supported", async () => {
  catalogueTransport.fetch = page("<title>Shop</title><p>No player here.</p>");
  const url = "https://shop.example/item";
  const playing = createWebMediaResolver()(url);
  await expect(playing).rejects.toBeInstanceOf(UnavailableError);
  await expect(playing).rejects.toThrow(
    /^Couch can't play from this website\.$/u
  );
  await expect(inspectOtherSite(url)).rejects.toThrow(
    /^Couch can't play from this website\.$/u
  );
});

test("a page that doesn't answer this time can be tried again; a refused page can't", async () => {
  const url = "https://media.example/show";
  const answers = async (fetch: () => Promise<Response>) => {
    catalogueTransport.fetch = Object.assign(fetch, { preconnect: () => {} });
    try {
      return await createWebMediaResolver()(url);
    } catch (error) {
      return error;
    }
  };
  for (const fetch of [
    () => Promise.resolve(new Response("down", { status: 503 })),
    () => Promise.resolve(new Response("slow down", { status: 429 })),
    () =>
      Promise.reject(
        Object.assign(new Error("connect ECONNREFUSED"), {
          code: "ECONNREFUSED",
        })
      ),
    () =>
      Promise.reject(
        new DOMException("The operation timed out.", "TimeoutError")
      ),
  ]) {
    const error = await answers(fetch);
    expect(error).toBeInstanceOf(ExtractionError);
    expect(error).not.toBeInstanceOf(UnavailableError);
    expect(error).toHaveProperty(
      "message",
      "The website didn't answer. Try again shortly."
    );
    await expect(inspectOtherSite(url)).rejects.not.toBeInstanceOf(
      UnavailableError
    );
  }
  for (const fetch of [
    () =>
      Promise.reject(
        new Blocked({
          message: "Unexpected redirect response (302)",
          reason: "forbidden",
          status: 302,
        })
      ),
    () =>
      Promise.reject(
        Object.assign(new Error("Blocked non-public IP: 127.0.0.1"), {
          code: "ERR_NON_PUBLIC_ADDRESS",
        })
      ),
    () => Promise.resolve(new Response("gone", { status: 404 })),
  ])
    expect(await answers(fetch)).toBeInstanceOf(UnavailableError);
});

test("a direct HLS link plays whether its server names it by type or by path", async () => {
  const master =
    "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480\n480p.m3u8";
  for (const [url, type] of [
    ["https://media.example/live/master", "application/vnd.apple.mpegurl"],
    ["https://media.example/live/master.m3u8", "application/octet-stream"],
  ] as const) {
    catalogueTransport.fetch = Object.assign(
      () =>
        Promise.resolve(
          new Response(master, { headers: { "Content-Type": type } })
        ),
      { preconnect: () => {} }
    );
    const media = await createWebMediaResolver()(url);
    expect(media.hls).toBe(true);
    expect(media.source).toStartWith("https://media.example/live/");
  }
});

test("HTML-discovered HLS masters honor quality selection", async () => {
  const master = [
    "#EXTM3U",
    "#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080",
    "1080p.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480",
    "480p.m3u8",
  ].join("\n");
  const fetchHls = Object.assign(
    (input: RequestInfo | URL) =>
      Promise.try(() => {
        const target = urlOf(input);
        if (target.endsWith("/watch"))
          return new Response(
            '<title>Live Event</title><video src="/hls/master.m3u8"></video>',
            {
              headers: { "Content-Type": "text/html" },
            }
          );
        if (target.endsWith("/hls/master.m3u8"))
          return new Response(master, {
            headers: { "Content-Type": "application/vnd.apple.mpegurl" },
          });
        return new Response("not found", { status: 404 });
      }),
    { preconnect: () => {} }
  );
  catalogueTransport.fetch = fetchHls;
  const hlsMedia = await createWebMediaResolver()(
    "https://media.example/watch",
    undefined,
    "480p"
  );
  expect(hlsMedia.hls).toBe(true);
  expect(hlsMedia.hlsMaxHeight).toBe(480);
  expect(hlsMedia.videoQualities?.["480p"]).toBe("Up to 480p");
  expect(hlsMedia.metadata?.title).toBe("Live Event");
});

test("generic web media resolution honors its configured timeoutMs deadline", async () => {
  let aborted = false;
  const slowFetch = Object.assign(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      const onAbort = () => {
        aborted = true;
        reject(
          init?.signal?.reason ?? new DOMException("Aborted", "AbortError")
        );
      };
      if (init?.signal?.aborted) onAbort();
      else init?.signal?.addEventListener("abort", onAbort, { once: true });
      return promise;
    },
    { preconnect: () => {} }
  );
  catalogueTransport.fetch = slowFetch;
  await expect(
    createWebMediaResolver({ timeoutMs: 25 })("https://slow.example/page")
  ).rejects.toThrow();
  expect(aborted).toBe(true);
});

test("HTML-discovered HLS playlists fail closed on errors, preserve live/audio-only metadata, and reject DASH", async () => {
  catalogueTransport.fetch = Object.assign(
    (input: RequestInfo | URL) =>
      Promise.try(() => {
        const target = urlOf(input);
        if (target.endsWith("/page-404"))
          return new Response('<video src="/missing.m3u8"></video>', {
            headers: { "Content-Type": "text/html" },
          });
        if (target.endsWith("/page-503"))
          return new Response('<video src="/outage.m3u8"></video>', {
            headers: { "Content-Type": "text/html" },
          });
        if (target.endsWith("/outage.m3u8"))
          return new Response("busy", { status: 503 });
        return new Response("not found", { status: 404 });
      }),
    { preconnect: () => {} }
  );
  await expect(
    createWebMediaResolver()("https://media.example/page-404")
  ).rejects.toThrow("Couch can't play from this website.");
  await expect(
    createWebMediaResolver()("https://media.example/page-503")
  ).rejects.toThrow("The website didn't answer.");

  const liveAudioPlaylist = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:6",
    "#EXTINF:6.0,",
    "seg1.aac",
  ].join("\n");
  catalogueTransport.fetch = Object.assign(
    (input: RequestInfo | URL) =>
      Promise.try(() => {
        const target = urlOf(input);
        if (target.endsWith("/radio-page"))
          return new Response(
            '<title>Late Night Radio</title><audio src="/stream/live.m3u8"></audio>',
            { headers: { "Content-Type": "text/html" } }
          );
        return new Response(liveAudioPlaylist, {
          headers: { "Content-Type": "application/vnd.apple.mpegurl" },
        });
      }),
    { preconnect: () => {} }
  );
  const liveAudio = await createWebMediaResolver()(
    "https://media.example/radio-page"
  );
  expect(liveAudio.hls).toBe(true);
  expect(liveAudio.audioOnly).toBe(true);
  expect(liveAudio.metadata?.title).toBe("Late Night Radio");
  expect(liveAudio.metadata?.endless).toBe(true);

  catalogueTransport.fetch = Object.assign(
    () => Promise.reject(new Error("getaddrinfo ENOTFOUND redirect.invalid")),
    { preconnect: () => {} }
  );
  await expect(
    createWebMediaResolver()("https://redirect.invalid/watch")
  ).rejects.toThrow("The website didn't answer.");

  catalogueTransport.fetch = Object.assign(
    () =>
      Promise.resolve(
        new Response('<video src="https://cdn.example/video.mpd"></video>', {
          headers: { "Content-Type": "text/html" },
        })
      ),
    { preconnect: () => {} }
  );
  await expect(
    createWebMediaResolver()("https://media.example/dash")
  ).rejects.toThrow("Couch can't play from this website.");
});
