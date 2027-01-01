import { describe, expect, test } from "bun:test";

import { ExtractionError, UnavailableError } from "../src/server/media-errors";
import { inspectKitVideo, resolveKitVideo } from "./kit-video.fixture";
import { present } from "./values.fixture";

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

describe("Twitch playback and inspect", () => {
  const storyboard =
    "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/123456-info.json";
  function twitchFixture({
    seekPreviewsURL = storyboard,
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
        sourceURL:
          "https://production.assets.clips.twitchcdn.net/clip-1080.mp4",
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
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) =>
      Promise.try(() => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const body =
          init?.body instanceof Uint8Array
            ? new TextDecoder().decode(init.body)
            : typeof init?.body === "string"
              ? init.body
              : undefined;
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
                  ? {
                      value: JSON.stringify({ expires: 1797414595 }),
                      signature: "sig123",
                    }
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
                        profileImageURL:
                          "https://static-cdn.jtvnw.net/avatar.png",
                        stream: live
                          ? {
                              id: "999",
                              title: "Grand Final",
                              viewersCount: 12000,
                              previewImageURL:
                                "https://static-cdn.jtvnw.net/live.jpg",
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
                      seekPreviewsURL,
                    }
                  : null,
                videoPlaybackAccessToken: exists
                  ? {
                      value: JSON.stringify({ expires: 1797414595 }),
                      signature: "vodsig",
                    }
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
                      previewThumbnailURL:
                        "https://static-cdn.jtvnw.net/vod.jpg",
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
        if (url === storyboard) {
          expect(headers.get("client-id")).toBeNull();
          return Response.json(storyboards);
        }
        throw new Error(`Unexpected Twitch fetch: ${url}`);
      })) as typeof fetch;
    return { fetch: fetchImpl };
  }

  test("resolves live streams with quality caps, labels, output selection and no preview", async () => {
    const { fetch } = twitchFixture();
    const media = await resolveKitVideo("https://www.twitch.tv/pgl", {
      quality: "720p",
      fetch,
    });
    expect(media).toBeDefined();
    expect(present(media).source).toContain(
      "https://usher.ttvnw.net/api/channel/hls/pgl.m3u8"
    );
    expect(present(media).hls).toBe(true);
    expect(present(media).hlsMaxHeight).toBe(720);
    expect(present(media).videoQualities).toEqual({
      best: "Up to 1080p60",
      "1080p": "Up to 1080p60",
      "720p": "Up to 720p60",
      "480p": "Up to 480p",
    });
    expect(present(media).preview).toBeUndefined();
    expect(present(media).publicNetwork).toBe(true);
    expect(present(media).renewal).toBeUndefined();
    expect(present(media).metadata).toEqual({
      title: "Grand Final",
      thumbnail: "https://static-cdn.jtvnw.net/live.jpg",
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: true,
    });

    const soundOnly = await resolveKitVideo("https://www.twitch.tv/pgl", {
      output: { picture: false, sound: true },
      fetch: twitchFixture().fetch,
    });
    expect(present(soundOnly).source).toBe(
      "https://video-weaver.mil02.hls.ttvnw.net/v1/playlist/audio_only.m3u8"
    );
    expect(present(soundOnly).hls).toBe(true);
    expect(present(soundOnly).hlsMaxHeight).toBeUndefined();
    expect(present(soundOnly).audioOnly).toBeUndefined();
  });

  test("resolves VOD with native storyboard preview timing (grid and multi-sheet cues)", async () => {
    const gridMedia = await resolveKitVideo(
      "https://www.twitch.tv/videos/123456",
      {
        fetch: twitchFixture().fetch,
      }
    );
    expect(present(gridMedia).hls).toBe(true);
    expect(present(gridMedia).hlsMaxHeight).toBe(1080);
    expect(present(gridMedia).metadata).toEqual({
      title: "Match Replay",
      thumbnail: "https://static-cdn.jtvnw.net/vod.jpg",
      duration: 3600,
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: false,
    });
    expect(present(gridMedia).preview).toEqual({
      images: [
        "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/sheet-0.jpg",
      ],
      metadata: {
        kind: "grid",
        width: 220,
        height: 124,
        columns: 5,
        rows: 5,
        intervalSec: 10,
        count: 20,
        url: "0",
      },
    });

    const multiMedia = await resolveKitVideo(
      "https://www.twitch.tv/videos/123456",
      {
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
      }
    );
    expect(present(multiMedia).preview?.metadata?.kind).toBe("cues");
    expect(present(multiMedia).preview).toMatchObject({
      images: [
        "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/sheet-0.jpg",
        "https://d3vd9lfkzbru3h.cloudfront.net/vod/123456/storyboards/sheet-1.jpg",
      ],
      metadata: { kind: "cues", cues: { length: 3 } },
    });
  });

  test("CloudFront only receives direct requests for this recording's storyboard index", async () => {
    for (const seekPreviewsURL of [
      storyboard.replace("123456-info", "654321-info"),
      storyboard.replace("storyboards/", "images/"),
      storyboard + "?token=private",
      storyboard + "#fragment",
      storyboard,
    ]) {
      const fixture = twitchFixture({ seekPreviewsURL });
      const requests: string[] = [];
      const media = await resolveKitVideo(
        "https://www.twitch.tv/videos/123456",
        {
          fetch: (async (input, init) => {
            const url = new URL(String(input));
            if (!url.hostname.endsWith(".cloudfront.net"))
              return fixture.fetch(input, init);
            requests.push(url.href);
            return Response.redirect(
              storyboard.replace("d3vd9lfkzbru3h", "d123")
            );
          }) as typeof fetch,
        }
      );
      expect(requests).toEqual(
        seekPreviewsURL === storyboard ? [storyboard] : []
      );
      expect(media?.preview).toBeUndefined();
      expect(media?.hls).toBe(true);
    }
  });

  test("resolves clips as progressive MP4s with exact quality selection and labels", async () => {
    const media = await resolveKitVideo(
      "https://clips.twitch.tv/GreatPlaySlug",
      {
        quality: "720p",
        fetch: twitchFixture().fetch,
      }
    );
    expect(present(media).hls).toBeUndefined();
    expect(present(media).hlsMaxHeight).toBeUndefined();
    expect(present(media).source).toStartWith(
      "https://production.assets.clips.twitchcdn.net/clip-720.mp4?"
    );
    expect(present(media).videoQualities).toEqual({
      best: "1080p60",
      "1080p": "1080p60",
      "720p": "720p60",
      "480p": "480p",
    });
    expect(present(media).metadata).toEqual({
      title: "Clutch 1v4",
      thumbnail: "https://static-cdn.jtvnw.net/clip.jpg",
      duration: 30,
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: false,
    });

    const aboveCap = await resolveKitVideo(
      "https://www.twitch.tv/pgl/clip/GreatPlaySlug",
      {
        quality: "480p",
        fetch: twitchFixture({
          clipQualities: [
            {
              quality: "1080",
              frameRate: 60,
              sourceURL:
                "https://production.assets.clips.twitchcdn.net/clip-1080.mp4",
            },
            {
              quality: "720",
              frameRate: 60,
              sourceURL:
                "https://production.assets.clips.twitchcdn.net/clip-720.mp4",
            },
          ],
        }).fetch,
      }
    );
    expect(present(aboveCap).source).toStartWith(
      "https://production.assets.clips.twitchcdn.net/clip-720.mp4?"
    );
    expect(present(aboveCap).videoQualities?.["480p"]).toBe("720p60");
  });

  test("maps offline, missing, DRM and untrusted hosts to typed errors and supports inspect", async () => {
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({ live: false }).fetch,
      })
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({ exists: false }).fetch,
      })
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({ usherStatus: 403 }).fetch,
      })
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture({
          master: `${TWITCH_MASTER}\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay"`,
        }).fetch,
      })
    ).rejects.toBeInstanceOf(UnavailableError);
    await expect(
      resolveKitVideo("https://clips.twitch.tv/GreatPlaySlug", {
        fetch: twitchFixture({
          clipQualities: [
            {
              quality: "1080",
              frameRate: 60,
              sourceURL: "https://d123456789xyz.cloudfront.net/clip.mp4",
            },
          ],
        }).fetch,
      })
    ).rejects.toBeInstanceOf(ExtractionError);
    await expect(
      resolveKitVideo("https://www.twitch.tv/pgl/videos", {
        fetch: twitchFixture().fetch,
      })
    ).rejects.toBeInstanceOf(ExtractionError);

    expect(
      await inspectKitVideo("https://www.twitch.tv/pgl", {
        fetch: twitchFixture().fetch,
      })
    ).toEqual({
      title: "Grand Final",
      thumbnail: "https://static-cdn.jtvnw.net/live.jpg",
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: true,
    });
    expect(
      await inspectKitVideo("https://www.twitch.tv/videos/123456", {
        fetch: twitchFixture().fetch,
      })
    ).toEqual({
      title: "Match Replay",
      thumbnail: "https://static-cdn.jtvnw.net/vod.jpg",
      duration: 3600,
      creator: { title: "PGL", url: "https://www.twitch.tv/pgl" },
      endless: false,
    });
  });
});
