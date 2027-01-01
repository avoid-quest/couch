import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { useSettingsScope } from "@/sections/settings/settings-scope";
import { sharedWhat, viewersOf } from "@/sections/share/share";
import { couchApp } from "@/session/native-context";
import { useSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";

import {
  trayLabelLength,
  type TrayAction,
  type TrayStatus,
} from "../../../shared/app-bridge";
import { settingsPages } from "../../../shared/settings-pages";

const sharingLabel = (what: string, where: string[]) => {
  let shown = where.length;
  const label = () =>
    `Sharing ${what}${shown ? ` on ${where.slice(0, shown).join(", ")}` : ""}${shown < where.length ? ` and ${where.length - shown} more` : ""}`;
  while (shown > 1 && label().length > trayLabelLength) shown--;
  return label();
};

export function useTrayStatus(connection: string) {
  const { state, localLiveSourceId, remoteControlEnabled, endLive } =
    useSessionGate();
  const { couch, administrator } = useSettingsScope();
  const router = useRouter();
  const source = state?.liveSources?.find(
    (item) => item.id === localLiveSourceId
  );
  const where = source
    ? viewersOf(state, source.id).map((viewer) => viewer.device.name)
    : [];
  const status: TrayStatus = {
    couch,
    connection,
    network: remoteControlEnabled,
    sharing: source ? sharingLabel(sharedWhat(source), where) : null,
    pair: administrator && remoteControlEnabled,
  };
  const key = JSON.stringify(status);
  useEffect(() => {
    void couchApp?.trayStatus?.(status).catch(() => {});
  }, [key]);
  const act = useEffectEvent((action: TrayAction) => {
    if (action === "stop-sharing") {
      endLive().catch((reason) => failed("Couldn't stop sharing", reason));
      return;
    }
    if (action === "pair")
      void router.navigate({
        to: settingsPages.devices.path,
        search: { pair: true },
      });
    else
      void router.navigate({
        to: action === "updates" ? settingsPages.updates.path : "/settings",
      });
  });
  useEffect(() => couchApp?.onTrayAction?.(act), []);
}
