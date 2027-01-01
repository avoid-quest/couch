import type { CollectionLink, MediaCollection, CoverSizes } from "./media";
import type { PlaybackActor, PlaybackCollection } from "./protocol";
import type { VideoQuality } from "./providers";

export const continueShown = 13;
export const continueFrom = 60;
export type HistorySelection = {
  collection: MediaCollection;
  quality?: VideoQuality;
};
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
  url?: string;
};
