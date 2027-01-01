import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { hostname } from "node:os";

import { systemCommand } from "./system-command";

export function resolverSearchDomains(text: string, localDomain?: string) {
  let domains: string[] = [];
  for (const line of text.split("\n")) {
    const [key, ...values] = line
      .replace(/[;#].*$/u, "")
      .trim()
      .split(/\s+/u);
    if (key === "search" || key === "domain")
      domains = key === "domain" ? values.slice(0, 1) : values;
  }
  return localDomain === undefined ? domains : localDomain.trim().split(/\s+/u);
}
export function lanNames(host: string, domains: string[]) {
  const full = host.toLowerCase().replace(/\.$/u, "");
  const [short = ""] = full.split(".");
  const names = [
    ...domains.map(
      (domain) => `${short}.${domain.toLowerCase().replace(/\.$/u, "")}`
    ),
    ...(full.includes(".") ? [full] : []),
  ];
  return [...new Set(names)].filter(
    (name) =>
      !isIP(name) &&
      name.length <= 253 &&
      name
        .split(".")
        .every(
          (label) =>
            label.length <= 63 &&
            /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label)
        )
  );
}
export async function systemLanNames() {
  let domains: string[] = [];
  try {
    if (process.platform === "linux")
      domains = resolverSearchDomains(
        await readFile("/etc/resolv.conf", "utf8").catch(() => ""),
        process.env.LOCALDOMAIN
      );
    else if (process.platform === "darwin") {
      const resolvers = await systemCommand("/usr/sbin/scutil", ["--dns"]);
      domains = [
        ...resolvers.matchAll(
          /^\s*search domain\[\d+\]\s*:\s*(?<domain>\S+)/gmu
        ),
      ].flatMap((match) => match.groups?.domain ?? []);
    } else if (process.platform === "win32") {
      const value: unknown = JSON.parse(
        await systemCommand("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "@((Get-DnsClientGlobalSetting).SuffixSearchList; (Get-DnsClient).ConnectionSpecificSuffix) | Where-Object { $_ } | ConvertTo-Json -Compress",
        ])
      );
      domains = (Array.isArray(value) ? value : [value]).filter(
        (domain): domain is string => typeof domain === "string"
      );
    }
  } catch {}
  return lanNames(hostname(), domains);
}
