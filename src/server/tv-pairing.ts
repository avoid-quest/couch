import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import { defaultDeviceName, isDeviceId } from "../shared/devices";
import { ControllerError, deviceName } from "./devices";
import type { Store } from "./store";

export const TV_PAIRING_TTL = 10 * 60_000;

type Pending = {
  code: string;
  secret: string;
  id: string;
  name: string;
  expiresAt: number;
  token?: string;
};

export function createTvPairing(store: Store, onPaired: () => void) {
  const pending = new Map<string, Pending>();
  let window = Date.now(),
    attempts = 0;
  const find = (code: unknown) => {
    const request = typeof code === "string" ? pending.get(code) : undefined;
    if (request && request.expiresAt > Date.now()) return request;
    if (request) pending.delete(request.code);
    throw new ControllerError(
      "This code expired. Use the one the TV shows now.",
      404
    );
  };
  return {
    request(id: unknown, name: unknown) {
      if (Date.now() - window >= 60_000) {
        window = Date.now();
        attempts = 0;
      }
      if (++attempts > 20)
        throw new ControllerError(
          "Too many tries. Try again in a minute.",
          429
        );
      if (!isDeviceId(id))
        throw new ControllerError(
          "Update Couch on this device, then pair again."
        );
      if (store.device(id))
        throw new ControllerError("This device is already paired.", 409);
      const label =
        name === undefined || name === ""
          ? defaultDeviceName(id)
          : deviceName(name);
      for (const [code, request] of pending)
        if (request.expiresAt <= Date.now()) pending.delete(code);
      let code: string;
      do code = String(randomInt(100000, 1000000));
      while (pending.has(code));
      const request = {
        code,
        secret: randomBytes(32).toString("base64url"),
        id,
        name: label,
        expiresAt: Date.now() + TV_PAIRING_TTL,
      };
      pending.set(code, request);
      return { code, secret: request.secret, expiresAt: request.expiresAt };
    },
    collect(code: unknown, secret: unknown) {
      const request = find(code);
      if (
        typeof secret !== "string" ||
        secret.length !== request.secret.length ||
        !timingSafeEqual(Buffer.from(secret), Buffer.from(request.secret))
      )
        throw new ControllerError("This code is another device's.", 401);
      if (!request.token) return { waiting: true };
      pending.delete(request.code);
      return {
        token: request.token,
        device: store.deviceForToken(request.token),
        installationId: store.installationId(),
      };
    },
    describe: (code: unknown) => ({ name: find(code).name }),
    approve(code: unknown) {
      const request = find(code);
      if (request.token || store.device(request.id))
        throw new ControllerError(`${request.name} is already paired.`, 409);
      request.token = store.pair(request.id, request.name);
      request.expiresAt = Math.max(request.expiresAt, Date.now() + 60_000);
      onPaired();
      return { device: store.deviceForToken(request.token) };
    },
  };
}
