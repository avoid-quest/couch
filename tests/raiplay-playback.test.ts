import { describe, expect, test } from "bun:test";

import { ExtractionError, UnavailableError } from "../src/server/media-errors";
import { inspectKitVideo, resolveKitVideo } from "./kit-video.fixture";
import { present } from "./values.fixture";

describe("RaiPlay playback and inspect", () => {
  const vodPage = "https://www.raiplay.it/video/2026/02/test-episode.html";
  const vodJson = "https://www.raiplay.it/video/2026/02/test-episode.json";
  const relinker =
    "https://mediapolisvod.rai.it/relinker/relinkerServlet.htm?cont=123";
  const vttRelinker =
    "https://mediapolisvod.rai.it/relinker/relinkerServlet.htm?cont=vtt";
  const vttFinal = "https://creativemedia.akamaized.net/thumbs/preview.vtt";
  const vodMasterUrl =
    "https://vod1-rai-it.akamaized.net/episode/playlist.m3u8?hdnea=exp=1797414595";

  test("resolves VOD with User-Agent on VTT, subtitles and previews", async () => {
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) =>
      Promise.try(() => {
        const url = String(input);
        const ua = new Headers(init?.headers).get("user-agent");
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
            `<Mediapolis><url type="content"><![CDATA[${vodMasterUrl}]]></url><is_live>N</is_live><vtt_poster_thumbs_url><![CDATA[${vttRelinker}]]></vtt_poster_thumbs_url></Mediapolis>`
          );
        }
        if (url === vttRelinker) {
          expect(ua).toBe("Couch");
          return new Response(null, {
            status: 302,
            headers: { Location: vttFinal },
          });
        }
        if (url === vttFinal) {
          return new Response(
            "WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nsprite.jpg#xywh=0,0,144,81\n"
          );
        }
        if (url === vodMasterUrl) {
          return new Response(
            "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1024x576\n576.m3u8\n"
          );
        }
        throw new Error(`Unexpected RaiPlay fetch: ${url}`);
      })) as typeof fetch;

    const media = await resolveKitVideo(`${vodPage}?wt_mc=share`, {
      subtitleLanguage: "it",
      fetch: fetchImpl,
    });
    expect(present(media).source).toBe(vodMasterUrl);
    expect(present(media).hls).toBe(true);
    expect(present(media).hlsMaxHeight).toBe(720);
    expect(present(media).videoQualities).toEqual({
      best: "Up to 720p",
      "1080p": "Up to 720p",
      "720p": "Up to 720p",
      "480p": "Up to 576p",
    });
    expect(
      present(media).subtitles?.map((track) => [track.title, track.language])
    ).toEqual([
      ["Italiano", "it"],
      ["English", "en"],
    ]);
    expect(present(media).subtitles?.[0]?.source).toStartWith(
      "/api/subtitles/"
    );
    expect(present(media).preview?.metadata?.kind).toBe("cues");
    expect(present(media).metadata).toEqual({
      title: "Test Episode",
      thumbnail: "https://www.raiplay.it/dl/img/poster.jpg",
      duration: 2700,
      endless: false,
    });
  });

  test("keeps multi-audio live master URL (no session-bound child URI) and enforces relinker allowlist", async () => {
    const liveMaster =
      "https://raiuno1-live.akamaized.net/hls/live/playlist_ma.m3u8?hdnea=1";
    const fetchImpl = ((input: RequestInfo | URL) =>
      Promise.try(() => {
        const url = String(input);
        if (url === "https://www.raiplay.it/dirette/rai1.json") {
          return Response.json({
            name: "Rai 1",
            images: { landscape: "/dl/img/rai1.jpg" },
            video: {
              content_url:
                "http://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=rai1",
            },
          });
        }
        if (
          url ===
          "https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=rai1&output=64"
        ) {
          return new Response(
            `<Mediapolis><url type="content"><![CDATA[${liveMaster}]]></url><is_live>Y</is_live></Mediapolis>`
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
            ].join("\n")
          );
        }
        throw new Error(`Unexpected RaiPlay live fetch: ${url}`);
      })) as typeof fetch;

    const soundOnly = await resolveKitVideo(
      "https://www.raiplay.it/dirette/rai1",
      {
        output: { picture: false, sound: true },
        fetch: fetchImpl,
      }
    );
    expect(present(soundOnly).source).toBe(liveMaster);
    expect(present(soundOnly).hls).toBe(true);
    expect(present(soundOnly).preview).toBeUndefined();
    expect(present(soundOnly).metadata?.endless).toBe(true);

    const seen: string[] = [];
    await expect(
      resolveKitVideo(vodPage, {
        fetch: ((input: RequestInfo | URL) =>
          Promise.try(() => {
            const url = String(input);
            seen.push(url);
            return Response.json({
              name: "Bad",
              video: { content_url: "https://evil.example/relinker?cont=1" },
            });
          })) as typeof fetch,
      })
    ).rejects.toBeInstanceOf(ExtractionError);
    expect(seen).toEqual([vodJson]);

    for (const redirect of [false, true]) {
      const contacted: string[] = [];
      await expect(
        resolveKitVideo(vodPage, {
          fetch: ((input: RequestInfo | URL) =>
            Promise.try(() => {
              const url = String(input);
              const foreign =
                "https://vod1-rai-it.akamaized.net.evil.example/video.m3u8";
              if (url === vodJson)
                return Response.json({
                  name: "Bad",
                  video: { content_url: relinker },
                });
              if (url === relinker + "&output=64")
                return new Response(
                  `<Mediapolis><url>${redirect ? vodMasterUrl : foreign}</url></Mediapolis>`
                );
              if (url === vodMasterUrl) return Response.redirect(foreign);
              contacted.push(url);
              return new Response("#EXTM3U\n");
            })) as typeof fetch,
        })
      ).rejects.toBeInstanceOf(ExtractionError);
      expect(contacted).toEqual([]);
    }

    await expect(
      resolveKitVideo(vodPage, {
        fetch: ((input: RequestInfo | URL) =>
          Promise.try(() => {
            const url = String(input);
            if (url === vodJson)
              return Response.json({
                name: "Geo",
                video: { content_url: relinker },
              });
            return new Response(
              "<Mediapolis><url>https://media.rai.it/video_no_available.mp4</url><geoprotection>Y</geoprotection></Mediapolis>"
            );
          })) as typeof fetch,
      })
    ).rejects.toBeInstanceOf(UnavailableError);

    expect(
      await inspectKitVideo("https://www.raiplay.it/dirette/rai1", {
        fetch: fetchImpl,
      })
    ).toEqual({
      title: "Rai 1",
      thumbnail: "https://www.raiplay.it/dl/img/rai1.jpg",
      endless: true,
    });
  });
});
