import { ownMemory } from "./audio-packets";
import { validateCapturePacket, type CaptureAudioPacket } from "./capture-audio";
import { openCaptureEncoder, openResampler, wireRate } from "./capture-encoder";

type Wire = "opus" | "pcm";
type Event =
  | { type: "chunk"; wire: Wire; at: number; duration: number; data: Buffer }
  // longerUs: how much longer this capture's blocks take to fill than the last one's did; negative when shorter.
  | { type: "reset"; longerUs: number }
  | { type: "error"; error: string };

// Live's Opus packets are 5 ms: each listener's delay includes a whole packet's fill. Smaller than the spec's 15 ms
// chunks, at three times the packets and encrypted writes per listener.
const livePacketMs = 5;
// A relaxed capture plays a second or more late, so it uses the relaxed decoder's chunks (scheduled-audio.ts): 60 ms
// Opus packets, the longest Opus has, and 100 ms of PCM: far fewer writes per speaker than Live's.
const relaxedPacketMs = 60,
  relaxedPcmMs = 100;
// Live's PCM blocks that wait for a worker that fell behind share chunks of up to this.
const sharedPcmMs = 10;
// Capture times this far off the sample count are jitter: the players follow stamps only past 1 ms.
const joinUs = 1000;
const bytesPerMs = (wireRate / 1000) * 4,
  lengthMs = (sound: Float32Array) => (sound.length / 2 / wireRate) * 1000;

// Mono plays on both sides at its own level, as it does on a lone Device.
function stereo({ pcm, channels }: CaptureAudioPacket) {
  if (channels === 2) return pcm;
  const both = new Float32Array(pcm.length * 2);
  for (let i = 0; i < both.length; i++) both[i] = pcm[i >> 1]!;
  return both;
}
function pcm16(sound: Float32Array) {
  const samples = new Int16Array(sound.length);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Math.max(-32_768, Math.min(32_767, Math.round(sound[i]! * 32_768)));
  return Buffer.from(samples.buffer);
}

// Cuts sound into frames of one length, each with the capture time of its first sample.
function framesOf(ms: number, send: (frame: Float32Array, at: number) => void) {
  const frame = new Float32Array((ms / 1000) * wireRate * 2);
  let filled = 0,
    at = 0;
  return {
    add(sound: Float32Array, soundAt: number) {
      for (let from = 0; from < sound.length;) {
        if (!filled) at = soundAt + (from / 2 / wireRate) * 1e6;
        const part = sound.subarray(from, from + frame.length - filled);
        frame.set(part, filled);
        filled += part.length;
        from += part.length;
        if (filled < frame.length) return;
        filled = 0;
        send(frame, at);
      }
    },
    // A frame has one time, so one with sound from both sides of a cut is left out.
    cut: () => void (filled = 0),
  };
}

