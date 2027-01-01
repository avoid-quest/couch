import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import dns from "node:dns";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { setImmediate as immediate } from "node:timers/promises";

import { ControllerError } from "../src/server/devices";
import {
  createSongIdentification,
  sampleSound,
} from "../src/server/identify-song";
import { createPublicMediaProxy } from "../src/server/public-media-proxy";
import { lookupPublic } from "../src/server/public-network";
import { SongRecognitionError } from "../src/server/song-recognition";
import { openDatabase } from "../src/server/sqlite";
import type { IdentifiedSong } from "../src/shared/identified-song";
import {
  authorityFixture,
  resultOk,
  until,
  resultRefused,
} from "./hub-authority.fixture";
import {
  present,
  closed,
  listening,
  connects,
  statusOf,
  bodyOf,
} from "./values.fixture";

async function readItems(response: Response) {
  const { items } = await bodyOf<{ items: IdentifiedSong[] }>(response);
  return items;
}

for (const privatePlayback of [true, false]) {
  void test(`Core doesn't listen to ${privatePlayback ? "a private Playback" : "a private address"}`, async (t) => {
    const f = await authorityFixture(t);
    t.after(() => f.close());
    t.mock.method(dns.promises, "lookup", () =>
      Promise.resolve([{ address: "127.0.0.1", family: 4 }])
    );
    const phone = await f.connect();
    const tv = await f.connect(present(f.devices[2]));
    const receiver = privatePlayback ? tv : phone;
    resultOk(
      await receiver.command({
        type: "enqueue",
        entry: {
          id: "radio",
          title: "Client-supplied station",
          source: "https://example.com/couch-private-station",
          kind: "radio",
        },
        playNow: true,
        deviceId: receiver.id,
      })
    );
    await until(() => !!receiver.state.player.playbackId);
    const playbackId = present(receiver.state.player.playbackId);
    if (privatePlayback) {
      resultOk(
        await tv.command({
          type: "sharing",
          sharing: { audio: false, video: false },
        })
      );
      resultRefused(
        await phone.command({ type: "pause", playbackId, paused: true })
      );
    }
    let samples = 0;
    const spawn = childProcess.spawn;
    t.mock.method(
      childProcess,
      "spawn",
      (...args: Parameters<typeof spawn>) => {
        if (args[1]?.includes("s16le")) {
          samples++;
          throw new Error("A private source reached the sampler");
        }
        return spawn(...args);
      }
    );
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });
    const response = await f.api(
      "/api/identified-songs",
      present(f.devices[1]).token,
      {
        playbackId,
      }
    );
    assert.equal(
      response.status,
      privatePlayback ? 403 : 409,
      await response.text()
    );
    assert.equal(samples, 0);
    assert.deepEqual(await readItems(await f.api("/api/identified-songs")), []);
  });
}

const playbackId = "playing-now";
const source = "http://127.0.0.1:1/api/relay/playing-now/bytes/signed.mp3";
const playing = (id: string) =>
  Promise.try(() => {
    if (id !== playbackId)
      throw new SongRecognitionError("This isn't playing anymore.", 404);
    return {
      sound: { source, audioStream: 1 },
      heardIn: {
        title: "ARSIDER MARANZATO",
        programme: "ARSIDER",
        mediaId: "media:1",
        position: 2530,
      },
    };
  });
