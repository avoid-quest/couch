import type { ConnectionStatus } from "./session";

export const linkedCodeAfter = (code: string, status: ConnectionStatus) =>
  status === "connected" ? "" : code;
export const pairingCodeFromHash = (hash: string) =>
  /^#pair=(\d{6})$/.exec(hash)?.[1] ?? "";
