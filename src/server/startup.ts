import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { DeviceIdentity } from "../shared/devices";
import type { StartupState } from "../shared/startup";
import { ControllerError, json, settingField, errorAnswer } from "./devices";
import { ADMIN_ONLY } from "./messages";

const help =
  "From SSH, run sudo lightdm --show-config and inspect sudo journalctl -u 'couch-autostart@*'. Repair the couch-appliance installation or conflicting LightDM overrides, then refresh.";
const exec = promisify(execFile);
async function command(file: string, args: string[]) {
  try {
    const { stdout, stderr } = await exec(file, args, {
      env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin", LC_ALL: "C" },
      encoding: "utf8",
      timeout: 5_000,
      maxBuffer: 128 * 1024,
      killSignal: "SIGKILL",
    });
    return stdout + stderr;
  } catch (error) {
    throw new Error(`The TV startup operation failed. ${help}`, {
      cause: error,
    });
  }
}

function lightdmGroups(configuration: string) {
  const groups = new Map<string, Record<string, string>>();
  let current: Record<string, string> | undefined;
  for (const line of configuration.split("\n")) {
    if (line === "Sources:") break;
    const section = /^\s*\[(?<section>[^\]]+)\]\s*$/u.exec(line)?.groups
      ?.section;
    if (section) {
      current = {};
      groups.set(section, current);
      continue;
    }
    const { key, value = "" } =
      /^(?:[A-Z]|\d+)?\s+(?<key>[\w-]+)=(?<value>.*)$/u.exec(line)?.groups ??
      {};
    if (key && current) current[key] = value.trim();
  }
  return groups;
}

function tvSeat(groups: ReturnType<typeof lightdmGroups>) {
  const seat = { ...groups.get("Seat:*") };
  for (const [name, values] of groups) {
    if (!name.startsWith("Seat:") || name === "Seat:*") continue;
    const pattern = name
      .slice(5)
      .replace(/[.+^${}()|[\]\\]/gu, "\\$&")
      .replace(/\*/gu, ".*")
      .replace(/\?/gu, ".");
    if (new RegExp(`^${pattern}$`, "u").test("seat0"))
      Object.assign(seat, values);
  }
  return seat;
}

function startupEnabled(configuration: string): boolean {
  if (
    /^Failed to (?:load configuration from|open configuration directory) /mu.test(
      configuration
    )
  )
    throw new Error(
      `Couldn't read the complete LightDM configuration. ${help}`
    );
  const groups = lightdmGroups(configuration);
  if (!groups.size)
    throw new Error(
      `LightDM returned no readable startup configuration. ${help}`
    );
  const seat = tvSeat(groups);
  const user = seat["autologin-user"] || "";
  if (groups.get("LightDM")?.["start-default-seat"] === "false")
    throw new Error(`LightDM is configured not to start the TV seat. ${help}`);
  if (!user && seat["autologin-guest"] !== "true") return false;
  if (
    user !== "couch-tv" ||
    (seat["autologin-session"] || seat["user-session"]) !== "couch" ||
    seat["autologin-in-background"] === "true" ||
    seat["autologin-guest"] === "true"
  )
    throw new Error(
      `LightDM has a conflicting TV startup configuration. ${help}`
    );
  return true;
}

function startupBootReady(service: string, target: string, manager: string) {
  return (
    service.split("\n").includes("LoadState=loaded") &&
    /^(?:UnitFileState=)(?:enabled|indirect)$/mu.test(service) &&
    target.trim() === "graphical.target" &&
    manager.trim() === "lightdm.service"
  );
}

type Backend = {
  read: () => Promise<boolean>;
  write: (enabled: boolean) => Promise<void>;
  fullscreen: () => Promise<boolean | null>;
};
export function createStartup(
  fullscreen: Backend["fullscreen"],
  backend?: Backend
) {
  const os = backend ?? {
    read: async () => {
      const [configuration, service, target, manager] = await Promise.all([
        command("/usr/sbin/lightdm", ["--show-config"]),
        command("/usr/bin/systemctl", [
          "show",
          "lightdm.service",
          "--property=LoadState,UnitFileState",
        ]),
        command("/usr/bin/systemctl", ["get-default"]),
        command("/usr/bin/systemctl", [
          "show",
          "display-manager.service",
          "--property=Id",
          "--value",
        ]),
      ]);
      if (!startupBootReady(service, target, manager))
        throw new Error(
          "Ubuntu doesn't boot into LightDM. Over SSH, check systemctl get-default."
        );
      return startupEnabled(configuration);
    },
    write: async (enabled: boolean) => {
      await command("/usr/bin/systemctl", [
        "--no-ask-password",
        "start",
        `couch-autostart@${enabled ? "enable" : "disable"}.service`,
      ]);
    },
    fullscreen,
  };
  let pending = false;
  return {
    async handle(request: Request, identity: () => DeviceIdentity | null) {
      const authorize = () => {
        if (!["host", "administrator"].includes(identity()?.authority ?? ""))
          throw new ControllerError(ADMIN_ONLY, 403);
      };
      try {
        authorize();
        if (request.method !== "GET" && request.method !== "POST")
          return new Response(null, {
            status: 405,
            headers: { Allow: "GET, POST" },
          });
        let enabled: boolean;
        if (request.method === "POST") {
          const requested = await settingField(request, "enabled");
          if (typeof requested !== "boolean")
            throw new ControllerError("Send enabled as true or false.", 400);
          authorize();
          if (pending)
            throw new ControllerError(
              "Another startup change is still being applied. Refresh before trying again.",
              409
            );
          pending = true;
          try {
            await os.write(requested);
            enabled = await os.read();
            if (enabled !== requested)
              throw new Error(
                `The saved change is overridden by another LightDM setting. ${help}`
              );
          } finally {
            pending = false;
          }
        } else enabled = await os.read();
        const fullscreenNow = await os.fullscreen().catch(() => null);
        authorize();
        return json({
          enabled,
          fullscreenAtLaunch: process.env.COUCH_TV_PRESENTATION === "1",
          fullscreenNow,
          applies: "next-session",
        } satisfies StartupState);
      } catch (error) {
        return errorAnswer(error, `TV startup is unavailable. ${help}`, 503);
      }
    },
  };
}
