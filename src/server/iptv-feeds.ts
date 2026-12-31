import { parseXmltv } from "@avoid.quest/sources/iptv";
import { fetchWithValidatedRedirectResult, parseM3u } from "@avoid.quest/sources";
import { createHash } from "node:crypto";
import type { GuideChannel, GuideProgram } from "../shared/iptv";
import { radioLabels } from "../shared/radio";
import { readProviderBytes, retryAfter } from "./providers/http";
import { StatusError } from "./messages";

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
export class GuideError extends StatusError {
  constructor(
    message: string,
    status = 400,
    readonly retryMs?: number,
  ) {
    super(message, status);
  }
}
const fail = (message: string): never => {
  throw new GuideError(message);
};
const guideId = (...parts: string[]) =>
  createHash("sha256")
    .update(JSON.stringify(["couch:iptv:v1", ...parts]))
    .digest("hex");
export function guideText(value: unknown, max: number, optional = false): string {
  if (value === undefined && optional) return "";
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) ||
    (!optional && !value.trim())
  )
    fail("Couch can't read this guide: some of its texts are missing or too long.");
  return (value as string).trim();
}
function guideIdentifier(value: unknown): string {
  guideText(value, 200);
  return value as string; // IDs match exactly; only display text is trimmed.
}
export function guideUrl(value: unknown, base?: string): string {
  // With a base it comes from a list that was read: the person's own link is fine.
  const refuse = () =>
    fail(
      base
        ? "This list has a channel or guide whose link Couch can't open. It must start with http:// or https://, without a name or password in it."
        : "Enter a link that starts with http:// or https://, without a name or password in it.",
    );
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 4096 ||
    /[\u0000-\u0020\u007f\\|]/.test(value) ||
    (!base && !/^https?:\/\//i.test(value))
  )
    refuse();
  try {
    const url = new URL(value as string, base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error();
    url.hash = "";
    return url.href;
  } catch {
    return refuse();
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
    new GuideError("This is too big for Couch.", 413),
    new GuideError("This is empty."),
  );
}

export async function guideFetch(
  url: string,
  maximum: number,
  request: typeof fetch,
  signal: AbortSignal,
  origin?: string,
) {
  const result = await fetchWithValidatedRedirectResult({
    url,
    maxRedirects: 3,
    invalidUrlReason: "invalid-url",
    init: { signal, headers: { "User-Agent": "Couch/0.1" } },
    validateUrl: (next) => {
      const checked = guideUrl(next);
      if (origin && new URL(checked).origin !== origin)
        fail("The guide is on another website. Enter its link yourself.");
      return { ok: true, url: checked };
    },
    fetchImpl: async (next, init) => {
      signal.throwIfAborted();
      const response = await request(next, init);
      if ([301, 302, 303, 307, 308].includes(response.status))
        try {
          // The raw Location, before URL parsing normalizes it.
          guideUrl(response.headers.get("location"), next);
        } catch (error) {
          await response.body?.cancel();
          throw error;
        }
      return response;
    },
  });
  if (!result.ok)
    throw result.failure.reason === "too-many-redirects"
      ? new GuideError("This link leads nowhere. Check it.", 502)
      : new GuideError(
          "Enter a link that starts with http:// or https://, without a name or password in it.",
        );
  const { response, resolvedUrl } = result;
  if (!response.ok) {
    await response.body?.cancel();
    console.warn(
      `${new Date().toISOString()} list host=${new URL(resolvedUrl).host} answered ${response.status}`,
    );
    throw new GuideError(
      "The website didn't send this. Check its link.",
      502,
      retryAfter(response.headers.get("retry-after"), Date.now()),
    );
  }
  return { url: resolvedUrl, bytes: await boundedBytes(response, maximum, signal) };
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
  if (Buffer.byteLength(text) > guideLimits.playlistBytes)
    fail("This list is too big (over 2 MB).");
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim());
  if (!/^#EXTM3U(?:\s|$)/.test(lines[0] ?? ""))
    fail("This isn't a channel list. Enter the link of an M3U list.");
  const kept = [lines[0]!];
  let entry: string[] = [],
    awaitingUrl = false,
    needsHeaders = false,
    count = 0,
    headers = 0;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    if (/^#EXT-X-/i.test(line))
      fail("This is one channel, not a list. Enter the link of an M3U list.");
    if (
      /^#(?:EXTVLCOPT|KODIPROP|EXTHTTP|WEBPROP)(?::|\s)/i.test(line) ||
      /(?:^|\s)(?:http-)?(?:user-agent|referer|referrer|cookie|authorization)\s*=/i.test(line) ||
      (!line.startsWith("#") && line.includes("|"))
    )
      needsHeaders = true;
    if (line.startsWith("#EXTINF:")) {
      if (awaitingUrl || ++count > guideLimits.channels)
        fail("This list is too long (over 5000 channels), or some channels have no link.");
      awaitingUrl = true;
    }
    if (line.startsWith("#")) {
      entry.push(line);
      continue;
    }
    if (!awaitingUrl) fail("Some channels in this list have no name or link.");
    if (needsHeaders) headers++;
    else kept.push(...entry, guideUrl(line, base));
    entry = [];
    awaitingUrl = false;
    needsHeaders = false;
  }
  if (awaitingUrl || !count) fail("This list is empty or incomplete.");
  if (headers === count)
    fail("Every channel in this list is protected in a way Couch can't play. Try another list.");
  const parsed = parseChannelPlaylist(kept).entries;
  if (parsed.length !== count - headers) fail("Couch can't read some channels in this list.");
  const ids = new Set<string>();
  const channels = parsed.flatMap((channel) => {
    const tvgId = guideIdentifier(channel.attributes?.["tvg-id"]);
    if (ids.has(tvgId)) return [];
    ids.add(tvgId);
    if (["true", "1"].includes(channel.attributes?.radio?.toLowerCase() ?? ""))
      fail("These are radio stations. Add them under Radio.");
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

// Kit's parser names the cause in XMLTV's own terms.
const guideProblem = (cause: string) => {
  if (/exceeds/.test(cause)) return "This guide is too big for Couch.";
  if (/calendar time|timezone/.test(cause))
    return "Couch can't read this guide: one of its times is wrong.";
  if (/stop time/.test(cause))
    return "Couch can't read this guide: a programme ends before it starts, or lasts over seven days.";
  if (/unique/.test(cause)) return "Couch can't read this guide: two channels have the same id.";
  if (/text fields/.test(cause))
    return "Couch can't read this guide: some of its texts are missing or too long.";
  if (/DOCTYPE/.test(cause)) return "Couch can't read this guide: it may not have a DOCTYPE.";
  return "Couch can't read this guide. It must be XMLTV.";
};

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
    const cause = error instanceof Error ? error.message : String(error);
    console.warn(`${new Date().toISOString()} guide unreadable: ${cause}`);
    fail(guideProblem(cause));
  }
  const defined = new Set(guide!.channels.map((channel) => channel.id));
  if (!options.partial && channels.some((channel) => !defined.has(channel.tvgId)))
    fail(
      "Some of these channels are missing in the guide. Each tvg-id in the list must match an id in the guide.",
    );
  const ids = new Set<string>();
  return guide!.programmes.flatMap((row) => {
    const channelId = row.channelId ? mapping.get(row.channelId) : undefined;
    if (!channelId || row.start === undefined || row.end === undefined) return [];
    const id = guideId(channelId, String(row.start));
    if (ids.has(id))
      fail("Couch can't read this guide: two programmes start at once on one channel.");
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
