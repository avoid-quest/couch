import { useState } from "react";
import { LiveClock } from "@/components/LiveClock";
import { useSessionGate } from "@/session/session-context";
import { LiveMetadataEditor } from "./LiveMetadata";
import { LiveListeners, LiveSettings } from "./LiveOperator";
import { Mute } from "./Mute";
import type { Sharing } from "./ShareControl";
import { shareTitle } from "./share";

/** A Live, for who runs it: what listeners read, who listens, and its input. */
export function LivePanel({ shared }: { shared: Sharing }) {
  const { liveSharing } = useSessionGate();
  const [, refresh] = useState(0);
  const refreshed = () => refresh((count) => count + 1);
  // Read again on each render: the input's settings change the capture, not the session's state.
  const sharing = liveSharing.current() ?? shared.sharing;
  const { source, captureFormat: format } = sharing;
  return (
    <>
      <div className="grid px-1">
        <h2 data-share-head className="text-title font-semibold wrap-anywhere">
          {shareTitle(sharing)}
        </h2>
        <p className="text-meta text-muted-foreground">
          <LiveClock startedAt={source.startedAt} />
        </p>
        {/* The Capture buffer control shows the request; the device's own size appears only when it differs. */}
        {format && (
          <p className="text-meta text-muted-foreground">
            Capture: {format.sampleRate / 1000} kHz,{" "}
            {format.channels === 1 ? "Mono" : `${format.channels} channels`}
            {format.native && format.native.reportedFrames !== format.native.requestedFrames
              ? `, device buffer ${format.native.reportedFrames} frames`
              : ""}
          </p>
        )}
      </div>
      <LiveMetadataEditor key={source.id} source={source} />
      <LiveListeners viewers={shared.viewers} />
      {source.kind === "microphone" && <Mute onChange={refreshed} />}
      <LiveSettings sharing={sharing} onCaptureChange={refreshed} />
    </>
  );
}
