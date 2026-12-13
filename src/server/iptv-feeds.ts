import { parseXmltv, parseXmltvTime } from "@avoid.quest/sources/iptv";
import { parseM3u } from "@avoid.quest/sources";
import { createHash } from "node:crypto";
import type { GuideChannel, GuideProgram } from "../shared/iptv";
import { radioLabels } from "../shared/radio";
import { readProviderBytes } from "./providers/http";

export const guideLimits = {
  playlistBytes: 2 * 1024 * 1024,
  xmlBytes: 16 * 1024 * 1024,
  channels: 5_000,
  programs: 100_000,
  elements: 600_000,
  nesting: 12,
  sources: 8,
};
export type PrivateChannel = GuideChannel & { streamUrl: string; logoUrl: string | null };
// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class GuideError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly retryMs?: number,
  ) {
    super(message);
  }
}
const fail = (message: string): never => {
  throw new GuideError(message);
};
const guideId = (...parts: string[]) =>
  createHash("sha256")
    .update(JSON.stringify(["couch:iptv:v1", ...parts]))
    .digest("hex");
export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export function guideText(value: unknown, max: number, optional = false): string {
  if (value === undefined && optional) return "";
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) ||
    (!optional && !value.trim())
  )
    fail("The guide contains missing or oversized text fields.");
  return (value as string).trim();
}
function guideIdentifier(value: unknown): string {
  guideText(value, 200);
  return value as string; // IDs match exactly; only display text is trimmed.
}
export function guideUrl(value: unknown, base?: string): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 4096 ||
    /[\u0000-\u0020\u007f\\|]/.test(value) ||
    (!base && !/^https?:\/\//i.test(value))
  )
    fail("Use an HTTP or HTTPS URL without embedded credentials or playback headers.");
  try {
    const url = new URL(value as string, base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error();
    url.hash = "";
    return url.href;
  } catch {
    return fail("Use an HTTP or HTTPS URL without embedded credentials or playback headers.");
  }
}

export function boundedBytes(
  response: Response,
  maximum: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  return readProviderBytes(
    response,
    maximum,
    signal,
    new GuideError("The response exceeds its size limit.", 413),
    new GuideError("The server returned an empty response."),
  );
}

