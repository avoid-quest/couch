import { describe, expect, test } from "bun:test";
import { inspectKitVideo, resolveKitVideo } from "../src/server/kit-video";
import { resolveVideoDelivery } from "../src/server/kit-video-media";
import type { VideoDeliveryResult } from "../src/server/video-delivery";
import { ExtractionError, UnavailableError } from "../src/server/media-errors";

const TWITCH_MASTER = [
  "#EXTM3U",
  '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked",NAME="1080p60 (source)",AUTOSELECT=YES,DEFAULT=YES',
  '#EXT-X-STREAM-INF:BANDWIDTH=6500000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked",FRAME-RATE=60.000',
  "https://video-weaver.mil02.hls.ttvnw.net/v1/playlist/1080p60.m3u8",
  '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="720p60",NAME="720p60",AUTOSELECT=YES,DEFAULT=YES',
  '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="720p60",FRAME-RATE=60.000',
  "https://video-weaver.mil02.hls.ttvnw.net/v1/playlist/720p60.m3u8",
  '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="480p30",NAME="480p",AUTOSELECT=YES,DEFAULT=YES',
  '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=852x480,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="480p30",FRAME-RATE=30.000',
  "https://video-weaver.mil02.hls.ttvnw.net/v1/playlist/480p30.m3u8",
  '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="audio_only",NAME="Audio Only",AUTOSELECT=NO,DEFAULT=NO',
  '#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2",VIDEO="audio_only"',
  "https://video-weaver.mil02.hls.ttvnw.net/v1/playlist/audio_only.m3u8",
].join("\n");

const SC_ORIGIN = "https://streamingcommunityz.place";
const VIX_TOKEN = "aff47512f4e237ec21d794b0d15b03c7";
const VIX_EXPIRES = "1797414595";
const VIX_EMBED = `https://vixcloud.cc/embed/803748?token=${VIX_TOKEN}&expires=${VIX_EXPIRES}&lang=it`;
const VIX_THUMB_VTT = "https://sc-u16-01.vix-content.net/hls/17/a/5f/thumbnails/thumbnails.vtt";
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
});

