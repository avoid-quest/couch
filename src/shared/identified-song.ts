import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { namesItsSong } from "@avoid.quest/sources";

import type { PlaybackActor, QueueEntry } from "./protocol";
import { providerForUrl } from "./providers";

export type HeardIn = {
  title: string;
  programme?: string;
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

export const canIdentify = (entry: QueueEntry) =>
  !namesItsSong({
    source: providerForUrl(entry.source.replace(/^web:/u, "")),
    creator: entry.creator && { name: entry.creator.title },
    durationSec: entry.duration,
  });
