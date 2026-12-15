import type { TestContext } from "node:test";
import { catalogueTransport } from "../src/server/providers/http";

const audio = {
  itag: 140,
  url: "https://cdn.googlevideo.com/audio.m4a",
  mimeType: 'audio/mp4; codecs="mp4a.40.2"',
  bitrate: 130000,
  audioQuality: "AUDIO_QUALITY_MEDIUM",
  audioSampleRate: "44100",
  audioChannels: 2,
};
const picture = {
  itag: 136,
  url: "https://cdn.googlevideo.com/video-only.mp4",
  mimeType: 'video/mp4; codecs="avc1.4d401f"',
  height: 720,
  width: 1280,
  qualityLabel: "720p",
  fps: 30,
  bitrate: 1500000,
};
const muxed = {
  itag: 18,
  url: "https://cdn.googlevideo.com/video.mp4",
  mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
  height: 360,
  width: 640,
  qualityLabel: "360p",
  fps: 30,
  bitrate: 520000,
  audioQuality: "AUDIO_QUALITY_MEDIUM",
  audioSampleRate: "44100",
};

// Keep the real SDK parser and stream selection. Intercept only its HTTP transport.
// separate: also YouTube's picture-only and sound-only streams, which a VP9-capable Device gets.
export function youtubeFixture(
  t: TestContext,
  title?: string,
  duration = 60,
  { separate = false } = {},
) {
  const runs: string[] = [];
  const probed: string[] = [];
  let refusePicture = false;
  t.mock.method(
    catalogueTransport,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname === "cdn.googlevideo.com") {
        probed.push(url.pathname);
        const refused = refusePicture && url.pathname !== "/audio.m4a";
        return new Response("x", { status: refused ? 403 : 206 });
      }
      if (!url.pathname.endsWith("/player")) throw new Error("Unmocked YouTube request");
      const { videoId } = await request.json();
      runs.push("https://www.youtube.com/watch?v=" + videoId);
      return Response.json({
        videoDetails: {
          videoId,
          channelId: "UC4eYXhJI4-7wSWc8UNRwD4A",
          title: title ?? "Title " + videoId,
          author: "Channel",
          lengthSeconds: String(duration),
          thumbnail: {
            thumbnails: [
              { url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg", width: 480, height: 360 },
            ],
          },
        },
        playabilityStatus: { status: "OK" },
        streamingData: {
          expiresInSeconds: "3600",
          adaptiveFormats: separate ? [picture, audio] : [],
          formats: [muxed],
        },
      });
    },
  );
  return {
    runs,
    get probes() {
      return probed.length;
    },
    // Stream requests by kind, so a test can tell what a re-resolution asked for.
    pictures: () => probed.filter((path) => path !== "/audio.m4a"),
    sounds: () => probed.filter((path) => path === "/audio.m4a"),
    // For a screen that can't prepare its picture while the sound keeps playing.
    refusePicture(on: boolean) {
      refusePicture = on;
    },
  };
}
