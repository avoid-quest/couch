import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  PlayerState,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { present } from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

export async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5_000;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected authority state was not published.");
    await sleep(10);
  }
}

export async function authorityFixture(
  t: TestContext,
  options: Partial<Parameters<typeof createHub>[0]> = {}
) {
  const fetchLocal = globalThis.fetch;
  globalThis.fetch = ((input, init) =>
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/u.test(String(input))
      ? fetchLocal(input, init)
      : Promise.resolve(new Response(""))) as typeof fetch;
  const directory = mkdtempSync(
    join(process.env.COUCH_DATA_DIR ?? tmpdir(), "authority-")
  );
  const databasePath = join(directory, "couch.sqlite");
  const store = openStore(databasePath, true);
  const host = { id: "h".repeat(43), token: "h".repeat(64) };
  const devices = ["a", "p", "t", "b"].map((letter, index) => {
    const id = letter.repeat(43);
    return {
      id,
      token: store.pair(id, ["Admin", "Phone", "TV", "Other TV"][index]),
    };
  });
  store.close();
  let hub = await createHub({
    databasePath,
    hostToken: host.token,
    hostname: "127.0.0.1",
    port: 0,
    ...options,
  });
  const sockets: WebSocket[] = [];
  const connect = async (identity = present(devices[1]), flags = "") => {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${identity.token}&device=${identity.id}${flags}`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const messages: WholeMessage[] = [];
    const pending = new Map<
      string,
      (message: Extract<ServerMessage, { type: "result" }>) => void
    >();
    let state: SessionState | undefined,
      sequence = 0;
    const ready = Promise.withResolvers<void>();
    socket.once("error", ready.reject);
    socket.on("message", (data) => {
      const message = withState(
        socket,
        JSON.parse(String(data)) as ServerMessage
      );
      messages.push(message);
      if (message.type === "state") {
        state = message.state;
        ready.resolve();
      }
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    });
    await ready.promise;
    return {
      socket,
      messages,
      id: identity.id,
      get state() {
        return present(state);
      },
      report: (player: Partial<PlayerState>) =>
        socket.send(
          JSON.stringify({
            type: "player",
            state: {
              ...present(state).player,
              buffering: false,
              duration: 60,
              seekable: true,
              speed: 1,
              ...player,
            },
          })
        ),
      command: (action: Action, targetDeviceId?: string) => {
        const { promise, resolve } =
          Promise.withResolvers<Extract<ServerMessage, { type: "result" }>>();
        const requestId = String(++sequence);
        pending.set(requestId, resolve);
        socket.send(
          JSON.stringify({
            type: "command",
            requestId,
            action,
            ...(targetDeviceId ? { targetDeviceId } : {}),
          })
        );
        return promise;
      },
    };
  };
  return {
    get hub() {
      return hub;
    },
    directory,
    databasePath,
    host,
    devices,
    connect,
    api: (path: string, token = host.token, body?: unknown) =>
      fetch(`${hub.origin}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: hub.origin,
          "Content-Type": "application/json",
        },
        ...(body === undefined
          ? {}
          : { method: "POST", body: JSON.stringify(body) }),
      }),
    restart: async () => {
      await hub.close();
      for (const socket of sockets.splice(0)) socket.terminate();
      hub = await createHub({
        databasePath,
        hostToken: host.token,
        hostname: "127.0.0.1",
        port: 0,
        ...options,
      });
    },
    close: async () => {
      try {
        await hub.close();
      } finally {
        for (const socket of sockets) socket.terminate();
        t.mock.reset();
        globalThis.fetch = fetchLocal;
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}

type CommandResult = Extract<ServerMessage, { type: "result" }>;
export const resultOk = (result: CommandResult, why = result.error ?? "") =>
  assert.equal(result.ok, true, why);
export const resultRefused = (
  result: CommandResult,
  why = "Core took a command it should refuse"
) => assert.equal(result.ok, false, why);
