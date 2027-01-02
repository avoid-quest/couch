import type { ConnectionStatus } from "./session";

export const linkedCodeAfter = (code: string, status: ConnectionStatus) =>
  status === "connected" ? "" : code;
export const pairingCodeFromHash = (hash: string) =>
  /^#pair=(?<code>\d{6})$/u.exec(hash)?.groups?.code ?? "";
