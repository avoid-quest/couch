import { access, readFile, readdir, realpath } from "node:fs/promises";

import { Predicate } from "effect";

import { systemCommand } from "./system-command";

export async function lanInterfacePriorities() {
  const priorities = new Map<string, number>();
  try {
    if (process.platform === "win32") {
      const adapters: unknown = JSON.parse(
        await systemCommand("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @(Get-NetAdapter | Select-Object Name, HardwareInterface, NdisPhysicalMedium, InterfaceType)",
        ])
      );
      if (!Array.isArray(adapters)) return priorities;
      for (const adapter of adapters.filter(Predicate.isObject)) {
        if (typeof adapter.Name !== "string") continue;
        priorities.set(
          adapter.Name,
          !adapter.HardwareInterface
            ? 3
            : adapter.NdisPhysicalMedium === 1 ||
                adapter.NdisPhysicalMedium === 9
              ? 1
              : adapter.NdisPhysicalMedium === 14 ||
                  (adapter.NdisPhysicalMedium === 0 &&
                    adapter.InterfaceType === 6)
                ? 0
                : 2
        );
      }
    } else if (process.platform === "darwin") {
      const output = await systemCommand("/usr/sbin/networksetup", [
        "-listallhardwareports",
      ]);
      for (const { groups: { port = "", name = "" } = {} } of output.matchAll(
        /Hardware Port: (?<port>[^\r\n]+)\r?\nDevice: (?<name>[^\s]+)/gu
      )) {
        priorities.set(
          name,
          /Wi-Fi|AirPort/iu.test(port)
            ? 1
            : /Ethernet|\bLAN\b/iu.test(port)
              ? 0
              : 2
        );
      }
    } else if (process.platform === "linux") {
      const names = await readdir("/sys/class/net");
      await Promise.all(
        names.map(async (name) => {
          try {
            const path = await realpath(`/sys/class/net/${name}`);
            const [details, type, wireless] = await Promise.all([
              readFile(`${path}/uevent`, "utf8"),
              readFile(`${path}/type`, "utf8"),
              access(`${path}/wireless`).then(
                () => true,
                () => false
              ),
            ]);
            priorities.set(
              name,
              wireless || /^DEVTYPE=wlan$/mu.test(details)
                ? 1
                : path.includes("/virtual/")
                  ? 3
                  : type.trim() === "1" && !/^DEVTYPE=/mu.test(details)
                    ? 0
                    : 2
            );
          } catch {}
        })
      );
    }
  } catch {}
  return priorities;
}
