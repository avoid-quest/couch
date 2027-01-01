import { describe, expect, test } from "bun:test";

import type { MediaDelivery } from "@avoid.quest/sources";

import {
  buildKitWebMedia,
  resolveVideoDelivery,
} from "../src/server/kit-video-media";
import { catalogueTransport } from "../src/server/providers/http";
import type { VideoDeliveryResult } from "../src/server/video-delivery";

describe("direct video delivery", () => {
  test("sound-only playback skips malformed renditions and falls back to the muxed file", () => {
    const url = "https://media.example/recording.mp4";
    const primary = { url, protocol: "progressive", height: 720 } as const;
    const direct: VideoDeliveryResult = {
      url,
      headers: {},
      metadata: {},
      subtitles: [],
      delivery: {
        source: "twitch",
        url,
        primary,
        video: [primary],
        audio: [
          { url: "file:///untrusted", protocol: "progressive", bitrate: 300 },
        ],
      },
    };
    expect(
      resolveVideoDelivery(direct, { output: { picture: false, sound: true } })
        .source
    ).toBe(url);
  });

  test("chapters come with the media, or are asked for where they take a request", async () => {
    const url = "https://www.twitch.tv/videos/2911384262";
    const primary = {
      url: "https://media.example/a.mp4",
      protocol: "progressive",
    } as const;
    const chaptersOf = (delivery: Partial<MediaDelivery>) =>
      buildKitWebMedia({
        extractor: "test",
        url: primary.url,
        delivery: { source: "mixcloud", url, primary, ...delivery },
      }).chapters;
    const chapters = [{ startSec: 0, title: "Intro" }];
    expect(chaptersOf({ chapters })).toEqual(chapters);
    expect(chaptersOf({})).toBeUndefined();
    expect(chaptersOf({ source: "youtube" })).toBeFunction();
    expect(chaptersOf({ source: "twitch", live: true })).toBeUndefined();

    const { fetch } = catalogueTransport;
    catalogueTransport.fetch = Object.assign(
      () =>
        Promise.resolve(
          Response.json({
            data: {
              video: {
                moments: {
                  edges: [
                    { node: { description: "Chess", positionMilliseconds: 0 } },
                  ],
                },
              },
            },
          })
        ),
      { preconnect: () => {} }
    );
    try {
      const ask = chaptersOf({ source: "twitch" });
      expect(
        typeof ask === "function" && (await ask(AbortSignal.timeout(1000)))
      ).toEqual([{ startSec: 0, title: "Chess" }]);
    } finally {
      catalogueTransport.fetch = fetch;
    }
  });

  test("an audio-only item needs at least one usable rendition", () => {
    const url = "https://media.example/episode";
    const invalid = {
      url: "file:///untrusted",
      protocol: "progressive",
    } as const;
    const valid = {
      url: "https://media.example/audio.mp3",
      protocol: "progressive",
    } as const;
    const direct = { url, headers: {}, metadata: {}, subtitles: [] };
    const delivery = { source: "twitch", url, audio: [invalid] };
    expect(() => resolveVideoDelivery({ ...direct, delivery })).toThrow(
      /can't play this link/u
    );
    expect(
      resolveVideoDelivery({
        ...direct,
        delivery: { ...delivery, audio: [invalid, valid] },
      })
    ).toMatchObject({ source: valid.url, audioOnly: true });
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
      { quality: "best" }
    );
    expect(media.hlsMaxHeight).toBe(1080);
    expect(media.videoQualities?.best).toBe("Up to 1080p");
  });

  test("converts a Movies123 HLS master with external subtitles", () => {
    const masterUrl =
      "https://ployan.me/hls/aaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-cccccccccccccccccccccccccccccccccc/master.m3u8";
    const direct: VideoDeliveryResult = {
      url: masterUrl,
      headers: {
        Referer: "https://ployan.me/watch/",
        "User-Agent": "Mozilla/5.0",
      },
      metadata: { title: "7500", duration: 5520 },
      subtitles: [
        {
          source: "https://ployan.me/sub/1234/en.vtt",
          title: "English",
          language: "en",
        },
        {
          source: "https://ployan.me/sub/1234/it.vtt",
          title: "Italian",
          language: "it",
        },
      ],
      delivery: {
        source: "movies123",
        url: "https://ww8.123moviesfree.net/movie/7500-100943/",
        live: false,
        primary: {
          protocol: "hls",
          url: masterUrl,
          requiredHeaders: {
            Referer: "https://ployan.me/watch/",
            "User-Agent": "Mozilla/5.0",
          },
        },
        video: [
          { protocol: "hls", url: masterUrl },
          {
            protocol: "hls",
            url: "https://ployan.me/hls/720.m3u8",
            height: 720,
            width: 1280,
          },
          {
            protocol: "hls",
            url: "https://ployan.me/hls/480.m3u8",
            height: 480,
            width: 854,
          },
        ],
      },
      manifest: {
        url: masterUrl,
        text: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480\n480.m3u8\n",
      },
    };

    const media = resolveVideoDelivery(direct, {
      quality: "480p",
      subtitleLanguage: "it",
    });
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
    expect(
      media.subtitles?.map((track) => [track.title, track.language])
    ).toEqual([
      ["Italian", "it"],
      ["English", "en"],
    ]);
    expect(media.subtitles?.[0]?.source).toStartWith("/api/subtitles/");
  });

  test("converts pre-resolved progressive MP4 (AnimeSaturn) and VixCloud HLS (AnimeUnity) directly", () => {
    const mp4 = resolveVideoDelivery({
      url: "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4",
      headers: {
        Referer: "https://animesaturn.ro/",
        "User-Agent": "Mozilla/5.0",
      },
      metadata: { title: "Show Episode 1" },
      subtitles: [],
      delivery: {
        source: "animesaturn",
        url: "https://animesaturn.ro/show-episode-1/",
        live: false,
        primary: {
          protocol: "progressive",
          url: "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4",
          requiredHeaders: {
            Referer: "https://animesaturn.ro/",
            "User-Agent": "Mozilla/5.0",
          },
        },
        video: [
          {
            protocol: "progressive",
            url: "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4",
          },
        ],
      },
    });
    expect(mp4.source).toBe(
      "https://srv30.sake.streampeaker.org/DDL/ANIME/Show/01.mp4"
    );
    expect(mp4.hls).toBeUndefined();
    expect(mp4.videoQualities).toBeUndefined();
    expect(mp4.headers).toEqual({
      referer: "https://animesaturn.ro/",
      "user-agent": "Mozilla/5.0",
    });
    expect(mp4.publicNetwork).toBe(true);

    const vixMaster = "https://vixcloud.cc/playlist/304645?token=sample";
    const animeUnity = resolveVideoDelivery(
      {
        url: vixMaster,
        headers: {
          Referer: "https://vixcloud.cc/",
          "User-Agent": "Mozilla/5.0",
        },
        metadata: { title: "One Piece — Episode 1", duration: 1440 },
        subtitles: [
          {
            source: "https://vixcloud.cc/sub/ita.vtt",
            title: "Italian",
            language: "ita",
          },
        ],
        delivery: {
          source: "animeunity",
          url: "https://www.animeunity.so/anime/12-one-piece/5987",
          live: false,
          primary: { protocol: "hls", url: vixMaster },
          video: [
            { protocol: "hls", url: vixMaster },
            {
              protocol: "hls",
              url: "https://vixcloud.cc/playlist/304645?type=video",
              height: 720,
            },
          ],
        },
        manifest: {
          url: vixMaster,
          text: [
            "#EXTM3U",
            '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian",LANGUAGE="ita",URI="it.m3u8"',
            '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720,SUBTITLES="subs"',
            "720.m3u8",
          ].join("\n"),
        },
      },
      { quality: "auto" }
    );
    expect(animeUnity.source).toBe(vixMaster);
    expect(animeUnity.hls).toBe(true);
    expect(animeUnity.hlsMaxHeight).toBe(720);
    expect(animeUnity.subtitles).toBeUndefined();
  });
});
