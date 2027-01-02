import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

import type { LocalRelayState, LiveRelay } from "../shared/live-relay";
import type { LanNetwork } from "./lan-listener";

async function startRelay(
  executable: string,
  network: LanNetwork,
  failed: () => void
) {
  const username = randomBytes(16).toString("base64url"),
    credential = randomBytes(32).toString("base64url");
  const child = spawn(executable, [], {
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  let expected = false;
  const exited = Promise.withResolvers<void>();
  child.once("close", () => {
    if (!expected) failed();
    exited.resolve();
  });
  const stop = async () => {
    expected = true;
    child.stdin.end();
    const kill = setTimeout(() => child.kill("SIGKILL"), 2000);
    try {
      await exited.promise;
    } finally {
      clearTimeout(kill);
    }
  };
  child.stdin.on("error", () => undefined);
  try {
    const ready = Promise.withResolvers<number>();
    void ready.promise.catch(() => undefined);
    const timeout = setTimeout(
      () => ready.reject(new Error("The bundled relay did not start in time.")),
      5000
    );
    let output = "";
    const failStart = (error: Error) => {
      clearTimeout(timeout);
      ready.reject(error);
    };
    const succeedStart = (found: number) => {
      clearTimeout(timeout);
      ready.resolve(found);
    };
    child.once("error", () =>
      failStart(
        new Error(
          "The bundled relay could not be launched. Reinstall this Couch build."
        )
      )
    );
    child.once("exit", () =>
      failStart(
        new Error("The bundled relay could not listen on this network.")
      )
    );
    child.stdout.on("data", (data) => {
      output += String(data);
      if (output.length > 1024) {
        failStart(new Error("The bundled relay returned an invalid response."));
        return;
      }
      if (!output.includes("\n")) return;
      try {
        const firstLine = output.split("\n")[0] ?? "";
        const parsed: unknown = JSON.parse(firstLine);
        const told =
          typeof parsed === "object" && parsed !== null && "port" in parsed
            ? parsed.port
            : undefined;
        if (
          typeof told !== "number" ||
          !Number.isInteger(told) ||
          told < 1 ||
          told > 65535
        )
          throw new Error("The bundled relay returned an invalid port.");
        succeedStart(told);
      } catch {
        failStart(new Error("The bundled relay returned an invalid response."));
      }
    });
    child.stdin.write(
      `${JSON.stringify({ address: network.address, netmask: network.netmask, username, credential })}\n`
    );
    const port = await ready.promise;
    if (child.exitCode !== null) throw new Error("The bundled relay stopped.");
    return {
      relay: {
        urls: `turn:${network.address}:${port}?transport=tcp`,
        username,
        credential,
      } satisfies LiveRelay,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export function createLocalRelay(options: {
  executable?: string;
  enabled: boolean;
  changed: () => void;
}) {
  let enabled = options.enabled,
    closed = false,
    network: LanNetwork | null = null;
  let active: Awaited<ReturnType<typeof startRelay>> | null = null;
  let activeNetwork = "",
    error: string | null = null,
    starting = false;
  let generation = 0,
    activeGeneration = 0;
  let pending = Promise.resolve();
  const state = (): LocalRelayState => {
    const current =
      !closed &&
      enabled &&
      activeGeneration === generation &&
      activeNetwork === JSON.stringify(network)
        ? active
        : null;
    return {
      enabled,
      status: !enabled
        ? "off"
        : error
          ? "error"
          : starting
            ? "starting"
            : current
              ? "running"
              : "waiting",
      error,
      relay: current?.relay ?? null,
    };
  };
  const reconcile = () =>
    (pending = pending
      .catch(() => undefined)
      .then(async () => {
        if (
          active &&
          (closed ||
            !enabled ||
            !network ||
            JSON.stringify(network) !== activeNetwork ||
            activeGeneration !== generation)
        ) {
          const previous = active;
          active = null;
          options.changed();
          await previous.stop();
        }
        error = null;
        if (closed || !enabled || !network) {
          options.changed();
          return;
        }
        if (active) return;
        const key = JSON.stringify(network),
          nextGeneration = generation;
        starting = true;
        options.changed();
        try {
          if (!options.executable)
            throw new Error("The relay is not included in this Couch build.");
          active = await startRelay(options.executable, network, () => {
            if (!active || closed) return;
            active = null;
            error = "The bundled relay stopped. Turn it off and on to retry.";
            options.changed();
          });
          activeNetwork = key;
          activeGeneration = nextGeneration;
        } catch (reason) {
          error =
            reason instanceof Error
              ? reason.message
              : "The bundled relay could not start.";
        } finally {
          starting = false;
          options.changed();
        }
      }));
  return {
    state,
    async setEnabled(value: boolean) {
      enabled = value;
      await reconcile();
    },
    async setNetwork(value: LanNetwork | null) {
      network = value;
      await reconcile();
    },
    async revoke() {
      generation++;
      options.changed();
      await reconcile();
    },
    async close() {
      closed = true;
      await reconcile();
    },
  };
}
