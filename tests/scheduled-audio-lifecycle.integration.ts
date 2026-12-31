import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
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

// A group whose FFmpegs are the test's own, and a source that answers.
async function programme(t: TestContext) {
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
  return { group, states, errors, children, url, requested: () => requested };
}

test("retired FFmpeg stderr, error and close cannot change the replacement programme", async (t) => {
  const { group, states, errors, children, url, requested } = await programme(t);
  group.send({ type: "load", playbackId: "A", source: url });
  await until(() => requested() >= 1 && children.length > 0);
  // Flush the source/helper continuation, using the actual module's state publication.
  children[0]!.stderr.write("Duration: 00:00:12.00\n");
  group.members([{ deviceId: "unconnected", level: 90 }]);
  assert.equal(states.at(-1)!.duration, 12, "current run metadata remains valid");
  group.send({ type: "load", playbackId: "B", source: url, radio: true });
  await until(() => requested() >= 2 && children.length >= 2);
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

test("what comes next is decoded while its forerunner plays, and heard of only at its turn", async (t) => {
  const { group, states, children, url } = await programme(t),
    // A second of silence as FFmpeg gives it on the PCM wire.
    decodes = (child: (typeof children)[number]) => child.stdio[3]!.write(Buffer.alloc(192_000));
  group.send({ type: "load", playbackId: "A", source: url });
  await until(() => children.length === 1);
  group.send({ type: "next", load: { type: "load", playbackId: "B", source: `${url}?b` } });
  await until(() => children.length === 2);
  decodes(children[1]!);
  children[1]!.stderr.write("Duration: 00:00:25.00\n");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(states.every(({ playbackId }) => playbackId === "A"));
  group.send({ type: "load", playbackId: "B", source: `${url}?b` });
  assert.equal(states.at(-1)!.playbackId, "B");
  assert.equal(states.at(-1)!.duration, 25);
  assert.equal(children.length, 2, "it isn't opened again");

  // One that fails says nothing, and is opened again at its turn.
  group.send({ type: "next", load: { type: "load", playbackId: "C", source: `${url}?c` } });
  await until(() => children.length === 3);
  children[2]!.emit("close", 1);
  assert.equal(states.at(-1)!.playbackId, "B");
  assert.notEqual(states.at(-1)!.status, "error");
  group.send({ type: "load", playbackId: "C", source: `${url}?c` });
  await until(() => children.length === 4);

  // A press on what plays ends what was made ready.
  group.send({ type: "next", load: { type: "load", playbackId: "D", source: `${url}?d` } });
  await until(() => children.length === 5);
  const kill = t.mock.method(children[4]!, "kill", () => true);
  group.send({ type: "pause", playbackId: "C", paused: true });
  assert.equal(kill.mock.callCount(), 1);
  assert.equal(states.at(-1)!.status, "paused");
});

test("an item that fails takes what was made ready after it along", async (t) => {
  const { group, states, children, url } = await programme(t);
  group.send({ type: "load", playbackId: "A", source: url });
  await until(() => children.length === 1);
  group.send({ type: "next", load: { type: "load", playbackId: "B", source: `${url}?b` } });
  await until(() => children.length === 2);
  const kill = t.mock.method(children[1]!, "kill", () => true);
  children[0]!.emit("close", 1);
  assert.equal(states.at(-1)!.status, "error");
  assert.equal(kill.mock.callCount(), 1);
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

// Core sends what is ready within the report of the end.
test("a group without sound goes on with an item that is ready at once", async (t) => {
  const states: PlayerState[] = [],
    source = "https://media.example/film.mp4";
  const audio = createScheduledAudio({ name: "Couch", admit: () => false, changed() {} });
  const group = audio.group("film", (state) => {
    states.push(state);
    if (state.status === "ended")
      group.send({ type: "load", playbackId: "next", source, duration: 60 });
  });
  t.after(async () => {
    group.close();
    await audio.close();
  });
  group.send({ type: "load", playbackId: "last", source, duration: 0.3 });
  await until(() => states.at(-1)?.playbackId === "next" && states.at(-1)?.status === "playing");
});
