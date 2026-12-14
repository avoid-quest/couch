import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import dns from "node:dns";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as immediate } from "node:timers/promises";
import { afterEach, test } from "node:test";
import { ControllerError } from "../src/server/devices";
import { createPublicMediaProxy } from "../src/server/public-media-proxy";
import { lookupPublic } from "../src/server/public-network";
import { RadioError } from "../src/server/radio";
import { createRadioRecognition, sampleRadio } from "../src/server/radio-recognition";
import { authorityFixture, resultOk, until } from "./hub-authority.fixture";

for (const privatePlayback of [true, false]) {
  test(`Core rejects recognition of ${privatePlayback ? "a private Playback" : "a forged radio URL"} before sampling`, async (t) => {
    const f = await authorityFixture(t);
    t.after(() => f.close());
    // Radio Browser's mirrors answer from a private address, which Kit's pinned client refuses.
    t.mock.method(dns.promises, "lookup", async () => [{ address: "127.0.0.1", family: 4 }]);
    const phone = await f.connect();
    const tv = await f.connect(f.devices[2]!);
    const receiver = privatePlayback ? tv : phone;
    resultOk(
      await receiver.command({
        type: "enqueue",
        entry: {
          id: "radio",
          title: "Client-supplied station",
          source: "https://example.com/couch-not-a-radio-station",
          kind: "radio",
        },
        playNow: true,
        deviceId: receiver.id,
      }),
    );
    await until(() => !!receiver.state.player.playbackId);
    const playbackId = receiver.state.player.playbackId!;
    if (privatePlayback) {
      resultOk(await tv.command({ type: "sharing", sharing: { audio: false, video: false } }));
      assert.equal((await phone.command({ type: "pause", playbackId, paused: true })).ok, false);
    }
    let samples = 0;
    const spawn = childProcess.spawn;
    t.mock.method(childProcess, "spawn", (...args: Parameters<typeof spawn>) => {
      if (args[1]?.includes("s16le")) {
        samples++;
        throw new Error("Untrusted recognition reached the sampler");
      }
      return spawn(...args);
    });
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });
    const response = await f.api("/api/radio/recognize", f.devices[1]!.token, { playbackId });
    assert.equal(response.status, privatePlayback ? 403 : 503, await response.text());
    assert.equal(samples, 0);
    assert.deepEqual((await (await f.api("/api/radio/recognitions")).json()).items, []);
  });
}

const stationId = "01234567-89ab-4cde-8fab-0123456789ab";
const source = "https://radio.example/stream";
const station = async (target: { stationId: string } | { playbackId: string }) => {
  if (!("stationId" in target) || target.stationId !== stationId)
    throw new RadioError("Radio station not found.", 404);
  return { id: stationId, source, title: "Fixture radio" };
};
const post = (body: unknown = { stationId }, signal?: AbortSignal) =>
  new Request("http://localhost/api/radio/recognize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
const allow = () => {};
const requester = { deviceId: "fixture-browser", name: "Kitchen phone" };
const openRecognitions = new Set<() => void>();
afterEach(() => {
  for (const close of openRecognitions) close();
});
function createRecognition(
  options: Omit<
    Parameters<typeof createRadioRecognition>[0],
    "databasePath" | "onChange" | "authorizeStation"
  > &
    Partial<
      Pick<
        Parameters<typeof createRadioRecognition>[0],
        "databasePath" | "onChange" | "authorizeStation"
      >
    >,
) {
  const recognition = createRadioRecognition({
    databasePath: ":memory:",
    onChange: () => {},
    authorizeStation: (_target, _actor, authorize) => authorize,
    ...options,
  });
  const close = () => {
    recognition.close();
    openRecognitions.delete(close);
  };
  openRecognitions.add(close);
  return {
    close,
    handle: (request: Request, authorize: () => void, actor = requester) =>
      recognition.handle(request, authorize, actor),
  };
}
const history = (recognition: ReturnType<typeof createRecognition>, authorize = allow) =>
  recognition.handle(new Request("http://localhost/api/radio/recognitions"), authorize);

test("a playing unsaved station can be identified and retains its name in history", async () => {
  const playbackId = "directory-playback";
  const track = { title: "Directory song", artist: "Artist", provider: "shazam" as const };
  const recognition = createRecognition({
    station: async (target) => {
      assert.deepEqual(target, { playbackId });
      return { id: stationId, source, title: "Unsaved directory radio" };
    },
    signal: new AbortController().signal,
    sample: async (url) => {
      assert.equal(url, source);
      return { pcm: Buffer.from("audio"), sampledAt: 1_700_000_000_000 };
    },
    recognize: async () => track,
  });
  const response = await recognition.handle(post({ playbackId }), allow);
  assert.equal(response.status, 200);
  const entry = await response.json();
  assert.deepEqual(entry.station, { id: stationId, name: "Unsaved directory radio" });
  assert.deepEqual(entry.track, track);
  assert.deepEqual((await (await history(recognition)).json()).items, [entry]);
  assert.equal(JSON.stringify(entry).includes(source), false);
});

test("recognition is manual, resolves only the saved station, and returns an uncached no-match observation", async () => {
  let samples = 0,
    matches = 0;
  const audio = Buffer.from("fixture");
  const recognition = createRecognition({
    station,
    signal: new AbortController().signal,
    sample: async (url, signal) => {
      assert.equal(url, source);
      assert.equal(signal.aborted, false);
      samples++;
      return { pcm: audio, sampledAt: 1_700_000_000_000 };
    },
    recognize: async (value) => {
      assert.equal(value, audio);
      matches++;
      return null;
    },
  });
  await immediate();
  assert.equal(samples, 0);
  const get = await recognition.handle(new Request("http://localhost/api/radio/recognize"), allow);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("Allow"), "POST");
  for (const body of [
    null,
    [],
    {},
    { stationId, url: source },
    { stationId: 42 },
    { playbackId: 42 },
    { stationId, playbackId: "directory-playback" },
    { playbackId: "directory-playback", url: source },
    { url: source },
  ]) {
    assert.equal((await recognition.handle(post(body), allow)).status, 400);
  }
  assert.equal((await recognition.handle(post({ stationId: source }), allow)).status, 404);
  assert.equal(
    (
      await recognition.handle(
        new Request("http://localhost/api/radio/recognize", { method: "POST", body: "{}" }),
        allow,
      )
    ).status,
    415,
  );
  assert.equal(samples, 0);
  const response = await recognition.handle(post(), allow);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const result = await response.json();
  assert.deepEqual(result.station, { id: stationId, name: "Fixture radio" });
  assert.deepEqual(result.requestedBy, requester);
  assert.equal(typeof result.id, "string");
  assert.deepEqual((await (await history(recognition)).json()).items, [result]);
  assert.equal(result.track, null);
  assert.equal(
    result.sampledAt,
    1_700_000_000_000,
    "the result uses the capture time, not the request time",
  );
  await immediate();
  assert.equal(samples, 1);
  assert.equal(matches, 1);
});

