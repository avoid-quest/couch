import { spawn, type ChildProcessByStdio } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { constVoid } from "effect/Function";

import type { LiveSignalMessage } from "../shared/live-input";
import { present } from "../shared/present";

type Signal = LiveSignalMessage["signal"];
type Ice = { urls: string[]; username?: string; credential?: string };
type Helper = {
  child: ChildProcessByStdio<Writable, Readable, null>;
  peers: Set<string>;
};

export function createForwarder(options: {
  executable?: string;
  iceServers: () => RTCIceServer[];
  signal: (peerId: string, signal: Signal) => void;
  failed: (peerId: string, error: string) => void;
}) {
  let helper: Helper | undefined,
    unavailable = !options.executable || !existsSync(options.executable);
  const ice = (): Ice[] =>
    options.iceServers().map((server) => ({
      urls: [server.urls].flat(),
      ...(server.username ? { username: server.username } : {}),
      ...(typeof server.credential === "string"
        ? { credential: server.credential }
        : {}),
    }));
  const start = (): Helper => {
    const child = spawn(
      present(options.executable, "Couch's forwarding relay"),
      ["forward"],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true }
    );
    const current: Helper = { child, peers: new Set() };
    child.stdin.on("error", constVoid);
    child.once("error", () => {
      unavailable = true;
    });
    child.once("close", () => {
      if (helper === current) helper = undefined;
      for (const peerId of current.peers)
        options.failed(peerId, "Couch's forwarding relay stopped.");
      current.peers.clear();
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      let event: {
        op?: unknown;
        peer?: unknown;
        signal?: Signal;
        error?: unknown;
      };
      try {
        // oxlint-disable-next-line typescript/no-unsafe-assignment -- Couch's own relay is built with this Core and writes these lines
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (typeof event.peer !== "string" || !current.peers.has(event.peer))
        return;
      if (event.op === "signal" && event.signal)
        options.signal(event.peer, event.signal);
      else if (event.op === "failed")
        options.failed(
          event.peer,
          typeof event.error === "string"
            ? event.error
            : "The connection through Couch failed."
        );
    });
    return current;
  };
  const send = (command: Record<string, unknown> & { peer: string }) => {
    const current = (helper ??= start());
    current.child.stdin.write(`${JSON.stringify(command)}\n`);
    return current;
  };
  const open = (command: Record<string, unknown> & { peer: string }) => {
    send({ ...command, ice: ice() }).peers.add(command.peer);
  };
  return {
    available: () => !unavailable,
    uplink(peerId: string, sourceId: string, picture: boolean, sound: boolean) {
      open({ op: "uplink", peer: peerId, source: sourceId, picture, sound });
    },
    downlink(
      peerId: string,
      sourceId: string,
      picture: boolean,
      sound: boolean
    ) {
      open({ op: "downlink", peer: peerId, source: sourceId, picture, sound });
    },
    signal(peerId: string, signal: Signal) {
      if (helper?.peers.has(peerId))
        send({ op: "signal", peer: peerId, signal });
    },
    close(peerId: string) {
      if (!helper?.peers.delete(peerId)) return;
      send({ op: "close", peer: peerId });
      if (!helper.peers.size) {
        helper.child.stdin.end();
        helper = undefined;
      }
    },
    stop() {
      helper?.child.stdin.end();
    },
  };
}

export type Forwarder = ReturnType<typeof createForwarder>;
