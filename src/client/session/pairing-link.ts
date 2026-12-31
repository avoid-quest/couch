import type { ConnectionStatus } from "./session";

/**
 * The code a link carries is for the pairing it leads to. A session that connects has no more use for it, so a device
 * that is removed or forgets its Couch later asks again; a saved pairing that is refused still needs it.
 */
export const linkedCodeAfter = (code: string, status: ConnectionStatus) =>
  status === "connected" ? "" : code;
export const pairingCodeFromHash = (hash: string) => /^#pair=(\d{6})$/.exec(hash)?.[1] ?? "";
