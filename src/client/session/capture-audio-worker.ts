// Upload clock exchange and sample serialization run off the UI thread.
// AudioData carries an explicit source-realm performance.timeOrigin across this seam.
import {
  createAudioDataSequencer,
  interleaveAudioData,
  isCaptureClockTimestamp,
  rebaseAudioDataTimestamp,
} from "@avoid.quest/media/capture";
import { SecureRandom } from "effect/crypto";
let socket: WebSocket | undefined,
  stopped = false;
let sequence = 0,
  // When a block was last lost, and since when blocks are: four seconds without a loss end the trouble.
  lostAt = -Infinity,
  troubleAt = 0;
const sequencer = createAudioDataSequencer();
const fail = (reason: unknown) => {
  if (!stopped)
    postMessage({
      error: reason instanceof Error ? reason.message : "Timestamped audio capture failed.",
    });
  stopped = true;
  socket?.close();
};
self.onmessage = async (event) => {
  if (event.data.frame) {
    const frame = event.data.frame as AudioData;
    try {
      if (stopped || socket?.readyState !== WebSocket.OPEN) return;
      const connection = socket;
      const timestamp = rebaseAudioDataTimestamp(frame.timestamp, event.data.timeOrigin);
      if (!isCaptureClockTimestamp(timestamp))
        throw new Error("Capture timestamps do not use this browser's monotonic clock.");
      // Dropped processor frames keep their missing sample positions.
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
            : "The audio input's capture clock was interrupted.",
        );
      const rate = step.format.sampleRate;
      // Core plays stereo: a wider input sends its first two channels, its front pair.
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
        view.setBigInt64(24, BigInt(Math.round(step.timestamp + (start / rate) * 1e6)), true);
        view.setUint32(32, frames, true);
        new Float32Array(buffer, 40).set(samples.subarray(start * sent, (start + frames) * sent));
        // A Core or connection that stands still takes nothing: what there is no room for is lost, and the sample count
        // says so. One that still loses sound four seconds later is too slow for this input.
        if (connection.bufferedAmount + buffer.byteLength <= 192_000) connection.send(buffer);
        else {
          const now = performance.now();
          if (now - lostAt > 4000) troubleAt = now;
          lostAt = now;
          if (now - troubleAt > 4000)
            throw new Error("The connection cannot keep up with audio capture.");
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
      connection.onopen = () => resolve();
      connection.onerror = () => reject(new Error("The capture upload could not connect."));
    });
    let best = { rttUs: Infinity, offsetUs: 0 };
    for (let i = 0; i < 5; i++) {
      const clientUs = Math.round(performance.now() * 1000);
      const sample = await new Promise<{ serverUs: number }>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("The capture clock exchange timed out.")),
          2000,
        );
        connection.onmessage = (event) => {
          try {
            const reply = JSON.parse(event.data);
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
      });
      const now = Math.round(performance.now() * 1000),
        rttUs = now - clientUs;
      if (rttUs < best.rttUs)
        best = { rttUs, offsetUs: Math.round(sample.serverUs - (now + clientUs) / 2) };
    }
    if (best.rttUs > 100_000) throw new Error("The capture connection is too slow to synchronize.");
    connection.send(
      JSON.stringify({ type: "start", generation: SecureRandom.uuidV4Unsafe(), ...best }),
    );
    connection.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === "error") fail(new Error(message.error));
      } catch (error) {
        fail(error);
      }
    };
    connection.onerror = () => fail(new Error("The capture upload disconnected."));
    connection.onclose = () => fail(new Error("Couch stopped the capture upload."));
    postMessage({ ready: true });
  } catch (error) {
    fail(error);
  }
};
