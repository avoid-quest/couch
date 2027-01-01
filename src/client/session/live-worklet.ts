import { createLiveTimeline } from "@avoid.quest/media/sync";
import type { WorkletMessage } from "./live-feed";
import { createLiveHider } from "./live-hider";
import { liveRingReader, type LiveRing } from "./live-ring";

// The audio thread of Couch's player (AudioWorkletGlobalScope), which TypeScript's DOM types don't cover.
declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: new () => object): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

// Ten reports a second: the player samples once a second, and a report is never more than this late.
const reportFrames = sampleRate / 10;

registerProcessor(
  "couch-live",
  class extends AudioWorkletProcessor {
    // A group's sound plays at its time, Live's as soon as it can.
    private timeline: ReturnType<typeof createLiveTimeline | typeof createLiveHider> | undefined;
    private epoch = 0;
    private offset = 0;
    private ring: ReturnType<typeof liveRingReader> | undefined;
    private next = currentFrame;
    private reported = currentFrame;
    // The feed's port (live-feed.ts): chunks come from its Worker, through the ring where the page may
    // share memory, and reports go back to it, past the page's main thread, which only hands both over.
    private feed: MessagePort | undefined;
    constructor() {
      super();
      this.port.onmessage = ({
        data,
      }: MessageEvent<{ port: MessagePort; ring?: LiveRing; isLive: boolean }>) => {
        // Allow Core's 30 s send window plus the 5 s listener delay, in 5 ms chunks.
        const timeline = data.isLive
          ? createLiveHider(128)
          : createLiveTimeline(sampleRate, (30_000 + 5_000) / 5);
        this.timeline = timeline;
        this.feed = data.port;
        this.ring = data.ring && liveRingReader(data.ring, timeline);
        this.feed.onmessage = ({ data }: MessageEvent<WorkletMessage>) => {
          if (data.type === "chunk") {
            this.offset = data.offset;
            return timeline.push(data.chunk, this.next - this.offset);
          }
          timeline.reset();
          if (data.type === "reset") this.epoch = data.epoch;
        };
      };
    }
    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const output = outputs[0]!;
      if (this.ring) {
        this.ring.take(currentFrame);
        this.epoch = this.ring.epoch;
        this.offset = this.ring.offset;
      }
      this.timeline?.render(currentFrame - this.offset, output);
      this.next = currentFrame + (output[0]?.length ?? 0);
      if (this.timeline && this.next - this.reported >= reportFrames) {
        this.reported = this.next;
        this.feed?.postMessage({ epoch: this.epoch, stats: this.timeline.takeStats() });
      }
      return true;
    }
  },
);
