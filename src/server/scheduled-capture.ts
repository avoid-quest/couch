import { spawn, type ChildProcess } from "node:child_process";
import { Readable } from "node:stream";

import { serverNowUs } from "@sonn-audio/node-sendspin";

import { opusDuration, ownMemory, tsOpusPackets } from "./audio-packets";
import {
  validateCapturePacket,
  type CaptureAudioPacket,
} from "./capture-audio";

export type Ffmpeg = () => Promise<
  string | { path: string; release: () => void }
>;
type Wire = "opus" | "pcm";
type Event =
  | { type: "chunk"; wire: Wire; at: number; duration: number; data: Buffer }
  | { type: "reset"; longerUs: number }
  | { type: "error"; error: string };

export const toStereo =
  "aformat=channel_layouts=stereo|mono|downmix,pan=stereo|FL<FL+FC+DL|FR<FR+FC+DR";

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

const liveFrameMs = { opus: 5, pcm: 5 };
export const opusBitrate = "320k";
const opusPid = 0x100;
const wireRate = 48_000;
const stuckMs = 5000;
const joinUs = 1000;

const blockUs = ({ pcm, channels, sampleRate }: CaptureAudioPacket) =>
  Math.round((pcm.length / channels / sampleRate) * 1e6);

function stereoPcm16({ pcm, channels }: CaptureAudioPacket) {
  const samples = new Int16Array((pcm.length / channels) * 2);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.round((pcm[channels === 1 ? i >> 1 : i] ?? 0) * 32_768);
    samples[i] = Math.max(-32_768, Math.min(32_767, value));
  }
  return Buffer.from(samples.buffer);
}

