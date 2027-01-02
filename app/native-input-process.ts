import { spawn } from "node:child_process";

import type { ParentPort } from "electron";

import { isNativeChannelMap } from "../src/shared/audio-settings";
import type {
  AudioCaptureFormat,
  LiveAudioAction,
  NativeAudioInput,
  NativeBufferFrames,
  NativeChannelMap,
} from "../src/shared/capture";
import { prepareNativeCapture } from "./native-capture";

export function readNativeInput(
  executable: string,
  input: NativeAudioInput,
  sampleRate: 44100 | 48000,
  bufferFrames: NativeBufferFrames,
  failed: (message: string, uploadId?: string) => void,
  signal: AbortSignal,
  setDeviceRate = false,
  channelMap: NativeChannelMap = [0, 1]
) {
  type Producer = Awaited<ReturnType<typeof prepareNativeCapture>>;
  const lifetime = new AbortController();
  const canceled = AbortSignal.any([signal, lifetime.signal]);
  let producer: Producer | undefined,
    opening: Promise<Producer> | undefined,
    uploadId: string | undefined,
    uploadUrl: string | undefined;
  let usedFrames = bufferFrames,
    usedChannels = channelMap;
  let muted = false,
    stopped = false,
    serial: Promise<unknown> = Promise.resolve();
  const formatOf = (next: Producer): AudioCaptureFormat => ({
    sampleRate: next.format.sampleRate,
    channels: next.format.channels,
    native: {
      requestedFrames: usedFrames,
      reportedFrames: next.format.ownerHalBufferFrames,
      inputLatencyMs: next.format.reportedInputLatencyMs,
      inputChannels: input.channels,
      channelMap: next.format.channelMap,
    },
  });
  const open = () => {
    if (!producer) throw new Error("The native input has closed.");
    return producer;
  };
  const prepare = async (): Promise<AudioCaptureFormat> => {
    if (stopped || signal.aborted)
      throw new Error("Audio capture was canceled.");
    if (!isNativeChannelMap(usedChannels, input.channels))
      throw new Error(
        "Choose an available channel or stereo pair for this native input."
      );
    const child = spawn(
      executable,
      [
        input.name,
        input.uid,
        String(sampleRate),
        String(usedFrames),
        "0",
        "--channels",
        usedChannels.map((channel) => channel + 1).join(","),
        ...(setDeviceRate ? ["--set-rate"] : []),
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );
    const pending = (opening = prepareNativeCapture(
      child,
      {
        sampleRate,
        requestedCallbackFrames: usedFrames,
        channelMap: usedChannels,
      },
      (error) => {
        if (!stopped && !signal.aborted) failed(error.message, uploadId);
      },
      (event) => {
        if (event.event === "end" || event.event === "ready")
          // oxlint-disable-next-line no-console -- The app pipes what this process prints into couch.log.
          console.info("Native audio capture", event);
      },
      canceled
    ));
    try {
      const next = await pending;
      if (stopped || signal.aborted) {
        await next.stop();
        throw new Error("Audio capture was canceled.");
      }
      producer = next;
      next.setMuted(muted);
      return formatOf(next);
    } finally {
      if (opening === pending) opening = undefined;
    }
  };
  const stopUpload = async () => {
    uploadId = uploadUrl = undefined;
    const old = producer;
    producer = undefined;
    await old?.stop();
  };
  return {
    prepare,
    async stop() {
      stopped = true;
      lifetime.abort();
      const pending = opening;
      await stopUpload();
      if (pending)
        await pending.then(
          (value) => value.stop(),
          () => undefined
        );
    },
    command(action: LiveAudioAction): Promise<AudioCaptureFormat | undefined> {
      // oxlint-disable-next-line complexity -- Its steps belong together, and their order is the point.
      const next = serial.then(async () => {
        if (stopped || signal.aborted)
          throw new Error("Audio capture was canceled.");
        if (action.op === "upload") {
          if (uploadId)
            throw new Error("This native input already has an upload.");
          if (!producer) await prepare();
          uploadId = action.uploadId;
          uploadUrl = action.url;
          try {
            await open().upload(action.url);
          } catch (error) {
            await stopUpload();
            throw error;
          }
          return formatOf(open());
        } else if (action.op === "buffer" || action.op === "channels") {
          if (
            action.op === "channels" &&
            !isNativeChannelMap(action.channelMap, input.channels)
          )
            throw new Error(
              "Choose an available channel or stereo pair for this native input."
            );
          const resume = uploadId,
            url = uploadUrl,
            old = producer;
          producer = undefined;
          if (action.op === "buffer") usedFrames = action.bufferFrames;
          else usedChannels = [...action.channelMap];
          await old?.stop();
          const format = await prepare();
          if (resume && url && uploadId === resume) {
            try {
              await open().upload(url);
            } catch (error) {
              await stopUpload();
              throw error;
            }
            return formatOf(open());
          }
          return format;
        } else if (action.op === "stop-upload" && uploadId === action.uploadId)
          await stopUpload();
        else if (action.op === "mute") {
          muted = action.muted;
          producer?.setMuted(muted);
        }
        return undefined;
      });
      serial = next.catch(() => undefined);
      return next;
    },
  };
}

type ReaderOptions = Parameters<typeof readNativeInput>;
type ReaderCall =
  | { type: "prepare" }
  | { type: "stop" }
  | { type: "command"; action: LiveAudioAction };
export type ReaderRequest =
  | {
      type: "open";
      executable: ReaderOptions[0];
      input: ReaderOptions[1];
      sampleRate: ReaderOptions[2];
      bufferFrames: ReaderOptions[3];
      setDeviceRate: boolean;
      channelMap?: NativeChannelMap;
    }
  | { type: "abort" }
  | (ReaderCall & { request: number });
export type ReaderReply =
  | { type: "failed"; message: string; uploadId?: string }
  | {
      type: "reply";
      request: number;
      value?: AudioCaptureFormat;
      error?: string;
    };

type CorePort = Pick<ParentPort, "on"> & {
  postMessage: (message: ReaderReply) => void;
};
const parent: CorePort | undefined = process.parentPort;
if (parent) {
  const aborted = new AbortController();
  let reader: ReturnType<typeof readNativeInput> | undefined;
  parent.on("message", ({ data }: { data: ReaderRequest }) => {
    if (data.type === "open") {
      reader = readNativeInput(
        data.executable,
        data.input,
        data.sampleRate,
        data.bufferFrames,
        (message, uploadId) =>
          parent.postMessage({
            type: "failed",
            message,
            ...(uploadId ? { uploadId } : {}),
          }),
        aborted.signal,
        data.setDeviceRate,
        data.channelMap
      );
      return;
    }
    if (data.type === "abort") {
      aborted.abort();
      return;
    }
    if (!reader) throw new Error("No native input was opened in this process.");
    const run =
      data.type === "prepare"
        ? reader.prepare()
        : data.type === "stop"
          ? reader.stop()
          : reader.command(data.action);
    run.then(
      (value) =>
        parent.postMessage({
          type: "reply",
          request: data.request,
          ...(value ? { value } : {}),
        }),
      (reason: unknown) =>
        parent.postMessage({
          type: "reply",
          request: data.request,
          error: reason instanceof Error ? reason.message : String(reason),
        })
    );
  });
}
