import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createScheduledAudio } from "../src/server/scheduled-audio";
import type { PlayerState } from "../src/shared/protocol";

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5_000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "FFmpeg did not start within five seconds");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("a screen reporting a film's duration before its speakers start keeps seeking available", async (t) => {
  const states: PlayerState[] = [];
  const audio = createScheduledAudio({ name: "Couch", admit: () => false, changed() {} });
  const group = audio.group("film", (state) => states.push(state));
  t.after(async () => {
    group.close();
    await audio.close();
  });
  group.members([
    { deviceId: "screen", level: 100 },
    { deviceId: "speaker", level: 100 },
  ]);
  group.send({
    type: "load",
    playbackId: "film",
    source: "https://media.example/film.mp4",
    paused: true,
  });
  group.duration("film", 635);
  assert.equal(states.at(-1)?.duration, 635);
  assert.equal(states.at(-1)?.seekable, true);
});

test("retired FFmpeg stderr, error and close cannot change the replacement programme", async (t) => {
  const cp = process.getBuiltinModule("node:child_process");
  const children: (ChildProcess & {
    stdout: PassThrough;
    stderr: PassThrough;
    stdio: PassThrough[];
  })[] = [];
  const spawn = cp.spawn;
  cp.spawn = (() => {
    const child = Object.assign(new ChildProcess(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdio: [new PassThrough(), new PassThrough(), new PassThrough(), new PassThrough()],
      kill: () => true,
    });
    children.push(child);
    return child;
  }) as typeof spawn;
  syncBuiltinESMExports();
  const source = createServer((_request, response) => response.end("synthetic source"));
  await new Promise<void>((resolve) => source.listen(0, "127.0.0.1", resolve));
  const states: PlayerState[] = [],
    errors: string[] = [];
  let requested = 0;
  const audio = createScheduledAudio({
    name: "Run ownership",
    admit: () => false,
    changed() {},
    ffmpeg: async () => {
      queueMicrotask(() => requested++);
      return "synthetic-ffmpeg";
    },
    logError: (_id, _source, error) => errors.push(error),
  });
  const group = audio.group("programme", (state) => states.push(state));
  t.after(async () => {
    group.close();
    const closing = audio.close();
    for (const child of children) child.emit("close", 0);
    await closing;
    cp.spawn = spawn;
    syncBuiltinESMExports();
    source.closeAllConnections();
    await new Promise<void>((resolve) => source.close(() => resolve()));
  });
  const url = `http://127.0.0.1:${(source.address() as { port: number }).port}/input`;
  group.members([{ deviceId: "unconnected", level: 100 }]);
  group.send({ type: "load", playbackId: "A", source: url });
  await until(() => requested >= 1 && children.length > 0);
  // Flush the source/helper continuation, using the actual module's state publication.
  children[0]!.stderr.write("Duration: 00:00:12.00\n");
  group.members([{ deviceId: "unconnected", level: 90 }]);
  assert.equal(states.at(-1)!.duration, 12, "current run metadata remains valid");
  group.send({ type: "load", playbackId: "B", source: url, radio: true });
  await until(() => requested >= 2 && children.length >= 2);
  children[0]!.stderr.write("Duration: 00:09:59.00\n");
  children[0]!.emit("error", new Error("retired error"));
  children[0]!.emit("close", 1);
  group.members([{ deviceId: "unconnected", level: 80 }]);
  assert.equal(states.at(-1)!.playbackId, "B");
  assert.equal(states.at(-1)!.duration, null, "A's late Duration must not become B's duration");
  assert.equal(states.at(-1)!.seekable, false);
  assert.deepEqual(errors, []);
  children[1]!.stderr.write("Duration: 00:00:25.00\n");
  group.members([{ deviceId: "unconnected", level: 70 }]);
  assert.equal(states.at(-1)!.duration, 25);
  assert.equal(states.at(-1)!.seekable, false, "current radio metadata retains its seekability");
  children[1]!.emit("close", 1);
  assert.equal(states.at(-1)!.status, "error");
  assert.equal(errors.length, 1, "a current nonzero close still fails its own programme");
});

test("a live picture-only group plays on its plain timeline when the decoder for its clock fails", async (t) => {
  const cp = process.getBuiltinModule("node:child_process");
  const children: ChildProcess[] = [];
  const spawn = cp.spawn;
  cp.spawn = (() => {
    const child = Object.assign(new ChildProcess(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdio: [new PassThrough(), new PassThrough(), new PassThrough(), new PassThrough()],
      kill: () => true,
    });
    children.push(child);
    return child;
  }) as typeof spawn;
  syncBuiltinESMExports();
  const source = createServer((_request, response) => response.end("synthetic source"));
  await new Promise<void>((resolve) => source.listen(0, "127.0.0.1", resolve));
  const states: PlayerState[] = [];
  const audio = createScheduledAudio({
    name: "Clock only",
    admit: () => false,
    changed() {},
    ffmpeg: async () => "synthetic-ffmpeg",
    logError() {},
  });
  const group = audio.group("pictures", (state) => states.push(state));
  t.after(async () => {
    group.close();
    await audio.close();
    cp.spawn = spawn;
    syncBuiltinESMExports();
    source.closeAllConnections();
    await new Promise<void>((resolve) => source.close(() => resolve()));
  });
  const url = `http://127.0.0.1:${(source.address() as { port: number }).port}/live`;
  // No speaker: Core decodes the stream only for the clock its pictures follow.
  group.send({ type: "load", playbackId: "A", source: url, live: true });
  await until(() => children.length > 0);
  // A stream with no sound track (its hasAudio is unknown): FFmpeg finds no audio and exits.
  children[0]!.emit("close", 1);
  await until(() => states.at(-1)?.timeline?.mapping === "unavailable");
  assert.notEqual(states.at(-1)!.status, "error");
  assert.equal(states.at(-1)!.error, null);
  // A speaker joins: the decoder runs again, and its pictures follow the stream's timestamps again.
  group.members([{ deviceId: "speaker", level: 100 }]);
  await until(() => children.length > 1);
  group.members([{ deviceId: "speaker", level: 90 }]);
  assert.equal(states.at(-1)!.volume, 90);
  assert.equal(states.at(-1)!.timeline, undefined);
  children[1]!.emit("close", 1);
});

test("a picture without sound still plays its last second when a room joins", async (t) => {
  const states: PlayerState[] = [];
  const audio = createScheduledAudio({ name: "Couch", admit: () => false, changed() {} });
  const group = audio.group("film", (state) => states.push(state));
  t.after(async () => {
    group.close();
    await audio.close();
  });
  group.send({
    type: "load",
    playbackId: "film",
    source: "https://media.example/film.mp4",
    hasAudio: false,
    duration: 10,
    startPosition: 9.25,
    since: Date.now(),
  });
  await until(() => states.at(-1)?.status !== "loading");
  assert.equal(states.at(-1)?.status, "playing");
});
