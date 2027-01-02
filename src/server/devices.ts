import { randomInt } from "node:crypto";

import { Predicate } from "effect";

import {
  normalizeDeviceName,
  type Device,
  type DeviceIdentity,
} from "../shared/devices";
import { messageOf } from "../shared/message-of";
import { ADMIN_ONLY, StatusError } from "./messages";
import { readProviderBytes } from "./providers/http";
import type { Store } from "./store";

export class ControllerError extends StatusError {
  override name = "ControllerError";
}

export function deviceName(value: unknown) {
  try {
    return normalizeDeviceName(value);
  } catch (error) {
    throw new ControllerError(messageOf(error), 400, { cause: error });
  }
}

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const failure = (error: unknown, fallback: string) =>
  error instanceof ControllerError
    ? json({ error: error.message }, error.status)
    : json({ error: fallback }, 500);

export const errorAnswer = (error: unknown, fallback: string, status = 500) =>
  json(
    { error: error instanceof Error ? error.message : fallback },
    error instanceof ControllerError ? error.status : status
  );

export function requireAdministrator(identity: () => DeviceIdentity | null) {
  const caller = identity();
  if (!caller) throw new ControllerError("Pair this device first.", 401);
  if (caller.authority === "controller")
    throw new ControllerError(ADMIN_ONLY, 403);
  return caller;
}
const methods = (allow: string) =>
  new Response(null, {
    status: 405,
    headers: { Allow: allow, "Cache-Control": "no-store" },
  });

export async function settingFields(
  request: Request,
  fields: string[],
  maxBytes = 8192
) {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new ControllerError("Send a JSON object.", 415);
  if (Number(request.headers.get("Content-Length")) > maxBytes)
    throw new ControllerError("The request is too large.", 413);
  const bytes = await readProviderBytes(
    new Response(request.body),
    maxBytes,
    new AbortController().signal,
    new ControllerError("The request is too large.", 413),
    new ControllerError("Send a JSON object.")
  ).catch((error: unknown) => {
    throw error instanceof ControllerError
      ? error
      : new ControllerError("Couldn't read the request.", 400, {
          cause: error,
        });
  });
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(bytes).toString());
  } catch {
    throw new ControllerError("Invalid JSON body.");
  }
  if (
    !Predicate.isObject(value) ||
    Object.keys(value).length !== fields.length ||
    !fields.every((field) => field in value)
  )
    throw new ControllerError(`Send only ${fields.join(" and ")}.`);
  return value;
}

export async function settingField(
  request: Request,
  field: string,
  maxBytes?: number
) {
  const fields = await settingFields(request, [field], maxBytes);
  return fields[field];
}
type Services = {
  store: Store;
  onChange: (device?: Device) => void;
  onRevoke?: (id: string, name?: string) => void | Promise<void>;
};
type Caller = () => DeviceIdentity;

function createAdminClaims({ store, onChange }: Services, recovery?: string) {
  if (recovery !== undefined && !/^[a-f\d]{32,256}$/iu.test(recovery))
    throw new ControllerError("Check the admin code.");
  if (recovery) store.createControllerClaim(recovery, true);
  let setup: { code: string; expiresAt: number } | null = null;
  let claimWindow = Date.now();
  let claimAttempts = 0;

  function showCode(caller: DeviceIdentity) {
    if (caller.authority !== "host")
      throw new ControllerError(
        "Only the computer that runs Couch shows this code.",
        403
      );
    if (store.administratorExists())
      throw new ControllerError("This Couch already has an admin.", 409);
    if (!setup || setup.expiresAt <= Date.now()) {
      const code = String(randomInt(1_000_000_000, 10_000_000_000));
      const { expiresAt } = store.createControllerClaim(code, false);
      setup = { code, expiresAt };
    }
    return json(setup);
  }

  async function claim(
    request: Request,
    caller: DeviceIdentity,
    requireIdentity: Caller
  ) {
    if (caller.authority === "host")
      throw new ControllerError("Become admin from a paired device.");
    if (Date.now() - claimWindow >= 60_000) {
      claimWindow = Date.now();
      claimAttempts = 0;
    }
    if (++claimAttempts > 20)
      throw new ControllerError("Too many tries. Try again in a minute.", 429);
    const code = await settingField(request, "code");
    const current = requireIdentity();
    if (!current.device || current.authority !== "controller")
      throw new ControllerError("This device is already an admin.", 409);
    if (
      typeof code !== "string" ||
      !/^(?:\d{10}|[a-f\d]{32,256})$/iu.test(code)
    )
      throw new ControllerError(
        "That code is wrong or too old. Enter the one Couch shows now.",
        401
      );
    const device = store.consumeControllerClaim(current.device.id, code);
    onChange();
    return json({ device });
  }

  return {
    isOpen: () => {
      if (!store.administratorExists()) return true;
      const claimed = recovery ? store.controllerClaim(recovery) : null;
      return !!claimed && !claimed.consumed && claimed.expiresAt > Date.now();
    },
    async answer(
      request: Request,
      path: string,
      caller: DeviceIdentity,
      requireIdentity: Caller
    ): Promise<Response | undefined> {
      if (path === "/api/devices/claim-code")
        return request.method === "GET" ? showCode(caller) : methods("GET");
      if (path === "/api/devices/claim")
        return request.method === "POST"
          ? claim(request, caller, requireIdentity)
          : methods("POST");
    },
  };
}