const asking = { playbackId };
const post = (body: unknown = asking, signal?: AbortSignal) =>
  new Request("http://localhost/api/identified-songs", {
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
type Options = Parameters<typeof createSongIdentification>[0];
function createRecognition(options: Partial<Options>) {
  const recognition = createSongIdentification({
    databasePath: ":memory:",
    onChange: () => {},
    authorizePlayback: (_playbackId, _actor, authorize) => authorize,
    playing,
    signal: new AbortController().signal,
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
const history = (
  recognition: ReturnType<typeof createRecognition>,
  authorize = allow
) =>
  recognition.handle(
    new Request("http://localhost/api/identified-songs"),
    authorize
  );

void test("an episode is heard at the second it plays, on its own sound track, and says where to go back to", async () => {
  const track = {
    title: "Found song",
    artist: "Artist",
    provider: "shazam" as const,
  };
  const recognition = createRecognition({
    sample: (sound) =>
      Promise.try(() => {
        assert.deepEqual(sound, { source, audioStream: 1, position: 2530 });
        return { pcm: Buffer.from("audio"), sampledAt: 1_700_000_000_000 };
      }),
    recognize: () => Promise.resolve(track),
  });
  const response = await recognition.handle(post(), allow);
  assert.equal(response.status, 200);
  const entry = await bodyOf<IdentifiedSong>(response);
  const { heardIn } = await playing(playbackId);
  assert.deepEqual(entry.heardIn, heardIn);
  assert.deepEqual(entry.track, track);
  assert.deepEqual(await readItems(await history(recognition)), [entry]);
  assert.equal(JSON.stringify(entry).includes(source), false);
});

void test("recognition is manual, takes only what plays, and returns an uncached no-match observation", async () => {
  let samples = 0,
    matches = 0;
  const audio = Buffer.from("fixture");
  const recognition = createRecognition({
    sample: (_sound, signal) =>
      Promise.try(() => {
        assert.equal(signal.aborted, false);
        samples++;
        return { pcm: audio, sampledAt: 1_700_000_000_000 };
      }),
    recognize: (value) =>
      Promise.try(() => {
        assert.equal(value, audio);
        matches++;
        return null;
      }),
  });
  await immediate();
  assert.equal(samples, 0);
  const put = await recognition.handle(
    new Request("http://localhost/api/identified-songs", { method: "PUT" }),
    allow
  );
  assert.equal(put.status, 405);
  assert.equal(put.headers.get("Allow"), "GET, POST");
  for (const body of [
    null,
    [],
    {},
    { playbackId: 42 },
    { playbackId, url: source },
    { url: source },
  ])
    assert.equal(await statusOf(recognition.handle(post(body), allow)), 400);
  assert.equal(
    await statusOf(recognition.handle(post({ playbackId: "ended" }), allow)),
    404
  );
  assert.equal(
    await statusOf(
      recognition.handle(
        new Request("http://localhost/api/identified-songs", {
          method: "POST",
          body: "{}",
        }),
        allow
      )
    ),
    415
  );
  assert.equal(samples, 0);
  const response = await recognition.handle(post(), allow);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const result = await bodyOf<IdentifiedSong>(response);
  assert.deepEqual(result.requestedBy, requester);
  assert.equal(typeof result.id, "string");
  assert.deepEqual(await readItems(await history(recognition)), [result]);
  assert.equal(result.track, null);
  assert.equal(
    result.sampledAt,
    1_700_000_000_000,
    "the result uses the capture time, not the request time"
  );
  await immediate();
  assert.equal(samples, 1);
  assert.equal(matches, 1);
});

void test("authorization is rechecked before recognition and before returning a recognized song", async (t) => {
  for (const revokedAt of ["sample", "recognize"] as const)
    await t.test(revokedAt, async () => {
      let authorized = true,
        matches = 0;
      const authorize = () => {
        if (!authorized)
          throw new ControllerError(
            "This device was removed. Pair again.",
            401
          );
      };
      const recognition = createRecognition({
        sample: () =>
          Promise.try(() => {
            if (revokedAt === "sample") authorized = false;
            return { pcm: Buffer.from("audio"), sampledAt: Date.now() };
          }),
        recognize: () =>
          Promise.try(() => {
            matches++;
            authorized = false;
            return { title: "Must not escape", provider: "shazam" };
          }),
      });
      const response = await recognition.handle(post(), authorize);
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), {
        error: "This device was removed. Pair again.",
      });
      assert.equal(matches, revokedAt === "sample" ? 0 : 1);
      assert.deepEqual(
        await readItems(await history(recognition)),
        [],
        "Revoked requests must not enter history"
      );
    });
});

for (const revokedAt of [
  "lookup",
  "sample",
  "fingerprint",
  "recognize",
  "error",
] as const) {
  void test(`Playback programme permission is rechecked after ${revokedAt}`, async () => {
    let permitted = true;
    let matches = 0;
    const revoke = () => {
      permitted = false;
    };
    const recognition = createRecognition({
      authorizePlayback: (id, actor, authorize) => {
        assert.equal(id, playbackId);
        assert.deepEqual(actor, requester);
        return () => {
          authorize();
          if (!permitted)
            throw new ControllerError(
              "Others can't control what plays there.",
              403
            );
        };
      },
      playing: async (id) => {
        if (revokedAt === "lookup") revoke();
        return playing(id);
      },
      sample: () =>
        Promise.try(() => {
          if (revokedAt === "sample" || revokedAt === "error") revoke();
          if (revokedAt === "error")
            throw new Error("Sampling failed after consent changed");
          return { pcm: Buffer.from("audio"), sampledAt: Date.now() };
        }),
      recognize: (_pcm, _signal, _request, beforeRequest) =>
        Promise.try(() => {
          if (revokedAt === "fingerprint") revoke();
          beforeRequest?.();
          matches++;
          if (revokedAt === "recognize") revoke();
          return { title: "Must not escape", provider: "shazam" };
        }),
    });
    const response = await recognition.handle(post(), allow);
    assert.equal(response.status, 403);
    assert.equal(matches, revokedAt === "recognize" ? 1 : 0);
    assert.deepEqual(await readItems(await history(recognition)), []);
  });
}

void test("one song that can't be read hides none of the others", async (t) => {
  const directory = await mkdtemp(
    join(tmpdir(), "couch-recognition-unreadable-")
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = join(directory, "couch.sqlite");
  const recognition = createRecognition({
    databasePath,
    sample: () =>
      Promise.resolve({
        pcm: Buffer.from("audio"),
        sampledAt: 1_700_000_000_000,
      }),
    recognize: () => Promise.resolve(null),
  });
  const answer = await recognition.handle(post(), allow);
  const entry = await bodyOf<IdentifiedSong>(answer);
  const db = openDatabase(databasePath);
  db.query("INSERT INTO radio_recognitions VALUES (?, ?, ?)").run(
    "cut",
    1,
    '{"id":'
  );
  db.query("INSERT INTO radio_recognitions VALUES (?, ?, ?)").run(
    "empty",
    2,
    "{}"
  );
  db.close();
  const response = await history(recognition);
  assert.equal(response.status, 200);
  assert.deepEqual(await readItems(response), [entry]);
});

void test("history survives reopening, and keeps what was found when only stations could be identified", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "couch-recognition-history-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = join(directory, "couch.sqlite");
  const track = {
    title: "Found song",
    artist: "The artist",
    provider: "shazam" as const,
  };
  const old = {
    id: "old",
    track,
    sampledAt: 1_600_000_000_000,
    station: {
      id: "01234567-89ab-4cde-8fab-0123456789ab",
      name: "Radio Blackout",
    },
    programme: "ARSIDER",
    requestedBy: requester,
  };
  const db = openDatabase(databasePath);
  db.exec(
    "CREATE TABLE radio_recognitions (id TEXT PRIMARY KEY, sampledAt INTEGER NOT NULL, entry TEXT NOT NULL)"
  );
  db.query("INSERT INTO radio_recognitions VALUES (?, ?, ?)").run(
    old.id,
    old.sampledAt,
    JSON.stringify(old)
  );
  db.close();
  let changes = 0;
  const actor = { deviceId: "phone", name: "Original phone" };
  const options = {
    databasePath,
    onChange: () => {
      changes++;
    },
    sample: () =>
      Promise.resolve({
        pcm: Buffer.from("audio"),
        sampledAt: 1_700_000_000_000,
      }),
    recognize: () => Promise.resolve(track),
  };
  const first = createRecognition(options);
  const answer = await first.handle(post(), allow, actor);
  const entry = await bodyOf<IdentifiedSong>(answer);
  assert.equal(changes, 1);
  actor.name = "Renamed phone";
  first.close();
  const reopened = createRecognition(options);
  const response = await history(reopened);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const { station: _station, programme: _programme, ...kept } = old;
  assert.deepEqual(
    await readItems(response),
    [
      entry,
      { ...kept, heardIn: { title: "Radio Blackout", programme: "ARSIDER" } },
    ],
    "Everything found is kept, newest first"
  );
  assert.equal(entry.requestedBy.name, "Original phone");
  const saved = openDatabase(databasePath);
  const row = saved
    .query<{ entry: string }, [string]>(
      "SELECT entry FROM radio_recognitions WHERE id = ?"
    )
    .get(entry.id);
  saved.close();
  const older: { station: { name: string }; programme: string } = JSON.parse(
    present(row).entry
  );
  assert.deepEqual(
    [older.station.name, older.programme],
    ["ARSIDER MARANZATO", "ARSIDER"],
    "A Couch that knows only stations shows it, too"
  );
  assert.equal(
    await statusOf(
      history(reopened, () => {
        throw new ControllerError("Pair again.", 401);
      })
    ),
    401
  );
  reopened.close();
});

async function listen(server: Server) {
  await listening(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}
const closedProxy = (url: string) =>
  assert.rejects(connects(url), { code: "ECONNREFUSED" });

void test(
  "FFmpeg sampling caps audio and protects nested requests",
  { skip: !process.env.COUCH_TEST_FFMPEG, timeout: 20_000 },
  async (t) => {
    const ffmpeg = present(process.env.COUCH_TEST_FFMPEG);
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
      { maxBuffer: 4 * 1024 * 1024 }
    );
    const film = execFileSync(
      ffmpeg,
      [
        ..."-hide_banner -loglevel error -f lavfi -i sine=frequency=440:sample_rate=16000".split(
          " "
        ),
        ..."-f lavfi -i aevalsrc=sin(2*PI*t*if(lt(t\\,20)\\,440\\,1000)):s=16000".split(
          " "
        ),
        ..."-map 0 -map 1 -t 40 -c:a pcm_s16le -f matroska pipe:1".split(" "),
      ],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    const show = execFileSync(
      ffmpeg,
      "-hide_banner -loglevel error -f lavfi -i sine -t 300 -b:a 128k -f mp3 pipe:1".split(
        " "
      ),
      { maxBuffer: 8 * 1024 * 1024 }
    );
    let privateContacts = 0,
      released = 0;
    const showReads: number[] = [];
    const server = createServer((request, response) => {
      if (request.url === "/show.mp3") {
        const from = Number(
          /^bytes=(?<from>\d+)-/u.exec(request.headers.range ?? "")?.groups
            ?.from ?? 0
        );
        showReads.push(from);
        response.writeHead(206, {
          "Content-Length": show.length - from,
          "Content-Range": `bytes ${from}-${show.length - 1}/${show.length}`,
        });
        response.end(show.subarray(from));
        return;
      }
      if (request.url === "/secret.ts") privateContacts++;
      if (request.url === "/private.m3u8") {
        response.writeHead(200, {
          "Content-Type": "application/vnd.apple.mpegurl",
        });
        response.end(
          `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:12\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:12,\nhttp://127.0.0.1:${port}/secret.ts\n#EXT-X-ENDLIST\n`
        );
        return;
      }
      const body = request.url === "/film.mkv" ? film : input;
      response.writeHead(200, { "Content-Length": body.length });
      response.end(body);
    });
    const port = await listen(server);
    t.after(() => {
      server.closeAllConnections();
      return closed(server);
    });
    const proxies: string[] = [],
      checked: string[] = [];
    let preparedAt = 0;
    const dependencies = {
      helper: () =>
        Promise.resolve({
          path: ffmpeg,
          release() {
            released++;
          },
        }),
      proxy: async (signal: AbortSignal) => {
        const proxy = await createPublicMediaProxy(
          signal,
          undefined,
          async (hostname) => {
            checked.push(hostname);
            return hostname === "radio.test"
              ? [{ address: "127.0.0.1", family: 4 }]
              : lookupPublic(hostname);
          }
        );
        preparedAt = Date.now();
        proxies.push(proxy.url);
        return proxy;
      },
    };
    await t.test(
      "a 15-second stereo source becomes timestamped 12-second 16 kHz mono PCM",
      async () => {
        const { pcm, sampledAt } = await sampleSound(
          { source: `http://radio.test:${port}/radio.wav` },
          AbortSignal.timeout(5000),
          dependencies
        );
        assert.equal(pcm.length, 12 * 16_000 * 2);
        assert.ok(pcm.some((byte) => byte !== 0));
        assert.ok(
          sampledAt >= preparedAt && sampledAt <= Date.now(),
          "capture time excludes helper and proxy preparation"
        );
        assert.equal(released, 1);
        await closedProxy(present(proxies.at(-1)));
      }
    );
    await t.test(
      "a film is heard on its chosen sound track, at the second it plays",
      async () => {
        const { pcm } = await sampleSound(
          {
            source: `http://radio.test:${port}/film.mkv`,
            audioStream: 1,
            position: 24,
          },
          AbortSignal.timeout(5000),
          dependencies
        );
        const crossings = Array.from(
          { length: pcm.length / 2 - 1 },
          (_, index) =>
            Number(
              pcm.readInt16LE(index * 2) < 0 !==
                pcm.readInt16LE(index * 2 + 2) < 0
            )
        ).reduce((sum, crossing) => sum + crossing, 0);
        const hertz = crossings / 2 / (pcm.length / 2 / 16_000);
        assert.ok(Math.abs(hertz - 1000) < 5, `heard ${hertz} Hz`);
        assert.equal(released, 2);
      }
    );
    await t.test(
      "a long show is read where it plays, not from its beginning",
      async () => {
        const { pcm } = await sampleSound(
          { source: `http://radio.test:${port}/show.mp3`, position: 240 },
          AbortSignal.timeout(5000),
          dependencies
        );
        assert.equal(pcm.length, 12 * 16_000 * 2);
        assert.ok(
          Math.abs(present(showReads.at(-1)) / show.length - 240 / 300) < 0.01,
          showReads.join(", ")
        );
      }
    );
    await t.test(
      "private direct streams and HLS children never reach the destination",
      async () => {
        for (const url of [
          `http://127.0.0.1:${port}/secret.ts`,
          `http://radio.test:${port}/private.m3u8`,
        ]) {
          await assert.rejects(
            sampleSound(
              { source: url },
              AbortSignal.timeout(5000),
              dependencies
            ),
            /Couldn't listen to this/u
          );
          await closedProxy(present(proxies.at(-1)));
        }
        assert.ok(checked.includes("127.0.0.1"));
        assert.equal(privateContacts, 0);
        assert.equal(released, 5);
      }
    );
  }
);

void test(
  "who stops or waits too long while Couch listens is told that, not that the sound can't be heard",
  { skip: process.platform === "win32" },
  async (t) => {
    const scratch = await mkdtemp(join(tmpdir(), "couch-listen-"));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const slow = join(scratch, "ffmpeg");
    await writeFile(slow, "#!/bin/sh\nexec sleep 5\n", { mode: 0o755 });
    let released = 0;
    const stop = new AbortController();
    const reason = new Error("The request was canceled.");
    setTimeout(() => stop.abort(reason), 300);
    const relay = "http://127.0.0.1:9/api/relay/room/bytes/sound.mp3";
    await assert.rejects(
      sampleSound({ source: relay }, stop.signal, {
        helper: async () => ({
          path: slow,
          release() {
            released++;
          },
        }),
      }),
      reason
    );
    assert.equal(released, 1);
  }
);
