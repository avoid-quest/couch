import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";

import { AudioCodec, Roles, SendspinClient } from "@sonn-audio/node-sendspin";

import { resultOk, resultRefused } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present } from "./values.fixture";

const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
const publication = {
  type: "publishLive",
  sourceId: "concert",
  uploadToken: "1".repeat(64),
  kind: "microphone",
  audio: true,
  video: false,
  audioDelivery: "pcm",
  intent: "live",
} as const;
const signal = (_position: number, channel: number) => (channel ? -0.25 : 0.25);
const counted =
  (level: number) =>
  (position: number, channel: number): number =>
    channel ? Math.floor(position / 240) / 32768 : level;
type Frame = { at: number; bytes: Buffer };
const delays = (frames: Frame[], origin = 0) =>
  frames.map((frame) => frame.at - origin - frame.bytes.readInt16LE(2) * 5_000);
const movedUs = 50_000;
const moves = (frames: Frame[]) =>
  delays(frames).flatMap((delay, i, all) =>
    i && Math.abs(delay - present(all[i - 1])) >= movedUs ? [i] : []
  );

async function fixture(t: TestContext) {
  const f = await liveFixture({
    media: { ffmpeg, recording: new Uint8Array() },
  });
  const clients: SendspinClient[] = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.disconnect()));
    await f.close();
  });
  const host = await f.connect(-1);
  const listener = async (
    index: number,
    codec = AudioCodec.PCM,
    minBufferMs: number | null = 150
  ) => {
    const identity = present(f.identities[index]);
    const client = new SendspinClient(
      identity.id,
      "Lifecycle listener",
      [Roles.PLAYER],
      {
        encryption: { identity: identity.key, suite: "25519_AESGCM_SHA256" },
        playerSupport: {
          supported_formats: [
            { codec, channels: 2, sample_rate: 48000, bit_depth: 16 },
          ],
          buffer_capacity: 1 << 20,
          supported_commands: [],
        },
      }
    );
    clients.push(client);
    if (minBufferMs === null) {
      // oxlint-disable-next-line typescript/no-unsafe-assignment -- The library keeps this to itself, so it has no type.
      const full: () => object = client["fullPlayerState"];
      Object.assign(client, {
        fullPlayerState: () => ({
          ...full.call(client),
          min_buffer_ms: undefined,
        }),
      });
    }
    const frames: {
      at: number;
      bytes: Buffer;
      codec: AudioCodec;
      clears: number;
    }[] = [];
    let starts = 0,
      clears = 0,
      ends = 0;
    client.addStreamStartListener(() => starts++);
    client.addStreamClearListener(() => clears++);
    client.addStreamEndListener(() => ends++);
    client.addAudioChunkListener((at, bytes, format) =>
      frames.push({
        at,
        bytes: Buffer.from(bytes),
        codec: format.codec,
        clears,
      })
    );
    await client.connect(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`,
      { timeoutMs: 15_000 }
    );
    if (minBufferMs !== null)
      await client.sendPlayerState({ min_buffer_ms: minBufferMs });
    return {
      client,
      frames,
      get starts() {
        return starts;
      },
      get clears() {
        return clears;
      },
      get ends() {
        return ends;
      },
    };
  };
  return {
    ...f,
    get hub() {
      return f.hub;
    },
    host,
    listener,
  };
}

void test(
  "each Receiver plays at its own need; one Receiver's need, or its leaving, moves nobody else",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      other = await f.connect(2);
    const fast = await f.listener(1, AudioCodec.PCM, 65),
      slow = await f.listener(2, AudioCodec.PCM, 150);
    await slow.client.sendPlayerState({ static_delay_ms: 10 });
    resultOk(await f.host.command(publication));
    for (const receiver of [f.receiver, other])
      resultOk(
        await receiver.command({
          type: "playLive",
          sourceId: "concert",
          deviceId: receiver.id,
        })
      );
    const input = await f.streamCapture(f.host, "concert", -1, counted(0.25));
    await until(() => Math.min(fast.frames.length, slow.frames.length) > 20);
    assert.deepEqual(moves(fast.frames), []);
    assert.deepEqual(moves(slow.frames), []);
    const [fastStep] = delays(fast.frames, input.origin),
      [slowStep] = delays(slow.frames, input.origin);
    assert.ok(
      present(fastStep) > 65_000 && present(fastStep) % 1_000 === 0,
      `its own need, not ${fastStep} µs`
    );
    assert.ok(
      present(slowStep) >= present(fastStep) + 75_000 &&
        present(slowStep) % 1_000 === 0,
      `not ${slowStep} µs`
    );
    assert.ok(
      [...fast.frames, ...slow.frames].every(
        (frame) => frame.bytes.readInt16LE(0) === 8192
      ),
      "the same samples, stamped by each listener's need"
    );

    await fast.client.sendPlayerState({ min_buffer_ms: 205 });
    await until(() => moves(fast.frames).length > 0);
    assert.deepEqual(
      moves(slow.frames),
      [],
      "one Receiver's need moves nobody else"
    );

    resultOk(
      await f.receiver.command({
        type: "leave",
        playbackId: present(f.receiver.state.player.playbackId),
      })
    );
    const before = slow.frames.length;
    await until(() => slow.frames.length > before + 20);
    assert.deepEqual(moves(slow.frames), [], "leaving moves nobody else");
  }
);

void test(
  "a listener that connects again starts at its new need, not where its last session played",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      first = await f.listener(1, AudioCodec.PCM, 205);
    resultOk(await f.host.command(publication));
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    const input = await f.streamCapture(f.host, "concert", -1, counted(0.25));
    await until(() => first.frames.length > 20);
    const earlier = present(delays(first.frames, input.origin)[0]);
    await first.client.disconnect();
    const again = await f.listener(1, AudioCodec.PCM, 65);
    await until(() => again.frames.length > 20);
    const step = present(delays(again.frames, input.origin).at(-1));
    assert.ok(
      step <= earlier - 100_000,
      `its new need, not ${step} µs after ${earlier} µs`
    );
  }
);

void test(
  "two Live shares keep distinct samples, audiences and buffers when one publisher crashes",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      secondHost = await f.connect(-1),
      other = await f.connect(2);
    const first = await f.listener(1, AudioCodec.PCM, 100),
      second = await f.listener(2, AudioCodec.PCM, 4_000);
    resultOk(await f.host.command(publication));
    resultOk(
      await secondHost.command({ ...publication, sourceId: "other-concert" })
    );
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    resultOk(
      await other.command({
        type: "playLive",
        sourceId: "other-concert",
        deviceId: other.id,
      })
    );
    const input = await f.streamCapture(f.host, "concert", -1, counted(0.25));
    const otherInput = await f.streamCapture(
      secondHost,
      "other-concert",
      -1,
      counted(-0.5)
    );
    await until(() => Math.min(first.frames.length, second.frames.length) > 20);
    assert.notEqual(f.receiver.state.playback, other.state.playback);
    assert.deepEqual(
      f.receiver.state.outputs?.map((output) => output.deviceId),
      [f.receiver.id]
    );
    assert.deepEqual(
      other.state.outputs?.map((output) => output.deviceId),
      [other.id]
    );
    const firstStep = present(delays(first.frames, input.origin)[0]),
      step = present(delays(second.frames, otherInput.origin).at(-1));
    assert.deepEqual(moves(first.frames), []);
    assert.ok(
      firstStep < 4_000_000,
      `another share's larger buffer does not delay this audience, not ${firstStep} µs`
    );
    assert.ok(
      step > 4_000_000 && step % 1_000 === 0,
      `its own need, not ${step} µs`
    );
    assert.ok(
      first.frames.every((frame) => frame.bytes.readInt16LE(0) === 8192)
    );
    assert.ok(
      second.frames.every((frame) => frame.bytes.readInt16LE(0) === -16384)
    );
    const before = second.frames.length,
      clears = second.clears,
      playback = other.state.playback;
    f.host.socket.terminate();
    await until(
      () =>
        first.ends === 1 &&
        !f.receiver.state.liveSources?.some((source) => source.id === "concert")
    );
    const stopped = first.frames.length;
    await until(() => second.frames.length > before + 40);
    assert.equal(
      first.frames.length,
      stopped,
      "no samples arrive after the crashed publication ends"
    );
    assert.equal(second.clears, clears);
    assert.equal(second.ends, 0);
    assert.equal(second.starts, 1);
    assert.deepEqual(moves(second.frames.slice(before - 1)), []);
    assert.equal(other.state.playback, playback);
    assert.deepEqual(
      other.state.liveSources?.map((source) => source.id),
      ["other-concert"]
    );
    resultRefused(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
  }
);