describe("Twitch playback and inspect", () => {
  function twitchFixture({
    live = true,
    exists = true,
    master = TWITCH_MASTER,
    usherStatus = 200,
    storyboards = [
      {
        cols: 5,
        rows: 5,
        width: 220,
        height: 124,
        count: 20,
        interval: 10,
        images: ["sheet-0.jpg"],
      },
    ] as unknown[],
    clipQualities = [
      {
        quality: "1080",
        frameRate: 60,
        sourceURL: "https://production.assets.clips.twitchcdn.net/clip-1080.mp4",
      },
      {
        quality: "720",
        frameRate: 60,
        sourceURL: "https://production.assets.clips.twitchcdn.net/clip-720.mp4",
      },
      {
        quality: "480",
        frameRate: 30,
        sourceURL: "https://production.assets.clips.twitchcdn.net/clip-480.mp4",
      },
    ],
  } = {}) {
    const calls: Array<{ url: string; method: string; headers: Headers; body?: string }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body =
        init?.body instanceof Uint8Array
          ? new TextDecoder().decode(init.body)
          : typeof init?.body === "string"
            ? init.body
            : undefined;
      calls.push({ url, method, headers, body });
      expect(init?.credentials).toBe("omit");

      if (url === "https://gql.twitch.tv/gql") {
        const payload = JSON.parse(body ?? "{}") as {
          query: string;
        };
        if (payload.query.includes("streamPlaybackAccessToken")) {
          return Response.json({
            data: {
              user: exists
                ? {
                    login: "pgl",
                    displayName: "PGL",
                    stream: live ? { id: "999", title: "Grand Final" } : null,
                  }
                : null,
              streamPlaybackAccessToken: live
                ? { value: JSON.stringify({ expires: 1797414595 }), signature: "sig123" }
                : null,
            },
          });
        }
        if (payload.query.includes("users(logins:")) {
          return Response.json({
            data: {
              users: exists
                ? [
                    {
                      login: "pgl",
                      displayName: "PGL",
                      profileImageURL: "https://static-cdn.jtvnw.net/avatar.png",
                      stream: live
                        ? {
                            id: "999",
                            title: "Grand Final",
                            viewersCount: 12000,
                            previewImageURL: "https://static-cdn.jtvnw.net/live.jpg",
                            game: { name: "Counter-Strike", slug: "cs" },
                          }
                        : null,
                    },
                  ]
                : [],
            },
          });
        }
        if (payload.query.includes("videoPlaybackAccessToken")) {
          return Response.json({
            data: {
              video: exists
                ? {
                    id: "123456",
                    title: "Match Replay",
                    lengthSeconds: 3600,
                    seekPreviewsURL:
                      "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/info.json",
                  }
                : null,
              videoPlaybackAccessToken: exists
                ? { value: JSON.stringify({ expires: 1797414595 }), signature: "vodsig" }
                : null,
            },
          });
        }
        if (payload.query.includes("query Video(")) {
          return Response.json({
            data: {
              video: exists
                ? {
                    id: "123456",
                    title: "Match Replay",
                    lengthSeconds: 3600,
                    previewThumbnailURL: "https://static-cdn.jtvnw.net/vod.jpg",
                    owner: { login: "pgl", displayName: "PGL" },
                  }
                : null,
            },
          });
        }
        if (payload.query.includes("query ClipMedia(")) {
          return Response.json({
            data: {
              clip: exists
                ? {
                    id: "c1",
                    slug: "GreatPlaySlug",
                    title: "Clutch 1v4",
                    durationSeconds: 30,
                    videoQualities: clipQualities,
                    playbackAccessToken: {
                      value: JSON.stringify({ expires: 1797414595 }),
                      signature: "clipsig",
                    },
                  }
                : null,
            },
          });
        }
        if (payload.query.includes("query Clip(")) {
          return Response.json({
            data: {
              clip: exists
                ? {
                    id: "c1",
                    slug: "GreatPlaySlug",
                    title: "Clutch 1v4",
                    durationSeconds: 30,
                    thumbnailURL: "https://static-cdn.jtvnw.net/clip.jpg",
                    broadcaster: { login: "pgl", displayName: "PGL" },
                  }
                : null,
            },
          });
        }
      }
      if (url.startsWith("https://usher.ttvnw.net/")) {
        expect(headers.get("client-id")).toBeNull();
        return new Response(master, { status: usherStatus });
      }
      if (url === "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/info.json") {
        expect(headers.get("client-id")).toBeNull();
        return Response.json(storyboards);
      }
      throw new Error(`Unexpected Twitch fetch: ${url}`);
    }) as typeof fetch;
    return { calls, fetch: fetchImpl };
  }

  test("resolves live streams with quality caps, labels, output selection and no preview", async () => {
    const { fetch } = twitchFixture();
    const media = await resolveKitVideo("https://www.twitch.tv/pgl", {
      quality: "720p",
      fetch,
    });
    expect(media).toBeDefined();
    expect(media!.source).toContain("https://usher.ttvnw.net/api/channel/hls/pgl.m3u8");
    expect(media!.hls).toBe(true);
    expect(media!.hlsMaxHeight).toBe(720);
    expect(media!.videoQualities).toEqual({
      best: "Up to 1080p60",
      "1080p": "Up to 1080p60",
      "720p": "Up to 720p60",
      "480p": "Up to 480p",
    });
    expect(media!.preview).toBeUndefined();
    expect(media!.publicNetwork).toBe(true);
    expect(media!.renewal).toBeUndefined();
    expect(media!.metadata).toEqual({
      title: "Grand Final",
      thumbnail: "https://static-cdn.jtvnw.net/live.jpg",
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: true,
    });

    // Sound-only selects Twitch's audio_only variant without marking the video item audioOnly.
    const soundOnly = await resolveKitVideo("https://www.twitch.tv/pgl", {
      output: { picture: false, sound: true },
      fetch: twitchFixture().fetch,
    });
    expect(soundOnly!.source).toBe(
      "https://video-weaver.mil02.hls.ttvnw.net/v1/playlist/audio_only.m3u8",
    );
    expect(soundOnly!.hls).toBe(true);
    expect(soundOnly!.hlsMaxHeight).toBeUndefined();
    expect(soundOnly!.audioOnly).toBeUndefined();
  });

  test("resolves VOD with native storyboard preview timing (grid and multi-sheet cues)", async () => {
    const gridMedia = await resolveKitVideo("https://www.twitch.tv/videos/123456", {
      fetch: twitchFixture().fetch,
    });
    expect(gridMedia!.hls).toBe(true);
    expect(gridMedia!.hlsMaxHeight).toBe(1080);
    expect(gridMedia!.metadata).toEqual({
      title: "Match Replay",
      thumbnail: "https://static-cdn.jtvnw.net/vod.jpg",
      duration: 3600,
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: false,
    });
    expect(gridMedia!.preview).toEqual({
      images: ["https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/sheet-0.jpg"],
      metadata: {
        kind: "grid",
        width: 220,
        height: 124,
        columns: 5,
        rows: 5,
        interval: 10,
        duration: 200,
        frames: 20,
        images: 1,
      },
    });

    const multiMedia = await resolveKitVideo("https://www.twitch.tv/videos/123456", {
      fetch: twitchFixture({
        storyboards: [
          {
            cols: 2,
            rows: 1,
            width: 220,
            height: 124,
            count: 3,
            interval: 10,
            images: ["sheet-0.jpg", "sheet-1.jpg"],
          },
        ],
      }).fetch,
    });
    expect(multiMedia!.preview?.metadata?.kind).toBe("cues");
    if (multiMedia!.preview && "images" in multiMedia!.preview) {
      expect(multiMedia!.preview.images).toEqual([
        "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/sheet-0.jpg",
        "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/sheet-1.jpg",
      ]);
      expect(
        multiMedia!.preview.metadata.kind === "cues" && multiMedia!.preview.metadata.cues.length,
      ).toBe(3);
    }
  });

  test("resolves clips as progressive MP4s with exact quality selection and labels", async () => {
    const media = await resolveKitVideo("https://clips.twitch.tv/GreatPlaySlug", {
      quality: "720p",
      fetch: twitchFixture().fetch,
    });
    expect(media!.hls).toBeUndefined();
    expect(media!.hlsMaxHeight).toBeUndefined();
    expect(media!.source).toStartWith(
      "https://production.assets.clips.twitchcdn.net/clip-720.mp4?",
    );
    expect(media!.videoQualities).toEqual({
      best: "1080p60",
      "1080p": "1080p60",
      "720p": "720p60",
      "480p": "480p",
    });
    expect(media!.metadata).toEqual({
      title: "Clutch 1v4",
      thumbnail: "https://static-cdn.jtvnw.net/clip.jpg",
      duration: 30,
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: false,
    });

    // When nothing is under 480p, selects the smallest format above the cap.
    const aboveCap = await resolveKitVideo("https://www.twitch.tv/pgl/clip/GreatPlaySlug", {
      quality: "480p",
      fetch: twitchFixture({
        clipQualities: [
          {
            quality: "1080",
            frameRate: 60,
            sourceURL: "https://production.assets.clips.twitchcdn.net/clip-1080.mp4",
          },
          {
            quality: "720",
            frameRate: 60,
            sourceURL: "https://production.assets.clips.twitchcdn.net/clip-720.mp4",
          },
        ],
      }).fetch,
    });
    expect(aboveCap!.source).toStartWith(
      "https://production.assets.clips.twitchcdn.net/clip-720.mp4?",
    );
    expect(aboveCap!.videoQualities?.["480p"]).toBe("720p60");
  });

  test("maps offline, missing, DRM and untrusted hosts to typed errors and supports inspect", async () => {
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", { fetch: twitchFixture({ live: false }).fetch }),
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({ exists: false }).fetch,
      }),
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({ usherStatus: 403 }).fetch,
      }),
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({
          master: `${TWITCH_MASTER}\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay"`,
        }).fetch,
      }),
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://clips.twitch.tv/GreatPlaySlug", {
        fetch: twitchFixture({
          clipQualities: [
            { quality: "1080", frameRate: 60, sourceURL: "https://evil.example/clip.mp4" },
          ],
        }).fetch,
      }),
    ).rejects.toBeInstanceOf(ExtractionError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl/videos", { fetch: neverFetch }),
    ).rejects.toBeInstanceOf(ExtractionError);

    expect(
      await inspectKitVideo("https://www.twitch.tv/pgl", { fetch: twitchFixture().fetch }),
    ).toEqual({
      title: "Grand Final",
      thumbnail: "https://static-cdn.jtvnw.net/live.jpg",
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: true,
    });
    expect(
      await inspectKitVideo("https://www.twitch.tv/videos/123456", {
        fetch: twitchFixture().fetch,
      }),
    ).toEqual({
      title: "Match Replay",
      thumbnail: "https://static-cdn.jtvnw.net/vod.jpg",
      duration: 3600,
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: false,
    });
  });
});

