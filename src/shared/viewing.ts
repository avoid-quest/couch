import type { CollectionLink, MediaCollection, CoverSizes } from "./media";
import type { VideoQuality } from "./providers";
import type { PlaybackActor, PlaybackCollection } from "./protocol";

/** The most Home's Continue shows: the item that leads Home, then its shelf of 12. */
export const continueShown = 13;
/** Where Continue begins, in seconds: what somebody left in its first minute was skipped, and starts again as well. */
export const continueFrom = 60;
export type HistorySelection = { collection: MediaCollection; quality?: VideoQuality };
export type WatchingProfile = { id: string; name: string; personName?: string };
type ViewingProgress = {
  position: number;
  duration: number | null;
  watched: boolean;
  lastPlayedAt: number | null;
};
export type HistoryItem = ViewingProgress & {
  creator?: CollectionLink;
  collection?: PlaybackCollection;
  subtitle?: string;
  description?: string;
  playedBy?: PlaybackActor;
  mediaId: string;
  title: string;
  queueEntryId?: string;
  playable?: boolean;
  thumbnail?: string;
  images?: CoverSizes;
  sourceLabel?: string;
  /** Public provider page for exact catalogue matching; never a resolved media URL. */ url?: string;
};