void test(
  "Couch's own listener gets each chunk at once to find its place itself, and another plays at the need it declares",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      other = await f.connect(2),
      own = await f.listener(2, AudioCodec.PCM, 0);
    resultOk(await f.host.command(publication));
    resultOk(
      await other.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: other.id,
      })
    );
    const input = await f.streamCapture(f.host, "concert", -1, counted(0.25));
    await until(() => own.frames.length > 200);
    await until(
      () =>
        other.state.playbacks
          ?.flatMap((playback) => playback.outputs)
          .find((output) => output.deviceId === other.id)?.state === "playing"
    );
    const listener = await f.listener(1, AudioCodec.PCM, 65);
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    await until(() => listener.frames.length > 20);
    assert.deepEqual(moves(listener.frames), []);
    const step = present(delays(listener.frames, input.origin)[0]);
    assert.ok(
      step > 65_000 && step % 1_000 === 0,
      `its own need, not ${step} µs`
    );
    await until(
      () =>
        f.receiver.state.player.status === "playing" &&
        !f.receiver.state.player.buffering
    );
    assert.equal(delays(own.frames, input.origin)[0], 200_000);
    assert.deepEqual(moves(own.frames), []);
    assert.equal(own.clears, 0);
  }
);

void test(
  "stopping a Live share before its listener connects cannot enroll it in a replacement publication",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      other = await f.connect(2),
      healthy = await f.listener(2);
    resultOk(await f.host.command(publication));
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    await until(() =>
      f.receiver.messages.some(
        (message) => message.type === "sendspin" && message.listen
      )
    );
    resultOk(await f.host.command({ type: "endLive", sourceId: "concert" }));
    const late = await f.listener(1);
    resultOk(await f.host.command(publication));
    resultOk(
      await other.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: other.id,
      })
    );
    await f.streamCapture(f.host, "concert", -1, signal);
    await until(() => healthy.frames.length > 40);
    assert.equal(
      late.frames.length,
      0,
      "a delayed connection cannot retain the ended publication's audience grant"
    );
    assert.equal(late.starts, 0);
    assert.equal(
      f.receiver.state.queue.some((entry) => entry.liveSourceId === "concert"),
      false
    );
    assert.equal(f.receiver.state.controls?.leave, false);
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    await until(() => late.frames.length > 20);
    assert.equal(
      f.receiver.state.playback,
      other.state.playback,
      "an explicit new Join still works"
    );
  }
);

