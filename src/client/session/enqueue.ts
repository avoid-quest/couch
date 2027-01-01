import { createId } from "./session";
import type { PlayOutput } from "../../shared/play-on";
import type { Action } from "../../shared/protocol";
import {
  providerShape,
  type ProviderItem,
  type VideoQuality,
} from "../../shared/providers";
import type { RadioStation } from "../../shared/radio";

type How = { on?: PlayOutput[]; placement?: "next" };

export const providerAction = (
  item: ProviderItem,
  playNow: boolean,
  { on, placement }: How,
  quality: VideoQuality
): Action => ({
  type: "enqueueProvider",
  provider: item.provider,
  url: item.url,
  shape: providerShape(item),
  title: item.title,
  thumbnail: item.thumbnail,
  ...(item.collection ? { collection: item.collection } : {}),
  ...(["bandcamp", "soundcloud"].includes(item.provider) ? {} : { quality }),
  playNow,
  outputs: on,
  placement,
});
export const radioAction = (
  station: RadioStation,
  playNow: boolean,
  { on, placement }: How
): Action => {
  const how = { playNow, outputs: on, placement };
  return station.sourceId
    ? {
        type: "enqueueRadio",
        stationId: station.id,
        entryId: createId(),
        ...how,
      }
    : {
        type: "enqueue",
        entry: {
          id: createId(),
          title: station.name,
          source: station.url,
          kind: "radio",
        },
        ...how,
      };
};
