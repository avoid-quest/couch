import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { startHelpers } from "../src/server/helpers";
import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  PlaybackCommand,
  PlayerState,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { resultOk } from "./hub-authority.fixture";
import { textIn, present, listening, statusOf } from "./values.fixture";
import { withState } from "./whole-state.fixture";

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5_000;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected playback state was not published.");
    await sleep(10);
  }
}

async function fixture(t: TestContext, name = "Test TV") {
  const directory = mkdtempSync(join(tmpdir(), "couch-playback-logging-")),
    databasePath = join(directory, "couch.sqlite");
  const lines: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  let partial = "";
  t.mock.method(
    process.stdout,
    "write",
    (chunk: string | Uint8Array, ...args: unknown[]) => {
      const complete = (
        partial +
        (typeof chunk === "string" ? chunk : Buffer.from(chunk).toString())
      ).split("\n");
      partial = present(complete.pop());
      lines.push(...complete);
      return Reflect.apply(write, undefined, [chunk, ...args]);
    }
  );
  const fetch = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    (input: RequestInfo | URL, init?: RequestInit) =>
      new URL(input instanceof Request ? input.url : String(input)).hostname ===
      "127.0.0.1"
        ? fetch(input, init)
        : Promise.resolve(new Response(null, { status: 503 }))
  );
  const store = openStore(databasePath, true),
    deviceId = "t".repeat(43);
  const token = store.pair(deviceId, name);
  store.close();
  startHelpers(join(directory, "helpers"));
  const hub = await createHub({
    databasePath,
    hostToken: "h".repeat(64),
    hostname: "127.0.0.1",
    port: 0,
  });
  const sockets: WebSocket[] = [];
  const connect = async (device: string, deviceToken: string) => {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${deviceToken}&device=${device}`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const commands: PlaybackCommand[] = [],
      pending = new Map<
        string,
        (message: Extract<ServerMessage, { type: "result" }>) => void
      >();
    let state: SessionState | undefined,
      sequence = 0;
    const ready = Promise.withResolvers<void>();
    socket.once("error", ready.reject);
    socket.onmessage = (event) => {
      const message = withState(
        socket,
        JSON.parse(textIn(event.data)) as ServerMessage
      );
      if (message.type === "state") {
        state = message.state;
        ready.resolve();
      }
      if (message.type === "player") commands.push(message.command);
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    };
    await ready.promise;
    const command = (action: Action) => {
      const { promise, resolve } =
        Promise.withResolvers<Extract<ServerMessage, { type: "result" }>>();
      const requestId = String(++sequence);
      pending.set(requestId, resolve);
      socket.send(JSON.stringify({ type: "command", requestId, action }));
      return promise;
    };
    return {
      commands,
      command,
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
              duration: 100,
              seekable: true,
              speed: 1,
              ...player,
            },
          })
        ),
      barrier: () => command({ type: "volume", volume: 100 }),
    };
  };
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await hub.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  });
  const tv = await connect(deviceId, token);
  return {
    hub,
    lines,
    ...tv,
    get state() {
      return tv.state;
    },
    start: async () => {
      resultOk(
        await tv.command({
          type: "enqueue",
          entry: {
            id: "film",
            title: "Film",
            source: `${hub.origin}/api/health?token=synthetic-direct-secret`,
          },
          playNow: true,
          deviceId,
        })
      );
      await until(() => tv.commands.some((command) => command.type === "load"));
      return present(tv.commands.find((command) => command.type === "load"))
        .playbackId;
    },
    errors: () =>
      lines.filter((line) =>
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z player error /u.test(line)
      ),
  };
}

void test(
  "Core logs bounded single-line errors without signed, direct or authenticated URLs",
  { timeout: 15_000 },
  async (t) => {
    const f = await fixture(t),
      playbackId = await f.start();
    f.report({
      playbackId,
      status: "error",
      error:
        "Input refused\u0085for\u009bdevice\u2028line\u2029paragraph\nhttps://media.example/path?sig=synthetic-signed-secret https://synthetic-user:synthetic-password@auth.example/private http://direct.example/file?key=synthetic-direct-secret " +
        "x".repeat(400),
    });
    const { ok } = await f.barrier();
    assert.equal(ok, true);
    const errors = f.errors();
    assert.equal(errors.length, 1);
    const line = present(errors[0]);
    assert.match(
      line,
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z player error [\da-f-]{8} on Test TV host=127\.0\.0\.1: /u
    );
    assert.deepEqual(
      [...line]
        .filter((char) => /[\p{Cc}\u2028\u2029]/u.test(char))
        .map((char) => char.codePointAt(0)),
      [],
      "No control or line separator can reach the log"
    );
    assert.match(
      line,
      /Input refused for device line paragraph media\.example auth\.example direct\.example/u
    );
    assert.ok(line.length < 420, "Error evidence stays bounded");
    for (const secret of [
      "https://",
      "http://",
      "synthetic-",
      "sig=",
      "key=",
      "/private",
      "/path",
      "/file",
    ])
      assert.equal(line.includes(secret), false, `Log must omit ${secret}`);
  }
);

void test(
  "Core removes complete signed URL tokens including apostrophes and quoted variants",
  { timeout: 15_000 },
  async (t) => {
    const f = await fixture(t),
      playbackId = await f.start();
    const urls = ["'", "\t", "\u2028", "\u2029"].map(
      (separator) =>
        `https://media.example/movie${separator}/private.m3u8?sig=synthetic-secret`
    );
    for (const [index, url] of urls.entries())
      for (const quoted of [url, `'${url}'`, `"${url}"`]) {
        f.report({
          playbackId,
          status: "error",
          error: `Input refused case ${index} ${quoted}`,
        });
        await f.barrier();
      }
    assert.equal(f.errors().length, 12);
    for (const line of f.errors()) {
      assert.match(line, /media\.example/u);
      for (const secret of [
        "movie",
        "private",
        "sig=",
        "synthetic-secret",
        "https://",
      ])
        assert.equal(line.includes(secret), false, `Log must omit ${secret}`);
    }
  }
);

