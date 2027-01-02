import { playsVp9 as probeVp9 } from "@avoid.quest/media/video";

import { buildKey, loadedBuild } from "../../shared/build";
import type { DeviceSharing } from "../../shared/device-sharing";
import { thisTab } from "../api/client";
import { deviceId } from "./device-id";
import { couchApp } from "./native-context";
import { isTvPresentation } from "./presentation";

const playsVp9 = () => {
  const video = document.createElement("video");
  return probeVp9((type) => video.canPlayType(type));
};

export function socketUrl(
  origin: string,
  token: string,
  sharing: DeviceSharing
) {
  const url = new URL("/api/ws", origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  url.searchParams.set("device", deviceId());
  for (const capability of ["audio", "video"] as const)
    if (sharing[capability]) url.searchParams.set(capability, "1");
  url.searchParams.set("tab", thisTab);
  url.searchParams.set("edits", "1");
  if (playsVp9()) url.searchParams.set("vp9", "1");
  if (couchApp?.update) url.searchParams.set("updates", "1");
  if (isTvPresentation()) url.searchParams.set("tv", "1");
  const asset = buildKey(loadedBuild);
  if (asset) url.searchParams.set("build", asset);
  return url;
}

export const uploadUrls =
  (origin: string, token: string) =>
  (sourceId: string, key: string, uploadId?: string) => {
    const upload = new URL("/api/live/upload", origin);
    upload.protocol = upload.protocol === "https:" ? "wss:" : "ws:";
    upload.searchParams.set("sourceId", sourceId);
    upload.searchParams.set("token", token);
    upload.searchParams.set("key", key);
    if (uploadId) upload.searchParams.set("uploadId", uploadId);
    return upload.href;
  };
