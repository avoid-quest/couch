import { lookup } from "node:dns/promises";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

import { constVoid } from "effect/Function";

import { messageOf } from "../shared/message-of";
import { logWarning } from "./log";

export type LanNetwork = { name: string; address: string; netmask: string };
const ipv4 = (value: string) => {
  const parts = value.replace(/^::ffff:/u, "").split(".");
  return parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/u.test(part) && Number(part) <= 255)
    ? parts.reduce((sum, part) => (sum * 256 + Number(part)) >>> 0, 0)
    : null;
};
export const loopbackPeer = (value: string) =>
  value === "::1" || value.replace(/^::ffff:/u, "").startsWith("127.");
export function selectLan(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
  selected?: string,
  address?: string,
  priorities: ReadonlyMap<string, number> = new Map()
): LanNetwork {
  const priority = (name: string) =>
    priorities.get(name) ??
    (/^(?:vEthernet|vmnet|vbox|bridge|vpn|tailscale|wg)/iu.test(name)
      ? 3
      : /^(?:Ethernet\b|eth\d|en\w)/iu.test(name)
        ? 0
        : /^(?:Wi-?Fi\b|Wireless\b|wl)/iu.test(name)
          ? 1
          : 2);
  const networks = Object.entries(interfaces).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter(
        (entry) =>
          entry.family === "IPv4" &&
          !entry.internal &&
          /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(
            entry.address
          ) &&
          (!address || entry.address === address) &&
          (selected
            ? name === selected
            : !/^(?:docker|br-|veth|virbr|tun|tap|utun)/u.test(name))
      )
      .map((entry) => ({
        name,
        address: entry.address,
        netmask: entry.netmask,
      }))
  );
  const [best] = networks.toSorted(
    (a, b) =>
      priority(a.name) - priority(b.name) ||
      a.name.localeCompare(b.name, "en") ||
      (ipv4(a.address) ?? 0) - (ipv4(b.address) ?? 0)
  );
  if (!best)
    throw new Error(
      selected || address
        ? "This computer isn't on that network. Connect it again."
        : "This computer isn't on a home network. Connect it to Wi-Fi or a cable first."
    );
  return best;
}
export function secureOrigin(value: string, port: number) {
  const url = new URL(value);
  if (url.protocol === "https:") return url.origin;
  url.protocol = "https:";
  url.port = String(port);
  return url.origin;
}
export function httpOrigin(value: string, port: number) {
  const url = new URL(value);
  url.protocol = "http:";
  url.port = String(port);
  return url.origin;
}
async function lanUrls(
  network: LanNetwork,
  port: number,
  advertised: string[],
  resolve = lookup,
  port80 = false
) {
  const ip = `https://${network.address}:${port}`;
  const results = await Promise.all(
    advertised.map(async (value, index) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const url = new URL(value);
        const aliasPort = Number(
          url.port || (url.protocol === "https:" ? 443 : 80)
        );
        if (
          !["http:", "https:"].includes(url.protocol) ||
          (aliasPort !== port &&
            (aliasPort !== 80 || url.protocol !== "http:")) ||
          url.pathname !== "/" ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          /[\s\\]/u.test(value)
        )
          throw new Error(
            "Use Couch's port, without credentials, a proxy or a path."
          );
        if (aliasPort === 80 && port !== 80 && !port80)
          throw new Error(
            "Couch can't use port 80. Add Couch's port to the address."
          );
        const late = Promise.withResolvers<never>();
        timer = setTimeout(
          () =>
            late.reject(new Error("Nothing answered for this name. Check it.")),
          5_000
        );
        const answers = await Promise.race([
          resolve(url.hostname, { all: true }),
          late.promise,
        ]);
        if (
          !answers.length ||
          answers.some((answer) => answer.address !== network.address)
        )
          throw new Error("This name doesn't lead to this Couch.");
        return { url: secureOrigin(url.origin, port) };
      } catch (error) {
        return {
          error: `Custom LAN address ${index + 1} was ignored: ${error instanceof Error ? error.message : "DNS lookup failed."}`,
        };
      } finally {
        clearTimeout(timer);
      }
    })
  );
  const errors = results.flatMap((result) =>
    result.error ? [result.error] : []
  );
  return {
    urls: [
      ...new Set([
        ...results.flatMap((result) => (result.url ? [result.url] : [])),
        ip,
      ]),
    ],
    error: errors.length
      ? `${errors.join(" ")} Direct IP access remains available. Check COUCH_ADVERTISE_URLS and LAN DNS.`
      : null,
  };
}

function isPlainAddress(value: string) {
  const url = URL.parse(value);
  return url?.protocol === "http:" && !url.port;
}

export function createLanListener<
  T extends { stop(): Promise<void> },