export function createScheduledCapture(
  ffmpeg: Ffmpeg,
  failed: (error: string) => void,
  childStarted?: (child: ChildProcess) => void,
  relaxed = false
) {
  const opusMs = relaxed ? 60 : liveFrameMs.opus,
    pcmMs = relaxed ? 100 : liveFrameMs.pcm;
  const aheadUs = relaxed ? 250_000 : 50_000;
  const listeners = new Map<(event: Event) => void, (wire: Wire) => number>();
  let child: ChildProcess | undefined,
    starting = false,
    closed = false,
    attempt = 0,
    error: string | undefined;
  let format: CaptureAudioPacket | undefined,
    nextSample = 0,
    sequence = -1;
  let waiting: CaptureAudioPacket[] = [],
    fedFrames = 0,
    fedTo = 0,
    encodedUs = 0,
    movedAt = 0;
  let behindUs: number | undefined;
  let anchors: { offset: number; at: number; cut: boolean }[] = [];
  const passesPcm = () => !relaxed && format?.sampleRate === wireRate;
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
  const anchorAt = (offset: number) =>
    anchors.findLast((block) => block.offset <= offset + 1) ?? anchors[0];
  const cutAfter = (offset: number) =>
    anchors.find((block) => block.cut && block.offset > offset + 1)?.offset ??
    Infinity;
  const feed = () => {
    if (child && waiting.length && performance.now() - movedAt > stuckMs)
      return fail("The capture encoder cannot keep up with audio.");
    if (!format) return;
    const us = 1e6 / format.sampleRate,
      encoded: Wire[] = passesPcm() ? ["opus"] : ["opus", "pcm"],
      latestUs = Math.max(
        ...[...listeners.values()].flatMap((playsUs) => encoded.map(playsUs))
      ),
      keptUs = latestUs === -Infinity ? 1e6 : latestUs;
    const endUs = ({ pcm, channels, capturedAtUs }: CaptureAudioPacket) =>
      capturedAtUs + (pcm.length / channels) * us;
    while (waiting.length > 1) {
      const first = waiting[0];
      if (!first || endUs(first) + keptUs > serverNowUs()) break;
      behindUs ??= encodedUs;
      waiting = waiting.slice(encodedUs - behindUs > aheadUs ? -1 : 1);
    }
    while (
      child?.stdin &&
      waiting.length &&
      fedFrames * us - encodedUs < aheadUs
    ) {
      const next = waiting.shift();
      if (!next) break;
      const { pcm, channels, capturedAtUs, samplePosition } = next;
      anchors.push({
        offset: fedFrames * us,
        at: capturedAtUs,
        cut: fedFrames > 0 && samplePosition !== fedTo,
      });
      child.stdin.write(
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      );
      fedFrames += pcm.length / channels;
      fedTo = samplePosition + pcm.length / channels;
    }
    if (!waiting.length) behindUs = undefined;
  };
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
      emit({
        type: "chunk",
        wire: "pcm",
        at,
        duration: (bytes / 192) * 1000,
        data,
      });
      parts = [];
      bytes = 0;
    };
    for (const block of blocks) {
      const data = stereoPcm16(block);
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
    const input = format;
    if (!input) return;
    starting = true;
    const generation = attempt,
      passed = passesPcm();
    let lease: { path: string; release: () => void } | undefined;
    try {
      const selected = await ffmpeg();
      lease =
        typeof selected === "string"
          ? { path: selected, release: () => undefined }
          : selected;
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
          "-f",
          "mpegts",
          "-mpegts_start_pid",
          String(opusPid),
          "-pes_payload_size",
          "0",
          "-flush_packets",
          "1",
          "pipe:1",
          ...(passed
            ? []
            : ["-map", "[pcm]", "-c:a", "pcm_s16le", "-f", "s16le", "pipe:3"]),
        ],
        { stdio: ["pipe", "pipe", "pipe", "pipe"] }
      ));
      process.on("error", () => {
        if (child === process)
          fail("Couch could not start the capture encoder.");
      });
      childStarted?.(process);
      process.once("close", lease.release);
      lease = undefined;
      const { stdout, stderr, stdin } = process;
      const pcmPipe = process.stdio[3];
      if (!stdout || !stderr || !stdin) return;
      let opusOffset = 0,
        pcmOffset = 0,
        diagnostic = "",
        pcm: Buffer = Buffer.alloc(0);
      const output = (
        wire: "opus" | "pcm",
        offset: number,
        duration: number,
        data: Buffer
      ) => {
        if (child !== process) return;
        const anchor = anchorAt(offset);
        if (!anchor) return;
        const { offset: from, at } = anchor;
        if (cutAfter(offset) >= offset + duration - 1 || wire === "pcm")
          emit({
            type: "chunk",
            wire,
            at: Math.round(at + offset - from),
            duration,
            data,
          });
        if (wire === "opus") opusOffset += duration;
        else pcmOffset += duration;
        encodedUs = passed ? opusOffset : Math.min(opusOffset, pcmOffset);
        while (anchors[1] && anchors[1].offset <= encodedUs + 1)
          anchors.shift();
        movedAt = performance.now();
        feed();
      };
      const packets = tsOpusPackets(opusPid, (packet, trim) => {
        if (child !== process) return;
        if (trim) opusOffset = (-trim / 48_000) * 1e6;
        output("opus", opusOffset, opusDuration(packet), packet);
      });
      stdout.on("data", (data: Buffer) => {
        if (child !== process) return;
        try {
          packets(data);
        } catch (reason) {
          fail(
            reason instanceof Error
              ? reason.message
              : "The capture encoder sent a broken stream."
          );
        }
      });
      if (pcmPipe instanceof Readable)
        pcmPipe.on("data", (bytes: Buffer) => {
          if (child !== process) return;
          pcm = Buffer.concat([pcm, bytes]);
          for (;;) {
            const frames = Math.min(
              pcmMs * 48,
              Math.ceil((cutAfter(pcmOffset) - pcmOffset) * 0.048)
            );
            if (pcm.length < frames * 4) break;
            const data = ownMemory(pcm.subarray(0, frames * 4));
            pcm = pcm.subarray(frames * 4);
            output("pcm", pcmOffset, (frames / 48) * 1000, data);
          }
        });
      stderr.on("data", (data) => {
        diagnostic = (diagnostic + String(data)).slice(-1024);
      });
      stdin.on("error", () => {
        if (child === process)
          fail("The capture encoder stopped accepting audio.");
      });
      process.on("close", () => {
        if (child === process)
          fail(`The capture encoder stopped. ${diagnostic.trim()}`);
      });
      stdin.write(captureWaveHeader(input.sampleRate, input.channels));
      movedAt = performance.now();
      feed();
    } catch (reason) {
      if (generation === attempt)
        fail(
          reason instanceof Error ? reason.message : "Capture encoding failed."
        );
    } finally {
      lease?.release();
      if (generation === attempt) starting = false;
    }
  };
  return {
    // oxlint-disable-next-line complexity -- its steps belong together, and their order is the point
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
        const activeFormat = format;
        if (
          !activeFormat ||
          packet.sampleRate !== activeFormat.sampleRate ||
          packet.channels !== activeFormat.channels
        )
          throw new Error("Capture format changed without a new generation.");
        const gap = packet.samplePosition - nextSample;
        if (packet.sequence <= sequence || gap < 0)
          throw new Error("Capture samples are missing or out of order.");
        const blocks: CaptureAudioPacket[] = [],
          frame = Math.floor(packet.sampleRate / 200);
        for (
          let left = gap > packet.sampleRate ? 0 : gap;
          left > 0;
          left -= frame
        )
          blocks.push({
            ...packet,
            samplePosition: packet.samplePosition - left,
            capturedAtUs:
              packet.capturedAtUs - (left / packet.sampleRate) * 1e6,
            pcm: new Float32Array(Math.min(left, frame) * packet.channels),
          });
        blocks.push(packet);
        sequence = packet.sequence;
        nextSample =
          packet.samplePosition + packet.pcm.length / packet.channels;
        if (!waiting.length) movedAt = performance.now();
        if (passesPcm()) for (const block of blocks) passPcm(block);
        waiting.push(...blocks);
        if (!child && !starting) void start();
        feed();
        return !closed && !error;
      } catch (reason) {
        fail(
          reason instanceof Error ? reason.message : "Invalid capture audio."
        );
        return false;
      }
    },
    subscribe(
      listener: (event: Event) => void,
      playsUs: (wire: Wire) => number = () => Infinity
    ) {
      listeners.set(listener, playsUs);
      const currentError = error;
      if (currentError)
        queueMicrotask(() => {
          if (listeners.has(listener))
            listener({ type: "error", error: currentError });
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