void test(
  "an accepted device name cannot inject separators into a player error line",
  { timeout: 15_000 },
  async (t) => {
    const f = await fixture(t, "Test\u2028TV\u2029label"),
      playbackId = await f.start();
    f.report({ playbackId, status: "error", error: "Picture input refused" });
    await f.barrier();
    assert.equal(f.errors().length, 1);
    const line = present(f.errors()[0]);
    assert.deepEqual(
      [...line]
        .filter((char) => /[\p{Cc}\u2028\u2029]/u.test(char))
        .map((char) => char.codePointAt(0)),
      []
    );
    assert.match(
      line,
      / on Test TV label host=127\.0\.0\.1: Picture input refused$/u
    );
  }
);

void test(
  "the report length bound cannot turn source credentials into a logged hostname",
  { timeout: 15_000 },
  async (t) => {
    const f = await fixture(t),
      playbackId = await f.start();
    const username = "synthetic-private-user",
      url = `https://${username}:synthetic-password@media.example/private?sig=synthetic-query`;
    const prefix =
      "Decoder input refused: ".padEnd(
        300 - `https://${username}`.length - 1,
        "x"
      ) + " ";
    f.report({ playbackId, status: "error", error: prefix + url });
    await f.barrier();
    assert.equal(f.errors().length, 1);
    assert.equal(present(f.errors()[0]).includes(username), false);
    assert.equal(f.state.player.error?.includes(username), false);
  }
);

void test(
  "an item whose source fails to send what comes next says so once nothing plays, and its page stops asking",
  { timeout: 30_000 },
  async (t) => {
    const source = createServer((request, response) => {
      const name = present(request.url).slice(1);
      if (name === "2.ts")
        response.writeHead(500, { "Content-Type": "text/html" }).end();
      else if (name === "1.ts")
        response.writeHead(200, { "Content-Type": "video/mp2t" }).end("1");
      else
        response
          .writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" })
          .end(
            "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\n1.ts\n#EXTINF:6,\n2.ts\n#EXT-X-ENDLIST\n"
          );
    });
    await listening(source);
    t.after(() => source.close());
    const f = await fixture(t);
    const { port } = source.address() as AddressInfo;
    await f.command({
      type: "enqueue",
      entry: {
        id: "film",
        title: "Film",
        source: `http://127.0.0.1:${port}/film.m3u8`,
      },
      playNow: true,
      deviceId: "t".repeat(43),
    });
    await until(() => f.commands.some((command) => command.type === "load"));
    const load = present(f.commands.find((command) => command.type === "load"));
    const answer = await fetch(load.source);
    const playlist = await answer.text();
    const next = present(
      playlist.split("\n").filter((line) => line && !line.startsWith("#"))[1]
    );
    const ask = async () => assert.equal(await statusOf(fetch(next)), 404);
    const { playbackId } = load;
    f.report({ playbackId, status: "playing" });
    await f.barrier();
    await ask();
    await ask();
    await f.barrier();
    assert.equal(f.state.player.status, "playing");
    f.report({ playbackId, status: "playing", buffering: true });
    await f.barrier();
    await ask();
    await until(() => f.state.player.status === "error");
    assert.match(
      present(f.state.player.error),
      /^This doesn't play at the website right now\./u
    );
    assert.equal(f.errors().length, 1);
    await until(() => f.commands.some((command) => command.type === "stop"));
    f.report({ playbackId, status: "loading" });
    await f.barrier();
    assert.equal(f.state.player.status, "error");
  }
);
