import { spawn, type ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { serverNowUs } from "@sonn-audio/node-sendspin";
import { validateCapturePacket, type CaptureAudioPacket } from "./capture-audio";
import { opusDuration, ownMemory, tsOpusPackets } from "./audio-packets";

export type Ffmpeg = () => Promise<string | { path: string; release: () => void }>;
type Wire = "opus" | "pcm";
type Event =
  | { type: "chunk"; wire: Wire; at: number; duration: number; data: Buffer }
  // longerUs: how much longer this capture's blocks take to fill than the last one's did; negative when shorter.
  | { type: "reset"; longerUs: number }
  | { type: "error"; error: string };

// FFmpeg's own conversion plays mono 3 dB quieter than a browser does alone, so mono is copied to both sides.
// Everything else becomes stereo as FFmpeg mixes it; "downmix" is a stereo pair with other channel names.
export const toStereo =
  "aformat=channel_layouts=stereo|mono|downmix,pan=stereo|FL<FL+FC+DL|FR<FR+FC+DR";

// Streaming IEEE float WAV declares the acquired format and lets the demuxer
// emit ordinary-sized packets instead of raw PCM's fixed 4096-frame reads.
function captureWaveHeader(sampleRate: number, channels: number) {
  const header = Buffer.alloc(58),
    alignment = channels * 4;
  header.write("RIFF", 0);
  header.writeUInt32LE(0xffffffff, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(18, 16);
  header.writeUInt16LE(3, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * alignment, 28);
  header.writeUInt16LE(alignment, 32);
  header.writeUInt16LE(32, 34);
  header.write("fact", 38);
  header.writeUInt32LE(4, 42);
  header.writeUInt32LE(0xffffffff, 46);
  header.write("data", 50);
  header.writeUInt32LE(0xffffffff, 54);
  return header;
}

// Live frames are 5 ms: each listener's delay includes a whole frame's fill, so 20 ms Opus and 15 ms
// PCM frames cost every listener 10 to 15 ms more. Smaller than the spec's 15 ms chunks, at four
// times the packets and encrypted writes per listener, and the player's per-chunk sync correction
// four times as often.
const liveFrameMs = { opus: 5, pcm: 5 };
// Every speaker's Opus, whether of a capture or of a song or film in a group (scheduled-audio.ts).
export const opusBitrate = "320k";
// A capture's is constant: FFmpeg's MPEG-TS muxer holds packets under 170 bytes for up to 120 ms, as variable
// bitrate's in silence are, and Core's input side, which only rises, would keep that delay.
// Couch reads the Opus stream from the one MPEG-TS PID it asks FFmpeg for.
const opusPid = 0x100;
const wireRate = 48_000;
// An encoder that gives nothing back for this long has crashed or stands still.
const stuckMs = 5000;
// Capture times this far off the sample count are jitter: the players follow stamps only past 1 ms.
const joinUs = 1000;

// Interleaved stereo PCM16, mono copied to both sides as toStereo does.
function stereoPcm16({ pcm, channels }: CaptureAudioPacket) {
  const samples = new Int16Array((pcm.length / channels) * 2);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.round(pcm[channels === 1 ? i >> 1 : i]! * 32_768);
    samples[i] = Math.max(-32_768, Math.min(32_767, value));
  }
  return Buffer.from(samples.buffer);
}

/**
 * Native/browser float PCM -> standard Sendspin formats. FFmpeg owns resampling and encoding. A Live
 * capture at 48 kHz needs neither for PCM, so each block goes out as it arrives.
 */
export function createScheduledCapture(
  ffmpeg: Ffmpeg,
  failed: (error: string) => void,
  childStarted?: (child: ChildProcess) => void,
  relaxed = false,
) {
  // Live sends each frame as soon as it is encoded. A relaxed capture plays a second or more late,
  // so it uses the relaxed decoder's chunks (scheduled-audio.ts): 60 ms Opus frames, the longest
  // Opus has, and 100 ms of PCM: far fewer writes per speaker than Live's.
  const opusMs = relaxed ? 60 : liveFrameMs.opus,
    pcmMs = relaxed ? 100 : liveFrameMs.pcm;
  // How far past its output the encoder is fed: more than the frame it's filling, so it never waits for sound that is
  // there, and little that it still has to finish when late.
  const aheadUs = relaxed ? 250_000 : 50_000;
  // Each with how long after its capture it still plays a wire's sound, in µs; -Infinity: nobody there.
  const listeners = new Map<(event: Event) => void, (wire: Wire) => number>();
  let child: ChildProcess | undefined,
    starting = false,
    closed = false,
    attempt = 0,
    error: string | undefined;
  let format: CaptureAudioPacket | undefined,
    nextSample = 0,
    sequence = -1;
  // Sound the encoder hasn't been given: it gets another block while it has less than aheadUs to encode.
  let waiting: CaptureAudioPacket[] = [],
    fedFrames = 0,
    fedTo = 0,
    encodedUs = 0,
    movedAt = 0;
  // What was encoded when sound was first dropped, until the encoder has caught up.
  let behindUs: number | undefined;
  // cut: sound is missing before it.
  let anchors: { offset: number; at: number; cut: boolean }[] = [];
  const passesPcm = () => !relaxed && format!.sampleRate === wireRate;
  const emit = (event: Event) => {
    for (const listener of listeners.keys()) listener(event);
  };
  const fail = (message: string) => {
    if (closed || error) return;
    error = message;
    child?.kill("SIGKILL");
    child = undefined;
    waiting = [];
    arrived = [];
    anchors = [];
    emit({ type: "error", error });
    failed(error);
  };
  // Map encoded sample offsets back to actual capture blocks. A nominal sample
  // timeline alone drifts away from the input's hardware clock over a long share.
  // (Offsets in µs of whole samples are equal within one.)
  const anchorAt = (offset: number) =>
    anchors.findLast((block) => block.offset <= offset + 1) ?? anchors[0]!;
  const cutAfter = (offset: number) =>
    anchors.find((block) => block.cut && block.offset > offset + 1)?.offset ?? Infinity;
  // On a busy computer the encoder falls behind. Sound that nobody can play any more is dropped before it, oldest
  // first: what follows keeps its capture time, so listeners miss that much and are in time again. If sound still gets
  // too old once the encoder has worked through what it held, it can't keep up, and all it gave would come just too late:
  // then all but the newest goes. PCM that needs no encoder goes on. An encoder that gives nothing back ends the share.
  const feed = () => {
    // Only one that runs can be stuck: on a new Couch FFmpeg may still be downloading.
    if (child && waiting.length && performance.now() - movedAt > stuckMs)
      return fail("The capture encoder cannot keep up with audio.");
    const us = 1e6 / format!.sampleRate,
      encoded: Wire[] = passesPcm() ? ["opus"] : ["opus", "pcm"],
      latestUs = Math.max(...[...listeners.values()].flatMap((playsUs) => encoded.map(playsUs))),
      // With no listener there, a second: one may come, and Core measures the input side with it.
      keptUs = latestUs === -Infinity ? 1e6 : latestUs;
    // By its end: a long block's last sound can still play when its first can't.
    const endUs = ({ pcm, channels, capturedAtUs }: CaptureAudioPacket) =>
      capturedAtUs + (pcm.length / channels) * us;
    while (waiting.length > 1 && endUs(waiting[0]!) + keptUs <= serverNowUs()) {
      behindUs ??= encodedUs;
      waiting = waiting.slice(encodedUs - behindUs > aheadUs ? -1 : 1);
    }
    while (child && waiting.length && fedFrames * us - encodedUs < aheadUs) {
      const { pcm, channels, capturedAtUs, samplePosition } = waiting.shift()!;
      anchors.push({
        offset: fedFrames * us,
        at: capturedAtUs,
        cut: fedFrames > 0 && samplePosition !== fedTo,
      });
      child.stdin!.write(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
      fedFrames += pcm.length / channels;
      fedTo = samplePosition + pcm.length / channels;
    }
    if (!waiting.length) behindUs = undefined;
  };
  // Each block leaves alone and whole: it has arrived, so cutting it saves no time, and its tail's stamp could
  // pass the next block's by the jitter of capture times, which the SDK's player would play in that order.
  // When a crowd of listeners makes the worker fall behind, the blocks it reads together share chunks of up to
  // two Live frames: fewer writes let it catch up.
  let arrived: CaptureAudioPacket[] = [];
  const passPcm = (packet: CaptureAudioPacket) => {
    if (!arrived.length) queueMicrotask(sendArrived);
    arrived.push(packet);
  };
  const sendArrived = () => {
    const blocks = arrived;
    arrived = [];
    let at = 0,
      parts: Buffer[] = [],
      bytes = 0;
    const send = () => {
      if (!bytes) return;
      const data = ownMemory(Buffer.concat(parts, bytes));
      emit({ type: "chunk", wire: "pcm", at, duration: (bytes / 192) * 1000, data });
      parts = [];
      bytes = 0;
    };
    for (const block of blocks) {
      const data = stereoPcm16(block);
      // A block shares a chunk's stamp only where its own time follows the samples before it.
      if (
        bytes + data.length > 2 * pcmMs * 192 ||
        Math.abs(block.capturedAtUs - at - (bytes / 192) * 1000) > joinUs
      )
        send();
      if (!bytes) at = Math.round(block.capturedAtUs);
      parts.push(data);
      bytes += data.length;
    }
    send();
  };
  const start = async () => {
    starting = true;
    const generation = attempt,
      input = format!,
      passed = passesPcm();
    let lease: { path: string; release(): void } | undefined;
    try {
      const selected = await ffmpeg();
      lease = typeof selected === "string" ? { path: selected, release() {} } : selected;
      if (closed || error || generation !== attempt) return;
      const process = (child = spawn(
        lease.path,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-probesize",
          "32",
          "-analyzeduration",
          "0",
          "-f",
          "wav",
          "-ignore_length",
          "1",
          "-max_size",
          String((input.sampleRate * input.channels * 4) / 200),
          "-i",
          "pipe:0",
          "-filter_complex",
          `[0:a]aresample=48000:filter_size=64,${toStereo}${passed ? "[opus]" : ",asplit=2[opus][pcm]"}`,
          "-map",
          "[opus]",
          "-c:a",
          "libopus",
          ...(relaxed ? [] : ["-application", "lowdelay"]),
          "-b:a",
          opusBitrate,
          "-vbr",
          "off",
          "-frame_duration",
          String(opusMs),
          // MPEG-TS, not Ogg: FFmpeg's Ogg muxer holds each page until the next one, a whole frame.
          // Each packet gets its own PES; the default gathers 2930 bytes (100+ ms) first.
          "-f",
          "mpegts",
          "-mpegts_start_pid",
          String(opusPid),
          "-pes_payload_size",
          "0",
          "-flush_packets",
          "1",
          "pipe:1",
          ...(passed ? [] : ["-map", "[pcm]", "-c:a", "pcm_s16le", "-f", "s16le", "pipe:3"]),
        ],
        { stdio: ["pipe", "pipe", "pipe", "pipe"] },
      ));
      // Before its pipes are used: without a free file handle it has none, and the error comes later.
      process.on("error", () => {
        if (child === process) fail("Couch could not start the capture encoder.");
      });
      childStarted?.(process);
      process.once("close", lease.release);
      lease = undefined;
      if (!process.stdout) return; // Without pipes it didn't start: the error says so.
      let opusOffset = 0,
        pcmOffset = 0,
        diagnostic = "",
        pcm: Buffer = Buffer.alloc(0);
      const output = (wire: "opus" | "pcm", offset: number, duration: number, data: Buffer) => {
        if (child !== process) return;
        const { offset: from, at } = anchorAt(offset);
        // A packet has one time, so one with sound from both sides of a cut is left out. (PCM ends at a cut.)
        if (cutAfter(offset) >= offset + duration - 1 || wire === "pcm")
          emit({ type: "chunk", wire, at: Math.round(at + offset - from), duration, data });
        if (wire === "opus") opusOffset += duration;
        else pcmOffset += duration;
        // Both outputs may be buffered independently; retain the block that covers
        // the earlier cursor and the blocks after it, rather than a clock estimator.
        encodedUs = passed ? opusOffset : Math.min(opusOffset, pcmOffset);
        while (anchors[1] && anchors[1].offset <= encodedUs + 1) anchors.shift();
        movedAt = performance.now();
        feed();
      };
      const packets = tsOpusPackets(opusPid, (packet, trim) => {
        if (child !== process) return;
        // The first packet's start trim is the encoder's pre-skip: its first samples precede the input.
        if (trim) opusOffset = (-trim / 48_000) * 1e6;
        output("opus", opusOffset, opusDuration(packet), packet);
      });
      process.stdout!.on("data", (data: Buffer) => {
        if (child !== process) return;
        try {
          packets(data);
        } catch (error) {
          fail(
            error instanceof Error ? error.message : "The capture encoder sent a broken stream.",
          );
        }
      });
      (process.stdio[3] as Readable).on("data", (bytes: Buffer) => {
        if (child !== process) return;
        pcm = Buffer.concat([pcm, bytes]);
        for (;;) {
          // 48 kHz 16-bit stereo; a chunk is sent only once it is full, or at a cut.
          const frames = Math.min(pcmMs * 48, Math.ceil((cutAfter(pcmOffset) - pcmOffset) * 0.048));
          if (pcm.length < frames * 4) break;
          const data = ownMemory(pcm.subarray(0, frames * 4));
          pcm = pcm.subarray(frames * 4);
          output("pcm", pcmOffset, (frames / 48) * 1000, data);
        }
      });
      process.stderr!.on("data", (data) => {
        diagnostic = (diagnostic + String(data)).slice(-1024);
      });
      (process.stdin as Writable).on("error", () => {
        if (child === process) fail("The capture encoder stopped accepting audio.");
      });
      process.on("close", () => {
        if (child === process) fail(`The capture encoder stopped. ${diagnostic.trim()}`);
      });
      process.stdin!.write(captureWaveHeader(input.sampleRate, input.channels));
      movedAt = performance.now();
      feed();
    } catch (reason) {
      if (generation === attempt)
        fail(reason instanceof Error ? reason.message : "Capture encoding failed.");
    } finally {
      lease?.release();
      if (generation === attempt) starting = false;
    }
  };
  return {
    write(packet: CaptureAudioPacket) {
      if (closed || error) return false;
      try {
        validateCapturePacket(packet);
        if (format?.generation !== packet.generation) {
          if (packet.sequence !== 0 || packet.samplePosition !== 0)
            throw new Error("A capture generation must start at sample zero.");
          attempt++;
          const old = child;
          child = undefined;
          old?.kill("SIGKILL");
          const blockUs = ({ pcm, channels, sampleRate }: CaptureAudioPacket) =>
            Math.round((pcm.length / channels / sampleRate) * 1e6);
          const longerUs = format ? blockUs(packet) - blockUs(format) : 0;
          format = packet;
          sequence = -1;
          nextSample = 0;
          waiting = [];
          arrived = [];
          anchors = [];
          fedFrames = fedTo = encodedUs = 0;
          behindUs = undefined;
          starting = false;
          emit({ type: "reset", longerUs });
        }
        if (packet.sampleRate !== format!.sampleRate || packet.channels !== format!.channels)
          throw new Error("Capture format changed without a new generation.");
        const gap = packet.samplePosition - nextSample;
        if (packet.sequence <= sequence || gap < 0)
          throw new Error("Capture samples are missing or out of order.");
        // Silence for missing samples, a Live frame at a time: a listener can still play the end of a long one. Past a
        // second it's sound a Core that stood still skipped: players place what follows by its time.
        const blocks: CaptureAudioPacket[] = [],
          frame = Math.floor(packet.sampleRate / 200);
        for (let left = gap > packet.sampleRate ? 0 : gap; left > 0; left -= frame)
          blocks.push({
            ...packet,
            samplePosition: packet.samplePosition - left,
            capturedAtUs: packet.capturedAtUs - (left / packet.sampleRate) * 1e6,
            pcm: new Float32Array(Math.min(left, frame) * packet.channels),
          });
        blocks.push(packet);
        sequence = packet.sequence;
        nextSample = packet.samplePosition + packet.pcm.length / packet.channels;
        if (!waiting.length) movedAt = performance.now();
        if (passesPcm()) blocks.forEach(passPcm);
        waiting.push(...blocks);
        if (!child && !starting) void start();
        feed();
        return !closed && !error;
      } catch (reason) {
        fail(reason instanceof Error ? reason.message : "Invalid capture audio.");
        return false;
      }
    },
    subscribe(listener: (event: Event) => void, playsUs: (wire: Wire) => number = () => Infinity) {
      listeners.set(listener, playsUs);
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
      attempt++;
      const old = child;
      child = undefined;
      old?.kill("SIGKILL");
      waiting = [];
      arrived = [];
      anchors = [];
      listeners.clear();
    },
  };
}
