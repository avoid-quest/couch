import { namesItsSong } from "@avoid.quest/sources";
import type { PlaybackActor, QueueEntry } from "./protocol";
import { providerForUrl } from "./providers";

export type RecognizedSong = {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  url?: string;
  provider: "shazam";
};

/** What played when someone asked, as it was called then. */
export type HeardIn = {
  title: string;
  /** The show, series or list it belongs to; on air, its programme. */
  programme?: string;
  /** Its place in history and the second heard, to go back to. An endless item has neither. */
  mediaId?: string;
  position?: number;
};
export type IdentifiedSong = {
  id: string;
  track: RecognizedSong | null;
  sampledAt: number;
  heardIn: HeardIn;
  requestedBy: PlaybackActor;
};

/** Everything that plays, except a track that already says which song it is. */
export const canIdentify = (entry: QueueEntry) =>
  !namesItsSong({
    source: providerForUrl(entry.source.replace(/^web:/, "")),
    creator: entry.creator && { name: entry.creator.title },
    durationSec: entry.duration,
  });
