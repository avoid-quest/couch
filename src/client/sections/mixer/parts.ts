import { deviceId } from "@/session/device-id";
import { deviceLabel } from "@/session/play-ways";
import { thisDevice } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import type { Row } from "@/session/where-it-plays";
import type { Action } from "../../../shared/protocol";

export type MixerProps = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
};

export const rowName = (row: Row) => deviceLabel(row.device, deviceId(), thisDevice());
/** What its DeviceName says. */
export const nameOf = (row: Row) => ({
  id: row.device.id,
  tv: row.device.tv,
  name: rowName(row),
  status: row.status,
  failed: row.failed,
});

/** The list of devices, the Sound page, or a device's own page and where its name was pressed. */
export type View = "devices" | "sound" | { device: string; from: "devices" | "sound" };
export const parentOf = (view: View): View => (typeof view === "object" ? view.from : "devices");

/** A line that leads to another page of the mixer. */
export const pageLine =
  "h-auto min-h-11 w-full justify-start gap-3 rounded-md px-1 text-left text-body font-normal";
