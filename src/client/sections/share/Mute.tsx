import { Switch } from "@avoid.quest/ui";

import { useSessionGate } from "@/session/session-context";

import { Setting } from "./Fold";

export function Mute({ onChange }: { onChange: () => void }) {
  const { connected, liveSharing } = useSessionGate();
  return (
    <Setting label="Mute" htmlFor="share-mute">
      <Switch
        id="share-mute"
        checked={liveSharing.current()?.muted ?? false}
        disabled={!connected}
        onCheckedChange={(muted) => {
          liveSharing.setMuted(muted);
          onChange();
        }}
      />
    </Setting>
  );
}