async function changeDevice(
  { store, onChange, onRevoke }: Services,
  request: Request,
  { id, field }: { id: string; field?: string },
  requireIdentity: Caller
) {
  const authorize = () => {
    const current = requireIdentity();
    if (field !== "name") requireAdministrator(requireIdentity);
    else if (current.device?.id !== id)
      throw new ControllerError("Change this name on that device.", 403);
  };
  authorize();
  if (!field) {
    if (request.method !== "DELETE") return methods("DELETE");
    const name = store.devices().find((device) => device.id === id)?.name;
    store.revokeDevice(id);
    await onRevoke?.(id, name);
    onChange();
    return json({ ok: true });
  }
  if (request.method !== "POST") return methods("POST");
  const value = await settingField(request, field);
  authorize();
  const device =
    field === "name"
      ? store.renameDevice(id, value)
      : store.setDeviceRole(id, value);
  onChange(device);
  return json({ device });
}

async function answerInstallation(
  { store, onChange }: Services,
  request: Request,
  path: string,
  administrator: () => void
): Promise<Response | undefined> {
  if (path === "/api/settings/setup") {
    if (request.method !== "POST") return methods("POST");
    administrator();
    const expected = await settingField(request, "step");
    administrator();
    const step = store.advanceSetup(expected);
    onChange();
    return json({ step });
  }
  if (path === "/api/settings") {
    if (request.method === "GET")
      return json({ name: store.installationName() });
    if (request.method !== "POST") return methods("GET, POST");
    administrator();
    const name = await settingField(request, "name");
    administrator();
    const saved = store.renameInstallation(name);
    onChange();
    return json({ name: saved });
  }
}

export function createDevices({
  recoveryCode,
  pairingCode,
  ...services
}: Services & { recoveryCode?: string; pairingCode?: string }) {
  const { store } = services;
  const claims = createAdminClaims(services, recoveryCode);
  return {
    claimAvailable: claims.isOpen,
    async handle(
      request: Request,
      identity: () => DeviceIdentity | null
    ): Promise<Response> {
      const requireIdentity = () => {
        const caller = identity();
        if (!caller) throw new ControllerError("Pair this device first.", 401);
        return caller;
      };
      const administrator = () => requireAdministrator(identity);
      try {
        const caller = requireIdentity();
        const path = new URL(request.url).pathname;
        if (path === "/api/devices/me")
          return request.method === "GET"
            ? json({ ...caller, claimAvailable: claims.isOpen() })
            : methods("GET");
        if (path === "/api/devices")
          return request.method === "GET"
            ? json({ devices: store.devices() })
            : methods("GET");
        if (path === "/api/devices/pairing-code") {
          if (request.method !== "GET") return methods("GET");
          administrator();
          if (!pairingCode)
            throw new ControllerError(
              "Pairing isn't possible right now. Try again.",
              503
            );
          return json({ code: pairingCode });
        }
        const { id, field } =
          /^\/api\/devices\/(?<id>[\w-]{1,80})(?:\/(?<field>name|role))?$/u.exec(
            path
          )?.groups ?? {};
        if (id && !["claim", "claim-code"].includes(id))
          return await changeDevice(
            services,
            request,
            { id, field },
            requireIdentity
          );
        return (
          (await claims.answer(request, path, caller, requireIdentity)) ??
          (await answerInstallation(services, request, path, administrator)) ??
          json({ error: "Not found." }, 404)
        );
      } catch (error) {
        return failure(error, "Couldn't update devices. Try again.");
      }
    },
  };
}
