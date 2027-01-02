import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { ignore } from "@/ignore";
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
  const sharing = source ? sharingLabel(sharedWhat(source), where) : null;
  const pair = administrator && remoteControlEnabled;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app's icon in the menu bar shows this.
  useEffect(() => {
    const status: TrayStatus = {
      couch,
      connection,
      network: remoteControlEnabled,
      sharing,
      pair,
    };
    void couchApp?.trayStatus?.(status).catch(ignore);
  }, [couch, connection, remoteControlEnabled, sharing, pair]);
  const act = useEffectEvent((action: TrayAction) => {
    if (action === "stop-sharing") {
      endLive().catch((reason: unknown) =>
        failed("Couldn't stop sharing", reason)
      );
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
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app's icon in the menu bar has actions.
  useEffect(() => couchApp?.onTrayAction?.((action) => act(action)), []);
}
