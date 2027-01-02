import { Button } from "@avoid.quest/ui";
import { Check } from "lucide-react";

import { DeviceName } from "@/components/DeviceName";
import { usePlayOn } from "@/components/PlayOn";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import type { Row } from "@/session/where-it-plays";

import { DeviceList } from "./DeviceList";
import { RemoteLink } from "./DeviceRow";
import { nameOf, pageLine, type MixerProps } from "./parts";

export function PlaceList({
  state,
  connected,
  run,
  rows,
  onChosen,
}: MixerProps & { rows: Row[]; onChosen: () => void }) {
  const { missing } = usePlayOn();
  const chosen = state.playsOn?.deviceId ?? deviceId();
  return (
    <fieldset aria-label="Play on" className="grid min-w-auto">
      <p className="text-meta text-muted-foreground flex min-h-11 items-center px-1">
        Play on
      </p>
      {missing && <p className="text-meta px-1 pb-2">{missing}</p>}
      <DeviceList rows={rows}>
        {(row) => {
          const { device, mine } = row,
            isChosen = device.id === chosen;
          return (
            <div data-nav-row className="flex items-center gap-1">
              <Button
                variant="ghost"
                aria-pressed={isChosen}
                data-chosen={isChosen || undefined}
                className={cn(pageLine, "min-w-0 flex-1 whitespace-normal")}
                disabled={
                  !connected ||
                  !device.online ||
                  (!mine && !device.sharing?.audio && !device.sharing?.video)
                }
                onClick={() =>
                  void run({ type: "playsOn", deviceId: device.id }).then(
                    (ok) => ok && onChosen()
                  )
                }
              >
                <DeviceName {...nameOf(row)} />
                {isChosen && (
                  <Check aria-hidden="true" className="size-5 shrink-0" />
                )}
              </Button>
              <RemoteLink device={device} />
            </div>
          );
        }}
      </DeviceList>
    </fieldset>
  );
}