test("authorization is rechecked before recognition and before returning a recognized song", async (t) => {
  for (const revokedAt of ["sample", "recognize"] as const)
    await t.test(revokedAt, async () => {
      let authorized = true,
        matches = 0;
      const authorize = () => {
        if (!authorized) throw new ControllerError("This device was removed. Pair again.", 401);
      };
      const recognition = createRecognition({
        station,
        signal: new AbortController().signal,
        sample: async () => {
          if (revokedAt === "sample") authorized = false;
          return { pcm: Buffer.from("audio"), sampledAt: Date.now() };
        },
        recognize: async () => {
          matches++;
          authorized = false;
          return { title: "Must not escape", provider: "shazam" };
        },
      });
      const response = await recognition.handle(post(), authorize);
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: "This device was removed. Pair again." });
      assert.equal(matches, revokedAt === "sample" ? 0 : 1);
      assert.deepEqual(
        (await (await history(recognition)).json()).items,
        [],
        "Revoked requests must not enter history",
      );
    });
});

for (const revokedAt of [
  "lookup",
  "sample",
  "programme",
  "fingerprint",
  "recognize",
  "error",
] as const) {
  test(`Playback programme permission is rechecked after ${revokedAt}`, async () => {
    let permitted = true;
    let matches = 0;
    const revoke = () => {
      permitted = false;
    };
    const recognition = createRecognition({
      authorizeStation: (target, actor, authorize) => {
        assert.deepEqual(target, { playbackId: "playing-radio" });
        assert.deepEqual(actor, requester);
        return () => {
          authorize();
          if (!permitted)
            throw new ControllerError("This playback is not sharing its outputs.", 403);
        };
      },
      station: async () => {
        if (revokedAt === "lookup") revoke();
        return { id: stationId, source, title: "Playing radio" };
      },
      signal: new AbortController().signal,
      sample: async () => {
        if (revokedAt === "sample" || revokedAt === "error") revoke();
        if (revokedAt === "error") throw new Error("Sampling failed after consent changed");
        return { pcm: Buffer.from("audio"), sampledAt: Date.now() };
      },
      programme: async () => {
        if (revokedAt === "programme") revoke();
        return undefined;
      },
      recognize: async (_pcm, _signal, _request, beforeRequest) => {
        if (revokedAt === "fingerprint") revoke();
        beforeRequest?.();
        matches++;
        if (revokedAt === "recognize") revoke();
        return { title: "Must not escape", provider: "shazam" };
      },
    });
    const response = await recognition.handle(post({ playbackId: "playing-radio" }), allow);
    assert.equal(response.status, 403);
    assert.equal(matches, revokedAt === "recognize" ? 1 : 0);
    assert.deepEqual((await (await history(recognition)).json()).items, []);
  });
}