describe("RaiPlay playback and inspect", () => {
  const vodPage = "https://www.raiplay.it/video/2026/02/test-episode.html";
  const vodJson = "https://www.raiplay.it/video/2026/02/test-episode.json";
  const relinker = "https://mediapolisvod.rai.it/relinker/relinkerServlet.htm?cont=123";
  const vttRelinker = "https://mediapolisvod.rai.it/relinker/relinkerServlet.htm?cont=vtt";
  const vttFinal = "https://creativemedia.akamaized.net/thumbs/preview.vtt";
  const vodMasterUrl =
    "https://vod1-rai-it.akamaized.net/episode/playlist.m3u8?hdnea=exp=1797414595";

  test("resolves VOD with zero duplicate JSON fetches, User-Agent on VTT, subtitles and previews", async () => {
    const calls: Array<{ url: string; ua: string | null }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ua = new Headers(init?.headers).get("user-agent");
      calls.push({ url, ua });
      if (url === vodJson) {
        return Response.json({
          name: "Test Episode",
          duration: "00:45:00",
          images: { landscape: "/dl/img/poster.jpg" },
          video: {
            content_url: relinker,
            subtitlesArray: [
              { url: "/dl/video/en.srt", language: "en", label: "English" },
              { url: "/dl/video/it.vtt", language: "it", label: "Italiano" },
            ],
          },
        });
      }
      if (url === `${relinker}&output=64`) {
        expect(ua).toBe("Rai");
        return new Response(
          `<Mediapolis><url type="content"><![CDATA[${vodMasterUrl}]]></url><is_live>N</is_live><vtt_poster_thumbs_url><![CDATA[${vttRelinker}]]></vtt_poster_thumbs_url></Mediapolis>`,
        );
      }
      if (url === vttRelinker) {
        expect(ua).toBe("Couch");
        return new Response(null, { status: 302, headers: { Location: vttFinal } });
      }
      if (url === vttFinal) {
        return new Response(
          "WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nsprite.jpg#xywh=0,0,144,81\n",
        );
      }
      if (url === vodMasterUrl) {
        return new Response(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1024x576\n576.m3u8\n",
        );
      }
      throw new Error(`Unexpected RaiPlay fetch: ${url}`);
    }) as typeof fetch;

    const media = await resolveKitVideo(`${vodPage}?wt_mc=share`, {
      subtitleLanguage: "it",
      fetch: fetchImpl,
    });
    expect(calls.filter((call) => call.url === vodJson)).toHaveLength(1);
    expect(media!.source).toBe(vodMasterUrl);
    expect(media!.hls).toBe(true);
    expect(media!.hlsMaxHeight).toBe(720);
    expect(media!.videoQualities).toEqual({
      best: "Up to 720p",
      "1080p": "Up to 720p",
      "720p": "Up to 720p",
      "480p": "Up to 576p",
    });
    expect(media!.subtitles?.map((track) => [track.title, track.language])).toEqual([
      ["Italiano", "it"],
      ["English", "en"],
    ]);
    expect(media!.subtitles?.[0]?.source).toStartWith("/api/subtitles/");
    expect(media!.preview?.metadata?.kind).toBe("cues");
    expect(media!.metadata).toEqual({
      title: "Test Episode",
      thumbnail: "https://www.raiplay.it/dl/img/poster.jpg",
      duration: 2700,
      endless: false,
    });
  });

  test("keeps multi-audio live master URL (no session-bound child URI) and enforces relinker allowlist", async () => {
    const liveMaster = "https://raiuno1-live.akamaized.net/hls/live/playlist_ma.m3u8?hdnea=1";
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://www.raiplay.it/dirette/rai1.json") {
        return Response.json({
          name: "Rai 1",
          images: { landscape: "/dl/img/rai1.jpg" },
          video: { content_url: "http://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=rai1" },
        });
      }
      if (url === "https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=rai1&output=64") {
        return new Response(
          `<Mediapolis><url type="content"><![CDATA[${liveMaster}]]></url><is_live>Y</is_live></Mediapolis>`,
        );
      }
      if (url === liveMaster) {
        return new Response(
          [
            "#EXTM3U",
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",LANGUAGE="ita",NAME="Italiano",DEFAULT=YES,URI="https://raiuno1-live.akamaized.net/ita.m3u8?aka_me_session_id=SECRET"',
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",LANGUAGE="V.O",NAME="Originale",DEFAULT=NO,URI="https://raiuno1-live.akamaized.net/vo.m3u8?aka_me_session_id=SECRET"',
            '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,AUDIO="aac"',
            "https://raiuno1-live.akamaized.net/720.m3u8?aka_me_session_id=SECRET",
          ].join("\n"),
        );
      }
      throw new Error(`Unexpected RaiPlay live fetch: ${url}`);
    }) as typeof fetch;

    const soundOnly = await resolveKitVideo("https://www.raiplay.it/dirette/rai1", {
      output: { picture: false, sound: true },
      fetch: fetchImpl,
    });
    expect(soundOnly!.source).toBe(liveMaster);
    expect(soundOnly!.hls).toBe(true);
    expect(soundOnly!.preview).toBeUndefined();
    expect(soundOnly!.metadata?.endless).toBe(true);

    // A foreign content_url in item JSON must never be contacted before the Rai relinker.
    const seen: string[] = [];
    await expect(
      resolveKitVideo(vodPage, {
        fetch: (async (input: RequestInfo | URL) => {
          const url = String(input);
          seen.push(url);
          return Response.json({
            name: "Bad",
            video: { content_url: "https://evil.example/relinker?cont=1" },
          });
        }) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(ExtractionError);
    expect(seen).toEqual([vodJson]);

    // Geo-blocked relinker response maps to UnavailableError.
    await expect(
      resolveKitVideo(vodPage, {
        fetch: (async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url === vodJson)
            return Response.json({ name: "Geo", video: { content_url: relinker } });
          return new Response(
            "<Mediapolis><url>https://media.rai.it/video_no_available.mp4</url><geoprotection>Y</geoprotection></Mediapolis>",
          );
        }) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(UnavailableError);

    expect(
      await inspectKitVideo("https://www.raiplay.it/dirette/rai1", { fetch: fetchImpl }),
    ).toEqual({
      title: "Rai 1",
      thumbnail: "https://www.raiplay.it/dl/img/rai1.jpg",
      endless: true,
    });
  });
});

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

  test("resolves watch URL without duplicate page fetches, skips redundant sub playlists and strips cross-origin VTT Referer", async () => {
    const calls: Array<{ url: string; referer: string | null }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const referer = new Headers(init?.headers).get("referer");
      calls.push({ url, referer });
      if (url === watchPage) return new Response(watchHtml);
      if (url === iframePage) return new Response(`<iframe src="${VIX_EMBED}"></iframe>`);
      if (url === VIX_EMBED) return new Response(vixHtml);
      if (url === masterUrl) return new Response(VIX_MASTER);
      if (url === VIX_THUMB_VTT) {
        expect(referer).toBeNull();
        return new Response(
          "WEBVTT\n\n00:00:00.000 --> 00:00:16.000\nsprite-01.webp#xywh=0,0,180,101\n",
        );
      }
      throw new Error(`Unexpected StreamingCommunity fetch: ${url}`);
    }) as typeof fetch;

    const media = await resolveKitVideo("https://streamingcommunityz.old/watch/66767", {
      streamingCommunityOrigin: SC_ORIGIN,
      quality: "480p",
      fetch: fetchImpl,
    });
    expect(calls.map((call) => call.url)).toEqual([
      watchPage,
      iframePage,
      VIX_EMBED,
      masterUrl,
      VIX_THUMB_VTT,
    ]);
    expect(media!.source).toBe(masterUrl);
    expect(media!.hls).toBe(true);
    expect(media!.hlsMaxHeight).toBe(480);
    expect(media!.videoQualities).toEqual({
      best: "Up to 720p",
      "1080p": "Up to 720p",
      "720p": "Up to 720p",
      "480p": "Up to 480p",
    });
    // In-band HLS subtitles play via hls.js and must not be duplicated as external tracks.
    expect(media!.subtitles).toBeUndefined();
    expect(media!.preview?.metadata?.kind).toBe("cues");
    expect(media!.headers?.referer).toBe(VIX_EMBED);
    expect(media!.metadata).toEqual({
      title: "In nome di altri",
      thumbnail: `https://cdn.${new URL(SC_ORIGIN).hostname}/images/poster.jpg`,
      duration: 5700,
      endless: false,
    });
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
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(seriesHtml);
    }) as typeof fetch;

    await expect(
      resolveKitVideo(`${SC_ORIGIN}/it/titles/55-some-series`, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: fetchImpl,
      }),
    ).rejects.toThrow(/film or episode/);
    expect(calls).toHaveLength(1);

    await expect(
      inspectKitVideo(`${SC_ORIGIN}/it/titles/55-some-series`, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: fetchImpl,
      }),
    ).rejects.toThrow(/film or episode/);

    expect(
      await inspectKitVideo(watchPage, {
        streamingCommunityOrigin: SC_ORIGIN,
        fetch: (async () => new Response(watchHtml)) as typeof fetch,
      }),
    ).toEqual({
      title: "In nome di altri",
      thumbnail: `https://cdn.${new URL(SC_ORIGIN).hostname}/images/poster.jpg`,
      duration: 5700,
      endless: false,
    });
  });

  test("resolves movie title URL without duplicate title fetches, keeps multi-audio master on sound-only and rejects untrusted VixCloud hosts", async () => {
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
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === titlePage) return new Response(titleHtml);
      if (url === watchPage) return new Response(watchHtml);
      if (url === iframePage) return new Response(`<iframe src="${VIX_EMBED}"></iframe>`);
      if (url === VIX_EMBED) return new Response(vixHtml);
      if (url === masterUrl) return new Response(VIX_MASTER);
      if (url === VIX_THUMB_VTT) return new Response("WEBVTT\n");
      throw new Error(`Unexpected SC movie title fetch: ${url}`);
    }) as typeof fetch;

    const media = await resolveKitVideo(titlePage, {
      streamingCommunityOrigin: SC_ORIGIN,
      output: { picture: false, sound: true },
      fetch: fetchImpl,
    });
    expect(calls.filter((url) => url === titlePage)).toHaveLength(1);
    // Multi-audio master stays intact so Core preserves Italian/English audio selection.
    expect(media!.source).toBe(masterUrl);
    expect(media!.hls).toBe(true);
    expect(media!.hlsMaxHeight).toBeUndefined();
    expect(media!.audioOnly).toBeUndefined();

    // Untrusted iframe host or altered VixCloud playlist query parameters fail closed.
    for (const [iframeBody, embedBody] of [
      [`<iframe src="https://evil.example/embed/803748"></iframe>`, vixHtml],
      [
        `<iframe src="${VIX_EMBED}"></iframe>`,
        vixHtml.replace("vixcloud.cc/playlist", "evil.example/playlist"),
      ],
      [
        `<iframe src="${VIX_EMBED}"></iframe>`,
        vixHtml.replace(`'expires': '${VIX_EXPIRES}'`, `'expires': '${VIX_EXPIRES}', 'extra': '1'`),
      ],
    ] as const) {
      const requested: string[] = [];
      await expect(
        resolveKitVideo(watchPage, {
          streamingCommunityOrigin: SC_ORIGIN,
          fetch: (async (input: RequestInfo | URL) => {
            const url = String(input);
            requested.push(url);
            if (url === watchPage) return new Response(watchHtml);
            if (url === iframePage) return new Response(iframeBody);
            if (url === VIX_EMBED) return new Response(embedBody);
            throw new Error(`Must not reach untrusted host: ${url}`);
          }) as typeof fetch,
        }),
      ).rejects.toBeInstanceOf(ExtractionError);
      expect(requested.every((url) => !url.includes("evil.example"))).toBe(true);
    }
  });
});

