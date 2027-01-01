import { useState } from "react";

import { useSessionGate } from "@/session/session-context";

import { Fold } from "./Fold";
import { LiveSettings } from "./LiveInput";
import { LiveListeners } from "./LiveListeners";
import { LiveDetails } from "./LiveMetadata";
import { Mute } from "./Mute";
import { shareTitle } from "./share";
import type { Sharing } from "./ShareControl";

export function LivePanel({ shared }: { shared: Sharing }) {
  const { liveSharing } = useSessionGate();
  const [, refresh] = useState(0);
  const refreshed = () => refresh((count) => count + 1);
  const sharing = liveSharing.current() ?? shared.sharing;
  const { source, captureFormat: format } = sharing;
  return (
    <>
      <LiveDetails
        key={source.id}
        source={source}
        title={shareTitle(sharing)}
      />
      <div className="grid">
        <LiveListeners viewers={shared.viewers} />
        {source.kind === "microphone" && <Mute onChange={refreshed} />}
        <Fold
          label={source.kind === "microphone" ? "Input" : "Sound"}
          value={
            format &&
            `${format.sampleRate / 1000} kHz, ${format.channels === 1 ? "mono" : format.channels === 2 ? "stereo" : `${format.channels} channels`}`
          }
        >
          <LiveSettings sharing={sharing} onCaptureChange={refreshed} />
        </Fold>
      </div>
    </>
  );
}
