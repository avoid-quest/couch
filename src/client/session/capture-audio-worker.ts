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
type FromCore = {
  type?: unknown;
  error?: unknown;
  clientUs?: unknown;
  serverUs?: unknown;
};
const messageIn = ({ data }: MessageEvent<string>): FromCore => {
  const message: unknown = JSON.parse(data);
  return typeof message === "object" && message !== null ? message : {};
};
const errorIn = ({ error }: FromCore) =>
  new Error(typeof error === "string" ? error : "");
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
    const opening = Promise.withResolvers<void>();
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
    connection.onopen = () => opening.resolve();
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
    connection.onerror = () =>
      opening.reject(new Error("The capture upload could not connect."));
    await opening.promise;
    let best = { rttUs: Infinity, offsetUs: 0 };
    for (let i = 0; i < 5; i++) {
      const clientUs = Math.round(performance.now() * 1000);
      // oxlint-disable-next-line no-await-in-loop, promise/avoid-new -- Each reading follows the one before it, and an error while it is set up has to refuse it as well.
      const serverUs = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("The capture clock exchange timed out.")),
          2000
        );
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The next step of the connection takes the place of this one.
        connection.onmessage = (answer: MessageEvent<string>) => {
          try {
            const reply = messageIn(answer);
            if (reply.type === "error") throw errorIn(reply);
            if (
              reply.type !== "clock" ||
              reply.clientUs !== clientUs ||
              typeof reply.serverUs !== "number" ||
              !Number.isSafeInteger(reply.serverUs)
            )
              return;
            clearTimeout(timer);
            resolve(reply.serverUs);
          } catch (error) {
            clearTimeout(timer);
            // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- It passes on what was caught, as it was.
            reject(error);
          }
        };
        connection.send(JSON.stringify({ type: "clock", clientUs }));
      });
      const now = Math.round(performance.now() * 1000),
        rttUs = now - clientUs;
      if (rttUs < best.rttUs)
        best = {
          rttUs,
          offsetUs: Math.round(serverUs - (now + clientUs) / 2),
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
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- It takes the place of the step before.
    connection.onmessage = (answer: MessageEvent<string>) => {
      try {
        const message = messageIn(answer);
        if (message.type === "error") fail(errorIn(message));
      } catch (error) {
        fail(error);
      }
    };
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- It takes the place of the step before.
    connection.onerror = () =>
      fail(new Error("The capture upload disconnected."));
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- It takes the place of the step before.
    connection.onclose = () =>
      fail(new Error("Couch stopped the capture upload."));
    postMessage({ ready: true });
  } catch (error) {
    fail(error);
  }
};