describe("Movies123, AnimeUnity and AnimeSaturn pre-resolved video delivery reuse", () => {
  test("resolves AnimeSaturn end-to-end via video-delivery without re-fetching its HLS master", async () => {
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
    const calls: string[] = [];
    const media = await resolveKitVideo(page, {
      quality: "480p",
      output: { picture: true, sound: false },
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url === page) return new Response(html);
        if (url === live)
          return new Response(`<script>var src = ${JSON.stringify(liveStream)};</script>`);
        if (url === liveStream) return new Response(hls);
        throw new Error(`Unexpected AnimeSaturn fetch: ${url}`);
      }) as typeof fetch,
    });
    expect(calls).toEqual([page, live, liveStream]);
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

  test("ranks landscape 1080p ahead of portrait 720x1280 for Best quality", () => {
    const masterUrl = "https://ployan.me/hls/test/master.m3u8";
    const media = resolveVideoDelivery(
      {
        url: masterUrl,
        headers: {},
        metadata: { title: "Orientation Test" },
        subtitles: [],
        manifest: {
          url: masterUrl,
          text: [
            "#EXTM3U",
            "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=720x1280",
            "portrait.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080",
            "landscape.m3u8",
          ].join("\n"),
        },
      },
      { quality: "best" },
    );
    expect(media.hlsMaxHeight).toBe(1080);
    expect(media.videoQualities?.best).toBe("Up to 1080p");
  });

  test("converts a Movies123 HLS master with external subtitles", () => {
    const masterUrl =
      "https://ployan.me/hls/aaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-cccccccccccccccccccccccccccccccccc/master.m3u8";
    const direct: VideoDeliveryResult = {
      url: masterUrl,
      headers: { Referer: "https://ployan.me/watch/", "User-Agent": "Mozilla/5.0" },
      metadata: { title: "7500", duration: 5520 },
      subtitles: [
        { source: "https://ployan.me/sub/1234/en.vtt", title: "English", language: "en" },
        { source: "https://ployan.me/sub/1234/it.vtt", title: "Italian", language: "it" },
      ],
      delivery: {
        source: "movies123",
        url: "https://ww8.123moviesfree.net/movie/7500-100943/",
        live: false,
        primary: {
          protocol: "hls",
          url: masterUrl,
          requiredHeaders: { Referer: "https://ployan.me/watch/", "User-Agent": "Mozilla/5.0" },
        },
        video: [
          { protocol: "hls", url: masterUrl },
          { protocol: "hls", url: "https://ployan.me/hls/720.m3u8", height: 720, width: 1280 },
          { protocol: "hls", url: "https://ployan.me/hls/480.m3u8", height: 480, width: 854 },
        ],
      },
      manifest: {
        url: masterUrl,
        text: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480\n480.m3u8\n",
      },
    };

    const media = resolveVideoDelivery(direct, { quality: "480p", subtitleLanguage: "it" });
    expect(media.source).toBe(masterUrl);
    expect(media.hls).toBe(true);
    expect(media.hlsMaxHeight).toBe(480);
    expect(media.videoQualities).toEqual({
      best: "Up to 720p",
      "1080p": "Up to 720p",
      "720p": "Up to 720p",
      "480p": "Up to 480p",
    });
    expect(media.headers).toEqual({
      referer: "https://ployan.me/watch/",
      "user-agent": "Mozilla/5.0",
    });
    expect(media.subtitles?.map((track) => [track.title, track.language])).toEqual([
      ["Italian", "it"],
      ["English", "en"],
    ]);
    expect(media.subtitles?.[0]?.source).toStartWith("/api/subtitles/");
  });

  test("converts pre-resolved progressive MP4 (AnimeSaturn) and VixCloud HLS (AnimeUnity) directly", () => {
    const mp4 = resolveVideoDelivery({
      url: "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4",
      headers: { Referer: "https://animesaturn.ro/", "User-Agent": "Mozilla/5.0" },
      metadata: { title: "Show Episode 1" },
      subtitles: [],
      delivery: {
        source: "animesaturn",
        url: "https://animesaturn.ro/show-episode-1/",
        live: false,
        primary: {
          protocol: "progressive",
          url: "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4",
          requiredHeaders: { Referer: "https://animesaturn.ro/", "User-Agent": "Mozilla/5.0" },
        },
        video: [
          {
            protocol: "progressive",
            url: "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4",
          },
        ],
      },
    });
    expect(mp4.source).toBe("https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4");
    expect(mp4.hls).toBeUndefined();
    expect(mp4.videoQualities).toBeUndefined();
    expect(mp4.headers).toEqual({
      referer: "https://animesaturn.ro/",
      "user-agent": "Mozilla/5.0",
    });
    expect(mp4.publicNetwork).toBe(true);

    const vixMaster = `https://vixcloud.cc/playlist/304645?token=${VIX_TOKEN}&expires=${VIX_EXPIRES}&h=1`;
    const animeUnity = resolveVideoDelivery(
      {
        url: vixMaster,
        headers: { Referer: "https://vixcloud.cc/", "User-Agent": "Mozilla/5.0" },
        metadata: { title: "One Piece — Episode 1", duration: 1440 },
        subtitles: [
          { source: "https://vixcloud.cc/sub/ita.vtt", title: "Italian", language: "ita" },
        ],
        delivery: {
          source: "animeunity",
          url: "https://www.animeunity.so/anime/12-one-piece/5987",
          live: false,
          primary: { protocol: "hls", url: vixMaster },
          video: [
            { protocol: "hls", url: vixMaster },
            { protocol: "hls", url: "https://vixcloud.cc/playlist/304645?type=video", height: 720 },
          ],
        },
        manifest: { url: vixMaster, text: VIX_MASTER },
      },
      { quality: "auto" },
    );
    expect(animeUnity.source).toBe(vixMaster);
    expect(animeUnity.hls).toBe(true);
    expect(animeUnity.hlsMaxHeight).toBe(720);
    // In-band HLS subtitles from VixCloud master are not duplicated externally.
    expect(animeUnity.subtitles).toBeUndefined();
  });
});
