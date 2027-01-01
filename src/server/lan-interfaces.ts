import { execFile } from "node:child_process";
import { access, readFile, readdir, realpath } from "node:fs/promises";
import { promisify } from "node:util";

import { Predicate } from "effect";

export async function lanInterfacePriorities() {
  const priorities = new Map<string, number>();
  const run = async (file: string, args: string[]) =>
    (
      await promisify(execFile)(file, args, {
        encoding: "utf8",
        timeout: 3000,
        maxBuffer: 64 * 1024,
        windowsHide: true,
      })
    ).stdout;
  try {
    if (process.platform === "win32") {
      const adapters: unknown = JSON.parse(
        await run("powershell.exe", [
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
      const output = await run("/usr/sbin/networksetup", [
        "-listallhardwareports",
      ]);
      for (const [, port = "", name = ""] of output.matchAll(
        /Hardware Port: ([^\r\n]+)\r?\nDevice: ([^\s]+)/g
      )) {
        priorities.set(
          name,
          /Wi-Fi|AirPort/i.test(port)
            ? 1
            : /Ethernet|\bLAN\b/i.test(port)
              ? 0
              : 2
        );
      }
    } else if (process.platform === "linux") {
      await Promise.all(
        (await readdir("/sys/class/net")).map(async (name) => {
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
              wireless || /^DEVTYPE=wlan$/m.test(details)
                ? 1
                : path.includes("/virtual/")
                  ? 3
                  : type.trim() === "1" && !/^DEVTYPE=/m.test(details)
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