/** Native/browser float PCM -> standard Sendspin formats, in this thread. */
export function createScheduledCapture(failed: (error: string) => void, relaxed = false) {
  const packetMs = relaxed ? relaxedPacketMs : livePacketMs;
  const listeners = new Set<(event: Event) => void>();
  let closed = false,
    error: string | undefined,
    encoder: ReturnType<typeof openCaptureEncoder> | undefined,
    resampler = openResampler(wireRate);
  let format: CaptureAudioPacket | undefined,
    nextSample = 0,
    sequence = -1;
  const emit = (event: Event) => {
    for (const listener of listeners) listener(event);
  };
  const stop = () => {
    // All captures' encoders share one memory. After a fault in it this can fail too, and must end nobody else's sound.
    encoder?.then((opus) => opus.free()).catch(() => {});
    encoder = undefined;
    arrived = [];
  };
  const fail = (message: string) => {
    if (closed || error) return;
    error = message;
    stop();
    emit({ type: "error", error });
    failed(error);
  };
  const failWith = (reason: unknown) =>
    fail(reason instanceof Error ? reason.message : "Invalid capture audio.");
  const attempt = (work: () => void) => {
    try {
      work();
    } catch (reason) {
      failWith(reason);
    }
  };
  const packets = framesOf(packetMs, (frame, at) => {
      const opening = encoder!,
        sound = frame.slice();
      // While it loads the packets wait, and they leave in order: a promise calls back in the order it was asked.
      void opening.then((opus) => {
        if (encoder !== opening) return;
        attempt(() =>
          emit({
            type: "chunk",
            wire: "opus",
            // A packet begins this much before the frame it's made of: the encoder looks ahead.
            at: Math.round(at - (opus.getLookahead() / wireRate) * 1e6),
            duration: packetMs * 1000,
            data: ownMemory(opus.encodeFloat(sound)),
          }),
        );
      }, failWith);
    }),
    relaxedPcm = framesOf(relaxedPcmMs, (frame, at) =>
      emit({
        type: "chunk",
        wire: "pcm",
        at: Math.round(at),
        duration: relaxedPcmMs * 1000,
        data: pcm16(frame),
      }),
    );
  // Live's PCM: each block leaves alone and whole. It has arrived, so cutting it saves no time, and its tail's stamp
  // could pass the next block's by the jitter of capture times, which the SDK's player would play in that order.
  // When a crowd of listeners makes the worker fall behind, the blocks it reads together share chunks: fewer writes
  // let it catch up. They leave before their Opus is encoded, as whoever plays PCM is the nearest.
  let arrived: { sound: Float32Array; at: number }[] = [];
  const sendArrived = () => {
    const blocks = arrived;
    arrived = [];
    let at = 0,
      parts: Buffer[] = [],
      ms = 0;
    const send = () => {
      if (!ms) return;
      const data = ownMemory(Buffer.concat(parts));
      emit({ type: "chunk", wire: "pcm", at, duration: (data.length / bytesPerMs) * 1000, data });
      parts = [];
      ms = 0;
    };
    for (const block of blocks) {
      const blockMs = lengthMs(block.sound);
      // A block shares a chunk's stamp only where its own time follows the samples before it.
      if (ms + blockMs > sharedPcmMs || Math.abs(block.at - at - ms * 1000) > joinUs) send();
      if (!ms) at = Math.round(block.at);
      parts.push(pcm16(block.sound));
      ms += blockMs;
    }
    send();
    for (const { sound, at } of blocks) packets.add(sound, at);
  };
  const convert = (packet: CaptureAudioPacket) => {
    const sound = resampler.resample(stereo(packet)),
      at = packet.capturedAtUs - resampler.delayUs;
    if (relaxed) {
      relaxedPcm.add(sound, at);
      packets.add(sound, at);
      return;
    }
    if (!arrived.length) queueMicrotask(() => attempt(sendArrived));
    arrived.push({ sound, at });
  };
  const cut = () => {
    sendArrived();
    packets.cut();
    relaxedPcm.cut();
  };
  return {
    write(packet: CaptureAudioPacket) {
      if (closed || error) return false;
      try {
        validateCapturePacket(packet);
        if (format?.generation !== packet.generation) {
          if (packet.sequence !== 0 || packet.samplePosition !== 0)
            throw new Error("A capture generation must start at sample zero.");
          const blockUs = ({ pcm, channels, sampleRate }: CaptureAudioPacket) =>
            Math.round((pcm.length / channels / sampleRate) * 1e6);
          const longerUs = format ? blockUs(packet) - blockUs(format) : 0;
          stop();
          cut();
          format = packet;
          sequence = -1;
          nextSample = 0;
          resampler = openResampler(packet.sampleRate);
          encoder = openCaptureEncoder((packetMs / 1000) * wireRate, !relaxed);
          encoder.catch(failWith);
          emit({ type: "reset", longerUs });
        }
        if (packet.sampleRate !== format!.sampleRate || packet.channels !== format!.channels)
          throw new Error("Capture format changed without a new generation.");
        const gap = packet.samplePosition - nextSample;
        if (packet.sequence <= sequence || gap < 0)
          throw new Error("Capture samples are missing or out of order.");
        sequence = packet.sequence;
        nextSample = packet.samplePosition + packet.pcm.length / packet.channels;
        // Silence for missing samples, a packet at a time. After a tenth of a second all that was begun has ended in it:
        // players place what follows by its time, and other shares needn't wait for the rest of one's hole. Couch's
        // player in a group ignores a step in the times of less than 0.2 s: there a hole is only cut where it leaves a longer one.
        const frame = Math.floor((packet.sampleRate * livePacketMs) / 1000),
          silence = relaxed && gap <= packet.sampleRate / 2 ? gap : packet.sampleRate / 10;
        let left = gap;
        for (; left > 0 && gap - left < silence; left -= frame)
          convert({
            ...packet,
            capturedAtUs: packet.capturedAtUs - (left / packet.sampleRate) * 1e6,
            pcm: new Float32Array(Math.min(left, frame) * packet.channels),
          });
        if (left > 0) cut();
        convert(packet);
        return !closed && !error;
      } catch (reason) {
        failWith(reason);
        return false;
      }
    },
    subscribe(listener: (event: Event) => void) {
      listeners.add(listener);
      if (error)
        queueMicrotask(() => {
          if (listeners.has(listener)) listener({ type: "error", error: error! });
        });
      return () => {
        listeners.delete(listener);
      };
    },
    fail,
    close() {
      closed = true;
      stop();
      listeners.clear();
    },
  };
}