test("history survives reopening and preserves capture-time station, programme, requester and results", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "couch-recognition-history-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = join(directory, "couch.sqlite");
  let sampledAt = 1_700_000_000_000,
    title = "Original radio",
    changes = 0;
  const actor = { deviceId: "phone", name: "Original phone" };
  const track = {
    title: "Found song",
    artist: "The artist",
    album: "An album",
    artworkUrl: "https://example.com/cover.jpg",
    provider: "shazam" as const,
  };
  const options = {
    databasePath,
    station: async () => ({ id: stationId, source, title }),
    signal: new AbortController().signal,
    onChange: () => {
      changes++;
    },
    sample: async () => ({ pcm: Buffer.from("audio"), sampledAt }),
    programme: async (id: string, url: string, at: number) => {
      assert.equal(id, stationId);
      assert.equal(url, source);
      assert.equal(at, sampledAt);
      return "Original programme";
    },
    recognize: async () => track,
  };
  const first = createRecognition(options);
  const entry = await (await first.handle(post(), allow, actor)).json();
  assert.equal(entry.programme, "Original programme");
  assert.deepEqual(entry.track, track);
  assert.equal(changes, 1);
  title = "Renamed radio";
  actor.name = "Renamed phone";
  sampledAt++;
  first.close();
  const reopened = createRecognition({
    ...options,
    programme: async () => {
      throw new Error("No guide available");
    },
    recognize: async () => null,
  });
  const second = await (await reopened.handle(post(), allow, actor)).json();
  const response = await history(reopened);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(
    (await response.json()).items,
    [second, entry],
    "History must be persisted and newest first",
  );
  assert.equal(entry.station.name, "Original radio");
  assert.equal(entry.requestedBy.name, "Original phone");
  assert.equal(second.station.name, "Renamed radio");
  assert.equal(second.requestedBy.name, "Renamed phone");
  assert.equal(second.track, null);
  assert.equal(second.programme, undefined, "An unavailable guide is omitted, never fabricated");
  assert.equal(changes, 2);
  assert.equal(
    JSON.stringify(entry).includes(source),
    false,
    "History must not retain the stream URL or audio",
  );
  assert.equal(
    (
      await history(reopened, () => {
        throw new ControllerError("Pair again.", 401);
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await reopened.handle(
        new Request("http://localhost/api/radio/recognitions", { method: "POST" }),
        allow,
      )
    ).status,
    405,
  );
  reopened.close();
});

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}
async function closedProxy(url: string) {
  const { hostname, port } = new URL(url);
  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      const socket = connect({ host: hostname, port: Number(port) });
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", reject);
    }),
    { code: "ECONNREFUSED" },
  );
}

test(
  "FFmpeg sampling caps audio and protects nested requests",
  { skip: !process.env.COUCH_TEST_FFMPEG, timeout: 20_000 },
  async (t) => {
    const ffmpeg = process.env.COUCH_TEST_FFMPEG!;
    const input = execFileSync(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=44100",
        "-t",
        "15",
        "-ac",
        "2",
        "-f",
        "wav",
        "pipe:1",
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    let privateContacts = 0,
      released = 0;
    const server = createServer((request, response) => {
      if (request.url === "/secret.ts") privateContacts++;
      if (request.url === "/private.m3u8") {
        response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
        response.end(
          `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:12\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:12,\nhttp://127.0.0.1:${port}/secret.ts\n#EXT-X-ENDLIST\n`,
        );
        return;
      }
      response.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": input.length });
      response.end(input);
    });
    const port = await listen(server);
    t.after(() => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const proxies: string[] = [],
      checked: string[] = [];
    let preparedAt = 0;
    const dependencies = {
      helper: async () => ({
        path: ffmpeg,
        release() {
          released++;
        },
      }),
      proxy: async (signal: AbortSignal) => {
        const proxy = await createPublicMediaProxy(signal, undefined, async (hostname) => {
          checked.push(hostname);
          // Only this public-name fixture is routed locally; production uses lookupPublic.
          return hostname === "radio.test"
            ? [{ address: "127.0.0.1", family: 4 }]
            : lookupPublic(hostname);
        });
        preparedAt = Date.now();
        proxies.push(proxy.url);
        return proxy;
      },
    };
    await t.test(
      "a 15-second stereo source becomes timestamped 12-second 16 kHz mono PCM",
      async () => {
        const { pcm, sampledAt } = await sampleRadio(
          `http://radio.test:${port}/radio.wav`,
          AbortSignal.timeout(5000),
          dependencies,
        );
        assert.equal(pcm.length, 12 * 16_000 * 2);
        assert.ok(pcm.some((byte) => byte !== 0));
        assert.ok(
          sampledAt >= preparedAt && sampledAt <= Date.now(),
          "capture time excludes helper and proxy preparation",
        );
        assert.equal(released, 1);
        await closedProxy(proxies.at(-1)!);
      },
    );
    await t.test(
      "private direct streams and HLS children never reach the destination",
      async () => {
        for (const url of [
          `http://127.0.0.1:${port}/secret.ts`,
          `http://radio.test:${port}/private.m3u8`,
        ]) {
          await assert.rejects(
            sampleRadio(url, AbortSignal.timeout(5000), dependencies),
            /reachable public radio stream/,
          );
          await closedProxy(proxies.at(-1)!);
        }
        assert.ok(checked.includes("127.0.0.1"));
        assert.equal(privateContacts, 0);
        assert.equal(released, 3);
      },
    );
  },
);
