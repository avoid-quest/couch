import {
  createAudioDataSequencer,
  interleaveAudioData,
  isCaptureClockTimestamp,
  rebaseAudioDataTimestamp,
} from "@avoid.quest/media/capture";
import { SecureRandom } from "effect/crypto";
type FromPage =
  | { frame: AudioData; timeOrigin: number }
  | { frame?: undefined; url: string };
let socket: WebSocket | undefined,
  stopped = false;
let sequence = 0,
  lostAt = -Infinity,
  troubleAt = 0;
const sequencer = createAudioDataSequencer();
const fail = (reason: unknown) => {
  if (!stopped)
    postMessage({
      error:
        reason instanceof Error
          ? reason.message
          : "Timestamped audio capture failed.",
    });
  stopped = true;
  socket?.close();
};
// oxlint-disable-next-line unicorn/prefer-add-event-listener -- A worker has one listener, and this file is all there is in it.
self.onmessage = async (event: MessageEvent<FromPage>) => {
  if (event.data.frame) {
    const frame = event.data.frame;
    try {
      if (stopped || socket?.readyState !== WebSocket.OPEN) return;
      const connection = socket;
      const timestamp = rebaseAudioDataTimestamp(
        frame.timestamp,
        event.data.timeOrigin
      );
      if (!isCaptureClockTimestamp(timestamp))
        throw new Error(
          "Capture timestamps do not use this browser's monotonic clock."
        );
      const step = sequencer.next({
        timestamp,
        sampleRate: frame.sampleRate,
        numberOfChannels: frame.numberOfChannels,
        numberOfFrames: frame.numberOfFrames,
      });
      if (!step.ok)
        throw new Error(
          step.reason === "FORMAT_CHANGED"
            ? "The capture format changed. Start sharing again."
            : "The audio input's capture clock was interrupted."
        );
      const rate = step.format.sampleRate;
      const { channels: sent, samples } = interleaveAudioData(frame, 2);
      for (let start = 0; start < frame.numberOfFrames; start += 4096) {
        const frames = Math.min(4096, frame.numberOfFrames - start),
          buffer = new ArrayBuffer(40 + frames * sent * 4),
          view = new DataView(buffer);
        view.setUint32(0, 0x31414343, true);
        view.setUint8(4, sent);
        view.setUint8(5, 1);
        view.setUint16(6, 40, true);
        view.setUint32(8, rate, true);
        view.setUint32(12, sequence++, true);
        view.setBigUint64(16, BigInt(step.position + start), true);
        view.setBigInt64(
          24,
          BigInt(Math.round(step.timestamp + (start / rate) * 1e6)),
          true
        );
        view.setUint32(32, frames, true);
        new Float32Array(buffer, 40).set(
          samples.subarray(start * sent, (start + frames) * sent)
        );
        if (connection.bufferedAmount + buffer.byteLength <= 192_000)
          connection.send(buffer);
        else {
          const now = performance.now();
          if (now - lostAt > 4000) troubleAt = now;
          lostAt = now;
          if (now - troubleAt > 4000)
            throw new Error(
              "The connection cannot keep up with audio capture."
            );
        }
      }
      postMessage({ consumed: true });
    } catch (error) {
      fail(error);
    } finally {
      frame.close();
    }
    return;
  }
  try {
    socket = new WebSocket(event.data.url);
    const connection = socket;
    await new Promise<void>((resolve, reject) => {
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
      connection.onopen = () => resolve();
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
      connection.onerror = () =>
        reject(new Error("The capture upload could not connect."));
    });
    let best = { rttUs: Infinity, offsetUs: 0 };
    for (let i = 0; i < 5; i++) {
      const clientUs = Math.round(performance.now() * 1000);
      // oxlint-disable-next-line no-await-in-loop -- Each reading of the clock follows the one before it, so that none is held up by another.
      const sample = await new Promise<{ serverUs: number }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("The capture clock exchange timed out.")),
            2000
          );
          // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
          connection.onmessage = (answer) => {
            try {
              const reply = JSON.parse(answer.data);
              if (reply.type === "error") throw new Error(reply.error);
              if (reply.type !== "clock" || reply.clientUs !== clientUs) return;
              clearTimeout(timer);
              resolve(reply);
            } catch (error) {
              clearTimeout(timer);
              reject(error);
            }
          };
          connection.send(JSON.stringify({ type: "clock", clientUs }));
        }
      );
      const now = Math.round(performance.now() * 1000),
        rttUs = now - clientUs;
      if (rttUs < best.rttUs)
        best = {
          rttUs,
          offsetUs: Math.round(sample.serverUs - (now + clientUs) / 2),
        };
    }
    if (best.rttUs > 100_000)
      throw new Error("The capture connection is too slow to synchronize.");
    connection.send(
      JSON.stringify({
        type: "start",
        generation: SecureRandom.uuidV4Unsafe(),
        ...best,
      })
    );
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
    connection.onmessage = (answer) => {
      try {
        const message = JSON.parse(answer.data);
        if (message.type === "error") fail(new Error(message.error));
      } catch (error) {
        fail(error);
      }
    };
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
    connection.onerror = () =>
      fail(new Error("The capture upload disconnected."));
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
    connection.onclose = () =>
      fail(new Error("Couch stopped the capture upload."));
    postMessage({ ready: true });
  } catch (error) {
    fail(error);
  }
};