>(options: {
  port: number;
  enabled: boolean;
  selected?: string;
  address?: string;
  advertised: string[] | (() => string[]);
  suggested?: () => string[];
  start: (network: LanNetwork, port: number) => Promise<T>;
  changed: (urls: string[], error: string | null, suggested: string) => void;
  interfaces?: typeof networkInterfaces;
  priorities?:
    | ReadonlyMap<string, number>
    | (() => Promise<ReadonlyMap<string, number>>);
  resolve?: typeof lookup;
}) {
  let enabled = options.enabled,
    closed = false,
    active: T | null = null,
    port80: T | null = null,
    network: LanNetwork | null = null;
  let automaticNetwork: LanNetwork | null = null;
  let priorities =
    typeof options.priorities === "function" ? undefined : options.priorities;
  let pending: Promise<void> = Promise.resolve(),
    changes = 0,
    enabledAt = 0;
  let last = "";
  const selectedNetwork = () => {
    const interfaces = (options.interfaces ?? networkInterfaces)();
    if (automaticNetwork)
      return selectLan(
        interfaces,
        automaticNetwork.name,
        automaticNetwork.address
      );
    return selectLan(interfaces, options.selected, options.address, priorities);
  };
  const stopAll = async () => {
    await Promise.all([active?.stop(), port80?.stop()]);
    active = port80 = null;
  };
  const changed = (urls: string[], error: string | null, suggested = "") => {
    const state = JSON.stringify([urls, error, suggested]);
    if (last !== state) {
      last = state;
      options.changed(urls, error, suggested);
    }
  };
  const advertisedNames = () =>
    typeof options.advertised === "function"
      ? options.advertised()
      : options.advertised;
  const isAutomatic = () => enabled && !options.selected && !options.address;
  const listen = async (next: LanNetwork) => {
    try {
      return await options.start(next, options.port);
    } catch (error) {
      logWarning(
        `LAN listener ${next.address}:${options.port}: ${messageOf(error)}`
      );
      throw new Error(
        `Couch can't use port ${options.port}. Another app may be using it.`,
        { cause: error }
      );
    }
  };
  const settlePort80 = async (next: LanNetwork, advertised: string[]) => {
    const isWanted = options.port !== 80 && advertised.some(isPlainAddress);
    if (enabled && isWanted && !port80)
      try {
        port80 = await options.start(next, 80);
      } catch {}
    if (!isWanted && port80) {
      await port80.stop();
      port80 = null;
    }
  };
  const suggestedUrl = async (next: LanNetwork) => {
    const candidates = options.suggested?.() ?? [];
    if (!candidates.length) return "";
    const { urls } = await lanUrls(
      next,
      options.port,
      candidates,
      options.resolve
    );
    return (
      urls.find((url) =>
        candidates.some((name) => secureOrigin(name, options.port) === url)
      ) ?? ""
    );
  };
  const update = async () => {
    if (closed) return;
    const advertised = advertisedNames();
    try {
      if (
        isAutomatic() &&
        !priorities &&
        typeof options.priorities === "function"
      ) {
        priorities = await options.priorities();
        if (closed) return;
      }
      const next = selectedNetwork();
      const moved = JSON.stringify(next) !== JSON.stringify(network);
      if ((active || port80) && (!enabled || moved)) await stopAll();
      if (closed) return;
      if (isAutomatic()) automaticNetwork ??= next;
      network = next;
      if (enabled) active ??= await listen(next);
      await settlePort80(next, advertised);
      if (moved) changed([`https://${next.address}:${options.port}`], null);
      const { urls, error } = await lanUrls(
        next,
        options.port,
        advertised,
        options.resolve,
        !!port80
      );
      const suggested = await suggestedUrl(next);
      if (!closed)
        changed(
          [...new Set([suggested, ...urls].filter(Boolean))],
          error,
          suggested
        );
    } catch (error) {
      await stopAll().catch(constVoid);
      network = null;
      const message =
        error instanceof Error
          ? error.message
          : "Couldn't find this computer's address. Try again.";
      if (!closed) changed([], message);
      throw error;
    }
  };
  const refresh = () => (pending = pending.catch(constVoid).then(update));
  let polling = false;
  const poll = () => {
    if (closed || polling) return;
    polling = true;
    void refresh()
      .catch(constVoid)
      .finally(() => {
        polling = false;
      });
  };
  const interfaceTimer = setInterval(() => {
    let next: LanNetwork | null = null;
    try {
      next = selectedNetwork();
    } catch {}
    if (
      JSON.stringify(next) !== JSON.stringify(network) ||
      (enabled && next && !active)
    )
      poll();
  }, 1_000);
  interfaceTimer.unref();
  const timer = setInterval(poll, 60_000);
  timer.unref();
  poll();
  return {
    get server() {
      return active;
    },
    get servers() {
      return [active, port80].filter((server): server is T => server !== null);
    },
    get network() {
      return network;
    },
    refresh,
    validateAlias: (value: string) =>
      (pending = pending.catch(constVoid).then(async () => {
        if (enabled && (!active || !network))
          throw new Error("Couch isn't on the network.");
        const selected = (enabled && network) || selectedNetwork();
        const result = await lanUrls(
          selected,
          options.port,
          [value],
          options.resolve,
          true
        );
        if (!result.urls.includes(secureOrigin(value, options.port)))
          throw new Error(result.error ?? "That address isn't available.");
        if (options.port !== 80 && !new URL(value).port && !port80) {
          try {
            const listener = await options.start(selected, 80);
            if (enabled) port80 = listener;
            else await listener.stop();
          } catch {
            throw new Error(
              "Couch can't use port 80. Add Couch's port to the address."
            );
          }
        }
      })),
    async setEnabled(value: boolean, after?: Promise<unknown>) {
      const change = ++changes;
      if (!value)
        return await (pending = pending
          .catch(constVoid)
          .then(() => after)
          .then(() => {
            if (enabledAt < change) enabled = false;
            return stopAll();
          }));
      enabled = true;
      enabledAt = change;
      try {
        await refresh();
      } catch (error) {
        if (enabledAt === change) enabled = false;
        throw error;
      }
    },
    async close() {
      closed = true;
      clearInterval(timer);
      clearInterval(interfaceTimer);
      await pending.catch(constVoid);
      await stopAll();
    },
  };
}
