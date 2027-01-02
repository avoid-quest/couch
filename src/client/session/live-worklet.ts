/* oxlint-disable typescript/no-non-null-assertion -- It runs for all the sound that plays, and a check in place of each `!` would cost time there. */
import { createLiveTimeline } from "@avoid.quest/media/sync";

import type { WorkletMessage } from "./live-feed";
import { createLiveHider } from "./live-hider";
import { liveRingReader, type LiveRing } from "./live-ring";

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(
  name: string,
  processor: new () => object
): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const reportFrames = sampleRate / 10;

registerProcessor(
  "couch-live",
  class extends AudioWorkletProcessor {
    private timeline:
      | ReturnType<typeof createLiveTimeline | typeof createLiveHider>
      | undefined;
    private epoch = 0;
    private offset = 0;
    private ring: ReturnType<typeof liveRingReader> | undefined;
    private next = currentFrame;
    private reported = currentFrame;
    private feed: MessagePort | undefined;
    constructor() {
      super();
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Set like this, the port starts by itself.
      this.port.onmessage = ({
        data,
      }: MessageEvent<{
        port: MessagePort;
        ring?: LiveRing;
        isLive: boolean;
      }>) => {
        const timeline = data.isLive
          ? createLiveHider()
          : createLiveTimeline(sampleRate, (30_000 + 5_000) / 5);
        this.timeline = timeline;
        this.feed = data.port;
        this.ring = data.ring && liveRingReader(data.ring, timeline);
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Set like this, the port starts by itself.
        this.feed.onmessage = ({
          data: message,
        }: MessageEvent<WorkletMessage>) => {
          if (message.type === "chunk") {
            this.offset = message.offset;
            return timeline.push(message.chunk, this.next - this.offset);
          }
          timeline.reset();
          if (message.type === "reset") this.epoch = message.epoch;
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
        this.feed?.postMessage({
          epoch: this.epoch,
          stats: this.timeline.takeStats(),
        });
      }
      return true;
    }
  }
);
