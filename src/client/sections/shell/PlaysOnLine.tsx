import { useSyncExternalStore, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { MediaArtwork } from "@/components/MediaArtwork";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@avoid.quest/ui";
import { deviceId, playsOn } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import type { PlaybackSummary } from "../../../shared/protocol";
import { isDesktop, subscribeDesktop } from "./Outputs";
import { useShell } from "./shell-context";

type Destination = NonNullable<ReturnType<typeof playsOn>>;
const choose = "Choose what you control";

function destination(at: Destination) {
  if (!at.elsewhere) return "This device";
  return `on ${at.name}${at.more ? ` +${at.more}` : ""}`;
}

function PlaybackPicker({
  playbacks,
  name,
  children,
}: {
  playbacks: PlaybackSummary[];
  name: string;
  children: ReactNode;
}) {
  const { state, connected, tvPresentation } = useSessionGate();
  const { selectPlayback } = useShell();
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false);
  // A finger's target reaches past the text to the sides and down: right above it is the title's own.
  const trigger = (
    <button
      type="button"
      aria-label={name}
      disabled={!connected}
      className="relative touch:after:absolute touch:after:-inset-x-2 touch:after:top-0 touch:after:-bottom-3 flex min-w-0 max-w-full shrink-0 items-center gap-1 rounded-full px-1 font-medium text-foreground hover:bg-accent"
    >
      {children}
      <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
    </button>
  );
  const content = (playback: PlaybackSummary) => {
    const at = playsOn({
      outputs: playback.outputs,
      devices: state?.devices,
      controlling: state?.controlling,
      player: { status: playback.status },
    });
    return (
      <>
        <MediaArtwork
          thumbnail={playback.thumbnail}
          title={playback.title ?? ""}
          className="h-10 w-auto max-w-20 shrink-0 rounded-sm aspect-square object-contain [&:is(img)]:aspect-auto"
        />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="font-medium [overflow-wrap:anywhere]">{playback.title}</span>
          {at && <span className="text-meta text-muted-foreground">{destination(at)}</span>}
        </span>
      </>
    );
  };
  if (desktop && !tvPresentation)
    return (
      <DropdownMenu loopFocus={false}>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent className="w-80">
          <DropdownMenuRadioGroup value={state?.playback ?? ""} onValueChange={selectPlayback}>
            {playbacks.map((playback) => (
              <DropdownMenuRadioItem
                key={playback.id}
                value={playback.id}
                label={playback.title ?? ""}
              >
                {content(playback)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  return (
    <Sheet>
      <SheetTrigger render={trigger} />
      <SheetContent side="bottom" className="bg-background px-(--gutter) py-4">
        <div className="mx-auto grid w-full max-w-3xl gap-1">
          <SheetTitle className="mb-2 pr-11">{choose}</SheetTitle>
          {playbacks.map((playback) => (
            <SheetClose
              key={playback.id}
              render={
                <Button
                  variant="ghost"
                  className="h-auto justify-start gap-3 rounded-md px-2 py-2 text-left whitespace-normal"
                />
              }
              aria-pressed={playback.id === state?.playback}
              onClick={() => void selectPlayback(playback.id)}
            >
              {content(playback)}
              {playback.id === state?.playback && <Check aria-hidden="true" />}
            </SheetClose>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Where it comes from, then where it plays; in the bar the context gives way first. */
export function PlaysOnLine({
  at,
  children,
  compact = false,
  overPicture = false,
}: {
  at: ReturnType<typeof playsOn>;
  children?: ReactNode;
  compact?: boolean;
  overPicture?: boolean;
}) {
  const { state } = useSessionGate();
  const choices =
    state?.playbacks?.filter((playback) => playback.running && !playback.private) ?? [];
  // Also when the controlled Playback stopped running (it can't play), so a running one stays in reach.
  const canPick = choices.some((playback) => playback.id !== state?.playback);
  // The same elements with or without where it plays, so a focused link survives another device joining.
  const shown = canPick || (!!at?.elsewhere && !overPicture);
  const place = at && `on ${at.deviceId === deviceId() && !at.more ? "This device" : at.name}`,
    more = at?.more ? `+${at.more}` : "";
  const label = (
    <>
      <span className="truncate">{place ?? choose}</span>
      {more && <span className="shrink-0">{more}</span>}
    </>
  );
  const name = place ? `${choose}: ${place} ${more}`.trim() : choose;
  return (
    <div
      className={
        !shown
          ? "contents"
          : compact
            ? "flex min-w-0 items-center gap-x-2"
            : "flex min-w-0 flex-wrap items-baseline gap-x-3 text-sm"
      }
    >
      <div
        className={
          shown && compact
            ? "flex min-w-0 items-center gap-x-2 overflow-x-clip empty:hidden"
            : "contents"
        }
      >
        {children}
      </div>
      {shown &&
        (canPick ? (
          <PlaybackPicker playbacks={choices} name={name}>
            {label}
          </PlaybackPicker>
        ) : (
          <span className="flex min-w-0 max-w-full shrink-0 gap-1 font-medium text-foreground">
            {label}
          </span>
        ))}
    </div>
  );
}
