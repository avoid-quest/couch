import { audioExtensions } from "./media";
import { oneOf } from "./one-of";
import type { PlayerState, QueueEntry } from "./protocol";
import { providerForUrl, type ProviderId } from "./providers";

export const isVideoQuality = oneOf(["auto", "best", "1080p", "720p", "480p"]);

const soundOnly: ProviderId[] = [
  "bandcamp",
  "soundcloud",
  "mixcloud",
  "spotify",
  "archives",
];

export function supportsWebVideoQuality(source: string) {
  try {
    const url = new URL(source.trim());
    const extension = decodeURIComponent(url.pathname)
      .split(".")
      .at(-1)!
      .toLowerCase();
    const provider = providerForUrl(url.href);
    return (
      !(provider && soundOnly.includes(provider)) &&
      !["bandcamp.com", "soundcloud.com"].some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
      ) &&
      !audioExtensions.has(extension) &&
      !["oga", "mka"].includes(extension)
    );
  } catch {
    return true;
  }
}

export function supportsCurrentVideoQuality(
  entry: QueueEntry | undefined,
  player: Pick<
    PlayerState,
    "playbackId" | "status" | "buffering" | "seekable" | "tracks"
  >
) {
  return (
    !!entry &&
    entry.source.startsWith("web:") &&
    entry.kind !== "radio" &&
    supportsWebVideoQuality(entry.source.slice(4)) &&
    !!player.playbackId &&
    (["playing", "paused"].includes(player.status) ||
      (player.status === "loading" && player.buffering === true)) &&
    (entry.endless === true || player.seekable) &&
    (!player.tracks?.length ||
      player.tracks.some((track) => track.kind === "video"))
  );
}
