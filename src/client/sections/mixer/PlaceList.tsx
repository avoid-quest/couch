import { Check } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { DeviceName } from "@/components/DeviceName";
import { usePlayOn } from "@/components/PlayOn";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import type { Row } from "@/session/where-it-plays";
import { DeviceList } from "./DeviceList";
import { RemoteLink } from "./DeviceRow";
import { nameOf, pageLine, type MixerProps } from "./parts";

/** While nothing plays, the devices choose where Play goes, as the arrow beside Play does for one item. */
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
    <div role="group" aria-label="Play on" className="grid">
      <p className="flex min-h-11 items-center px-1 text-meta text-muted-foreground">Play on</p>
      {missing && <p className="px-1 pb-2 text-meta">{missing}</p>}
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
                  void run({ type: "playsOn", deviceId: device.id }).then((ok) => ok && onChosen())
                }
              >
                <DeviceName {...nameOf(row)} />
                {isChosen && <Check aria-hidden="true" className="size-5 shrink-0" />}
              </Button>
              <RemoteLink device={device} />
            </div>
          );
        }}
      </DeviceList>
    </div>
  );
}
