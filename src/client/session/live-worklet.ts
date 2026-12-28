import { createLiveTimeline } from "@avoid.quest/media/sync";
import type { WorkletMessage } from "./live-feed";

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
    // Allow Core's 30 s send window plus the 5 s listener delay, in 5 ms chunks.
    private timeline = createLiveTimeline(sampleRate, (30_000 + 5_000) / 5);
    private epoch = 0;
    private offset = 0;
    private next = currentFrame;
    private reported = currentFrame;
    // The feed's port (live-feed.ts): chunks come from its Worker and reports go back to it, past the
    // page's main thread, which only hands the port over.
    private feed: MessagePort | undefined;
    constructor() {
      super();
      this.port.onmessage = ({ data }: MessageEvent<{ port: MessagePort }>) => {
        this.feed = data.port;
        this.feed.onmessage = ({ data }: MessageEvent<WorkletMessage>) => {
          if (data.type === "chunk") {
            this.offset = data.offset;
            return this.timeline.push(data.chunk, this.next - this.offset);
          }
          this.timeline.reset();
          if (data.type === "reset") this.epoch = data.epoch;
        };
      };
    }
    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const output = outputs[0]!;
      this.timeline.render(currentFrame - this.offset, output);
      this.next = currentFrame + (output[0]?.length ?? 0);
      if (this.next - this.reported >= reportFrames) {
        this.reported = this.next;
        this.feed?.postMessage({ epoch: this.epoch, stats: this.timeline.takeStats() });
      }
      return true;
    }
  },
);
