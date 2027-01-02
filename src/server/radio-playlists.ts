import { createHash } from "node:crypto";

import type { RadioStation } from "../shared/radio";
import {
  GuideError,
  guideFetch,
  guideLimits,
  guideUrl,
  needsSettings,
  parseChannelPlaylist,
  playlistLines,
} from "./iptv-feeds";

const maxStations = 5_000;

export function radioHttpUrl(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    !/^https?:\/\//iu.test(value) ||
    /[\u0000-\u0020\u007f\\|]/u.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    return !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function radioId(value: string): string {
  const hash = createHash("sha256")
    .update(`couch:radio:${value}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function resolveUrl(value: string, base: string): string {
  let url: string | null = null;
  try {
    url = radioHttpUrl(new URL(value, base).href);
  } catch {}
  if (!url || /[\u0000-\u0020\u007f\\|]/u.test(value))
    throw new Error("Some stations in this list have links Couch can't open.");
  return url;
}

function resolvedLines(given: string[], url: string) {
  const lines = [...given];
  let count = 0;
  let needsUrl = false;
  for (const [index, line] of lines.entries()) {
    if (!line) continue;
    if (/^#EXT-X-/iu.test(line))
      throw new Error(
        "This is one station, not a list. Paste its link into Search to play it."
      );
    if (needsSettings(line))
      throw new Error(
        "Some stations in this list need settings Couch doesn't have yet."
      );
    if (line.startsWith("#EXTINF:")) {
      if (needsUrl) throw new Error("Some stations in this list have no link.");
      if (++count > maxStations)
        throw new Error(
          `This list is too long (over ${maxStations} stations).`
        );
      needsUrl = true;
    } else if (!line.startsWith("#")) {
      if (!needsUrl)
        throw new Error("Some stations in this list have no name or link.");
      lines[index] = resolveUrl(line, url);
      needsUrl = false;
    }
  }
  if (needsUrl) throw new Error("Some stations in this list have no link.");
  return { lines, count };
}

const isLabel = (text: string) =>
  text.length <= 200 && !/[\u0000-\u001f\u007f]/u.test(text);

function logoOf(link: string | undefined, url: string) {
  if (!link) return {};
  try {
    return { logoUrl: resolveUrl(link, url) };
  } catch {
    return {};
  }
}

function stationOf(
  {
    title,
    url: link,
    attributes = {},
  }: ReturnType<typeof parseChannelPlaylist>["entries"][number],
  sourceId: string,
  url: string
): RadioStation {
  const name = (title || attributes["tvg-name"] || "").trim();
  if (!name || !isLabel(name))
    throw new Error("Some station names in this list are missing or too long.");
  const streamUrl = resolveUrl(link, url);
  const tvgId = attributes["tvg-id"];
  const groupTitle = attributes["group-title"]?.trim();
  if (![tvgId ?? "", groupTitle ?? ""].every(isLabel))
    throw new Error(
      "Playlist station IDs and group names must be at most 200 characters."
    );
  const identity = tvgId?.trim() ? `tvg:${tvgId.trim()}` : `url:${streamUrl}`;
  return {
    id: radioId(`${sourceId}\0${identity}`),
    sourceId,
    name,
    url: streamUrl,
    homepage: null,
    countryCode: "",
    codec: "",
    bitrate: 0,
    ...(tvgId ? { tvgId } : {}),
    ...(groupTitle ? { groupTitle } : {}),
    ...logoOf(attributes["tvg-logo"], url),
  };
}

function parseStations(text: string, sourceId: string, url: string) {
  const given = playlistLines(text);
  if (!/^#EXTM3U(?:\s|$)/u.test(given[0] ?? ""))
    throw new Error(
      "This isn't a list of stations. Enter the link of an M3U list."
    );
  const { lines, count } = resolvedLines(given, url);
  const { entries, tvgUrl } = parseChannelPlaylist(lines);
  if (entries.length !== count)
    throw new Error(
      "Couch can't read the names of some stations in this list."
    );
  const stations = new Map<string, RadioStation>();
  for (const entry of entries) {
    if (["false", "0"].includes(entry.attributes?.radio?.toLowerCase() ?? ""))
      continue;
    const station = stationOf(entry, sourceId, url);
    if (!stations.has(station.id)) stations.set(station.id, station);
  }
  return { stations: [...stations.values()], advertised: tvgUrl };
}

export async function readRadioSource(
  url: string,
  sourceId: string,
  request: typeof globalThis.fetch,
  signal: AbortSignal
) {
  const response = await guideFetch(
    url,
    guideLimits.playlistBytes,
    request,
    signal
  ).catch((error: unknown) => {
    if (error instanceof GuideError) throw error;
    throw new Error("The website didn't answer. Check its link.", {
      cause: error,
    });
  });
  const text = Buffer.from(response.bytes).toString("utf8");
  const { stations, advertised } = parseStations(text, sourceId, response.url);
  let discoveredGuideUrl: string | null = null;
  if (advertised) {
    try {
      const target = guideUrl(advertised, response.url);
      if (new URL(target).origin === new URL(response.url).origin)
        discoveredGuideUrl = target;
    } catch {}
  }
  return { stations, discoveredGuideUrl };
}