void test(
  "an abruptly dropped upload can be replaced without changing its Live audience",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      player = await f.listener(1);
    resultOk(await f.host.command(publication));
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    const first = await f.streamCapture(f.host, "concert", -1, signal);
    await until(() => player.frames.length > 20);
    const playback = f.receiver.state.playback,
      clears = player.clears;
    const closed = once(first.upload, "close");
    first.upload.terminate();
    await closed;
    await f.streamCapture(f.host, "concert", -1, () => -0.5);
    await until(
      () => player.frames.filter((frame) => frame.clears > clears).length > 20
    );
    const resumed = player.frames.filter((frame) => frame.clears > clears);
    assert.equal(
      player.ends,
      0,
      "replacing a transport does not end the publication"
    );
    assert.equal(player.clears, clears + 1);
    assert.ok(
      resumed.every(
        (frame) =>
          frame.bytes.readInt16LE(0) === -16384 &&
          frame.bytes.readInt16LE(2) === -16384
      )
    );
    assert.equal(f.receiver.state.playback, playback);
    assert.equal(f.receiver.state.player.error, null);
  }
);

void test(
  "a player that declares no buffer plays at Core's input side",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      player = await f.listener(1, AudioCodec.PCM, null);
    resultOk(await f.host.command(publication));
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    const input = await f.streamCapture(f.host, "concert", -1, counted(0.25));
    await until(() => player.frames.length > 20);
    const step = present(delays(player.frames, input.origin)[0]);
    assert.ok(step > 0 && step % 1_000 === 0, `its input side, not ${step} µs`);
  }
);

void test(
  "a replaced upload keeps each listener at its place while Core measures again",
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t),
      player = await f.listener(1, AudioCodec.PCM, 65);
    resultOk(await f.host.command(publication));
    resultOk(
      await f.receiver.command({
        type: "playLive",
        sourceId: "concert",
        deviceId: f.receiver.id,
      })
    );
    const first = await f.streamCapture(f.host, "concert", -1, counted(0.25));
    await until(() => player.frames.length > 20);
    const clears = player.clears,
      closed = once(first.upload, "close");
    first.upload.terminate();
    await closed;
    const place = delays(player.frames, first.origin).at(-1);
    const second = await f.streamCapture(f.host, "concert", -1, counted(-0.25));
    await until(
      () => player.frames.filter((frame) => frame.clears > clears).length > 20
    );
    const resumed = player.frames.filter((frame) => frame.clears > clears);
    assert.ok(
      present(resumed[0]).bytes.readInt16LE(2) < 120,
      "it resumes with the new capture's start"
    );
    assert.equal(delays(resumed, second.origin)[0], place);
  }
);
