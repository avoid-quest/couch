import type { TestContext } from "node:test";
import { catalogueTransport } from "../src/server/providers/http";

// Keep the real SDK parser and stream selection. Intercept only its HTTP transport.
export function youtubeFixture(t: TestContext, title?: string, duration = 60) {
  const runs: string[] = [];
  let probes = 0;
  t.mock.method(
    catalogueTransport,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname === "cdn.googlevideo.com") {
        probes++;
        return new Response("x", { status: 206 });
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
          adaptiveFormats: [],
          formats: [
            {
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
            },
          ],
        },
      });
    },
  );
  return {
    runs,
    get probes() {
      return probes;
    },
  };
}
