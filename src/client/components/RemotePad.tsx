import { Button } from "@avoid.quest/ui";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  House,
  Info,
} from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { startHold } from "@/hold";
import { cn } from "@/lib/utils";

import type { NavigationKey } from "../../shared/protocol";

const quarters = {
  up: "inset-x-0 top-0 h-1/2 items-start [clip-path:polygon(0_0,100%_0,50%_100%)] [mask-image:radial-gradient(circle_farthest-side_at_50%_100%,transparent_44%,black_44.5%)]",
  right:
    "inset-y-0 right-0 h-auto w-1/2 justify-end [clip-path:polygon(100%_0,100%_100%,0_50%)] [mask-image:radial-gradient(circle_farthest-side_at_0_50%,transparent_44%,black_44.5%)]",
  down: "inset-x-0 bottom-0 h-1/2 items-end [clip-path:polygon(0_100%,100%_100%,50%_0)] [mask-image:radial-gradient(circle_farthest-side_at_50%_0,transparent_44%,black_44.5%)]",
  left: "inset-y-0 left-0 h-auto w-1/2 justify-start [clip-path:polygon(0_0,0_100%,100%_50%)] [mask-image:radial-gradient(circle_farthest-side_at_100%_50%,transparent_44%,black_44.5%)]",
};

const quarter =
  // oxlint-disable-next-line shadcn/no-restyle, shadcn/no-arbitrary-values -- A quarter of the round pad, which lights up under the finger.
  "dark:active:bg-foreground/15 absolute rounded-none p-[9%] [&_svg:not([class*='size-'])]:size-7";

export function RemotePad({
  connected,
  onNavigate,
}: {
  connected: boolean;
  onNavigate: (key: NavigationKey) => Promise<boolean>;
}) {
  const navigate = (key: NavigationKey) => {
    if (connected) void onNavigate(key);
  };
  const ok = useRef<ReturnType<typeof startHold>>(null);
  const keydown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const keys: Record<string, NavigationKey> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
      Home: "home",
    };
    const key =
      event.target === event.currentTarget && ["Enter", " "].includes(event.key)
        ? "select"
        : keys[event.key];
    if (!key) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) navigate(key);
  };
  const arrow = (direction: keyof typeof quarters, icon: ReactNode) => (
    <Button
      type="button"
      variant="ghost"
      aria-label={`TV ${direction}`}
      disabled={!connected}
      onClick={() => navigate(direction)}
      // oxlint-disable-next-line shadcn/require-static-classes -- Each quarter is cut from another side.
      className={cn(quarter, quarters[direction])}
    >
      {icon}
    </Button>
  );
  const button = (key: NavigationKey, label: string, icon: ReactNode) => (
    <Button
      type="button"
      variant="ghost"
      aria-label={`TV ${label}`}
      title={label}
      disabled={!connected}
      onClick={() => navigate(key)}
      className="h-14 [&_svg:not([class*='size-'])]:size-6"
    >
      {icon}
    </Button>
  );
  return (
    <div
      className="mx-auto grid w-full max-w-72 gap-3"
      role="presentation"
      onKeyDown={(event) => {
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
    >
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The pad takes a keyboard's arrows as a whole, and its buttons are for fingers. */}
      <section
        data-remote-pad
        aria-label="TV directions"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- It takes the arrows while it has the focus.
        tabIndex={0}
        onKeyDown={keydown}
        className="relative aspect-square overflow-hidden rounded-full border"
      >
        {arrow("up", <ChevronUp aria-hidden="true" />)}
        {arrow("right", <ChevronRight aria-hidden="true" />)}
        {arrow("down", <ChevronDown aria-hidden="true" />)}
        {arrow("left", <ChevronLeft aria-hidden="true" />)}
        <Button
          type="button"
          aria-label="TV OK"
          disabled={!connected}
          onPointerDown={(event) => {
            if (event.button === 0)
              ok.current = startHold(() => navigate("menu"));
          }}
          onPointerCancel={() => {
            ok.current?.release();
            ok.current = null;
          }}
          onPointerLeave={() => {
            if (ok.current?.release() ?? true) ok.current = null;
          }}
          onClick={() => {
            if (ok.current?.release() ?? true) navigate("select");
            ok.current = null;
          }}
          // oxlint-disable-next-line shadcn/no-restyle, shadcn/no-arbitrary-values -- OK is the round middle of the pad.
          className="absolute inset-[31%] h-auto rounded-full"
        >
          OK
        </Button>
      </section>
      <div className="grid grid-cols-3 gap-2">
        {button("back", "Back", <ArrowLeft aria-hidden="true" />)}
        {button("home", "Home", <House aria-hidden="true" />)}
        {button("info", "Info", <Info aria-hidden="true" />)}
      </div>
    </div>
  );
}