export async function guideFetch(
  url: string,
  maximum: number,
  request: typeof fetch,
  signal: AbortSignal,
  origin?: string,
) {
  for (let redirects = 0; redirects <= 3; redirects++) {
    url = guideUrl(url);
    if (origin && new URL(url).origin !== origin)
      fail(
        "Discovered guides must stay on the playlist origin. Set an explicit guide URL for another host.",
      );
    signal.throwIfAborted();
    const response = await request(url, {
      signal,
      redirect: "manual",
      headers: { "User-Agent": "Couch/0.1" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      url = guideUrl(response.headers.get("location"), url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      const retry = response.headers.get("retry-after");
      const delay =
        retry && /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : retry
            ? Date.parse(retry) - Date.now()
            : NaN;
      throw new GuideError(
        `The source returned HTTP ${response.status}.`,
        502,
        Number.isFinite(delay) ? Math.max(30_000, Math.min(15 * 60_000, delay)) : undefined,
      );
    }
    return { url, bytes: await boundedBytes(response, maximum, signal) };
  }
  throw new GuideError("The source redirected too many times.", 502);
}

// A station must have a broadcast name. Generic playlists can infer one
// from the filename, which could expose a private stream path in the UI.
export function parseChannelPlaylist(lines: string[]) {
  const playlist = parseM3u(lines.join("\n"));
  const labels = lines.filter((line) => line.startsWith("#EXTINF:"));
  const entries = playlist.entries.map((entry, index) => {
    const label = labels[index] ?? "";
    // Only the first comma outside attributes starts the name. Quotes
    // and commas after it are part of the name itself.
    const hasName = /^#EXTINF:(?:"[^"]*"|[^",])*,\s*\S/.test(label);
    return !hasName ? { ...entry, title: entry.attributes?.["tvg-name"] ?? "" } : entry;
  });
  return { entries, tvgUrl: playlist.tvgUrl };
}

// Capability detection for direct live media playlists, not HLS playback parsing.
// RFC 8216 sections 4.3.2.1 and 4.3.3 allow an omitted media sequence, defaulting to zero.
export function liveHlsPlaylist(text: string, base: string): boolean {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  if (lines.shift() !== "#EXTM3U") return false;
  let target: number | null = null,
    duration: number | null = null,
    longest = 0,
    segments = 0;
  const seen = new Set<string>();
  for (const line of lines) {
    if (!line) continue;
    if (line !== line.trim() || /[\u0000-\u001f\u007f]/.test(line)) return false;
    const tag = line.split(":", 1)[0]!;
    if (
      /^#EXT-X-(?:ENDLIST|I-FRAMES-ONLY|START|MEDIA|STREAM-INF|I-FRAME-STREAM-INF|SESSION-DATA|SESSION-KEY)$/.test(
        tag,
      ) ||
      tag === "#EXTM3U"
    )
      return false;
    if (
      [
        "#EXT-X-TARGETDURATION",
        "#EXT-X-MEDIA-SEQUENCE",
        "#EXT-X-PLAYLIST-TYPE",
        "#EXT-X-VERSION",
      ].includes(tag)
    ) {
      if (seen.has(tag)) return false;
      seen.add(tag);
      const value = line.slice(tag.length + 1);
      if (tag === "#EXT-X-PLAYLIST-TYPE") {
        if (value !== "EVENT") return false;
      } else if (tag === "#EXT-X-MEDIA-SEQUENCE") {
        if (segments || !/^\d{1,20}$/.test(value) || BigInt(value) > 18_446_744_073_709_551_615n)
          return false;
      } else {
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0)
          return false;
        if (tag === "#EXT-X-TARGETDURATION") target = Number(value);
      }
    } else if (tag === "#EXTINF") {
      const match = /^#EXTINF:(\d+(?:\.\d+)?),.*$/.exec(line);
      if (
        duration !== null ||
        !match ||
        !Number.isFinite(Number(match[1])) ||
        Number(match[1]) <= 0
      )
        return false;
      duration = Number(match[1]);
    } else if (!line.startsWith("#")) {
      if (duration === null) return false;
      try {
        guideUrl(line, base);
      } catch {
        return false;
      }
      longest = Math.max(longest, Math.round(duration));
      duration = null;
      segments++;
    }
  }
  return target !== null && segments > 0 && duration === null && longest <= target;
}

// Channels that need playback headers or DRM can't play here, and a repeated tvg-id
// can't map to the guide: both are skipped and counted rather than refusing the list.
export function parseGuideChannels(
  text: string,
  sourceId: string,
  base: string,
): { channels: PrivateChannel[]; skipped: { headers: number; duplicates: number } } {
  if (Buffer.byteLength(text) > guideLimits.playlistBytes) fail("The channel list exceeds 2 MiB.");
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim());
  if (!/^#EXTM3U(?:\s|$)/.test(lines[0] ?? "")) fail("Use an extended M3U channel list.");
  const kept = [lines[0]!];
  let entry: string[] = [],
    awaitingUrl = false,
    needsHeaders = false,
    count = 0,
    headers = 0;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    if (/^#EXT-X-/i.test(line)) fail("Import a channel list, not an HLS stream manifest.");
    if (
      /^#(?:EXTVLCOPT|KODIPROP|EXTHTTP|WEBPROP)(?::|\s)/i.test(line) ||
      /(?:^|\s)(?:http-)?(?:user-agent|referer|referrer|cookie|authorization)\s*=/i.test(line) ||
      (!line.startsWith("#") && line.includes("|"))
    )
      needsHeaders = true;
    if (line.startsWith("#EXTINF:")) {
      if (awaitingUrl || ++count > guideLimits.channels)
        fail("Use at most 5000 channels, each with one EXTINF and URL.");
      awaitingUrl = true;
    }
    if (line.startsWith("#")) {
      entry.push(line);
      continue;
    }
    if (!awaitingUrl) fail("Each channel needs an EXTINF and URL.");
    if (needsHeaders) headers++;
    else kept.push(...entry, guideUrl(line, base));
    entry = [];
    awaitingUrl = false;
    needsHeaders = false;
  }
  if (awaitingUrl || !count) fail("The channel list is empty or incomplete.");
  if (headers === count)
    fail(
      "Every channel in this list needs custom headers or DRM, which Couch doesn't support. Try another list.",
    );
  const parsed = parseChannelPlaylist(kept).entries;
  if (parsed.length !== count - headers) fail("Some M3U attributes are invalid.");
  const ids = new Set<string>();
  const channels = parsed.flatMap((channel) => {
    const tvgId = guideIdentifier(channel.attributes?.["tvg-id"]);
    if (ids.has(tvgId)) return [];
    ids.add(tvgId);
    if (["true", "1"].includes(channel.attributes?.radio?.toLowerCase() ?? ""))
      fail("Import television channels here. Use Radio for radio playlists.");
    const logoUrl = channel.attributes?.["tvg-logo"]
      ? guideUrl(channel.attributes?.["tvg-logo"], base)
      : null;
    return [
      {
        id: guideId(sourceId, tvgId),
        sourceId,
        tvgId,
        name: guideText(channel.title || channel.attributes?.["tvg-name"], 200),
        group: guideText(channel.attributes?.["group-title"], 200, true),
        hasLogo: !!logoUrl,
        logoUrl,
        streamUrl: guideUrl(channel.url, base),
      },
    ];
  });
  return { channels, skipped: { headers, duplicates: parsed.length - channels.length } };
}

// XMLTV permits reduced precision and named zones. This supported subset requires
// minute precision and a numeric offset, Z/UTC/GMT, or its specified UTC default.
export function xmltvTime(value: unknown): number {
  const time = typeof value === "string" ? parseXmltvTime(value) : undefined;
  return time ?? fail("XMLTV contains an invalid calendar time or timezone offset.");
}

export function parseGuidePrograms(
  text: string,
  channels: Pick<PrivateChannel, "id" | "tvgId">[],
  options: { partial?: boolean; base?: string } = {},
): GuideProgram[] {
  const mapping = new Map(channels.map((channel) => [channel.tvgId, channel.id]));
  let guide: ReturnType<typeof parseXmltv>;
  try {
    guide = parseXmltv(text, {
      baseUrl: options.base,
      channelIds: new Set(mapping.keys()),
      maxBytes: guideLimits.xmlBytes,
      maxChannels: guideLimits.channels,
      maxProgrammes: guideLimits.programs,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The XMLTV guide is not valid XML.";
    if (/DOCTYPE and ENTITY/i.test(message))
      fail("XMLTV DTD and entity declarations are unsupported.");
    fail(message);
  }
  const defined = new Set(guide!.channels.map((channel) => channel.id));
  if (!options.partial && channels.some((channel) => !defined.has(channel.tvgId)))
    fail("Each M3U tvg-id must match an XMLTV channel id exactly.");
  const ids = new Set<string>();
  return guide!.programmes.flatMap((row) => {
    const channelId = row.channelId ? mapping.get(row.channelId) : undefined;
    if (!channelId || row.start === undefined || row.end === undefined) return [];
    const id = guideId(channelId, String(row.start));
    if (ids.has(id)) fail("XMLTV repeats a program start for the same channel.");
    ids.add(id);
    const categories = row.categories ? radioLabels([...row.categories]) : [];
    const artworkUrl = row.images?.[0]?.url;
    return [
      {
        id,
        channelId,
        start: row.start,
        end: row.end,
        title: row.title,
        description: row.description ?? "",
        ...(categories.length ? { categories } : {}),
        ...(artworkUrl ? { artworkUrl } : {}),
      },
    ];
  });
}
