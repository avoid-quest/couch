import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { TriangleAlertIcon, WifiOffIcon, XIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { MediaArtwork } from "@/components/MediaArtwork";
import { deviceName, TRY_AGAIN } from "@/copy";
import { cn } from "@/lib/utils";
import { reloadAppShell } from "@/register-sw";
import { useSessionGate } from "@/session/session-context";
import { close, currentLine, hold, onLine, type Line } from "@/toasts";
import { returnLostFocus } from "./NowPlayingBar";

export type Shown = Omit<Line, "id" | "kind"> & {
  id: number | string;
  sign?: "failed" | "offline";
  /** The shell's own status region says it already. */
  isStatus?: boolean;
  own?: boolean;
  /** It ends by itself or by its button, never by Close. */
  lasting?: boolean;
};

// A phone that wakes is back within a second: saying so each time would only flicker.
const settles = 1_000;
// By then it isn't a moment's loss, and somebody can check something.
const isLong = 5_000;

/** The lost connection as a line: it reconnects by itself, then says what one can check. */
function useConnectionLine(): Shown | undefined {
  const { status, state, details, localHost, reconnect } = useSessionGate();
  const isLost = status === "reconnecting" || status === "server-unavailable";
  const [stage, setStage] = useState<"moment" | "lost" | "long">("moment");
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setStage(tries ? "lost" : "moment");
    if (!isLost) return setTries(0);
    let timers: ReturnType<typeof setTimeout>[] = [];
    // It counts from when somebody looks: in the background a phone is cut off for hours.
    const count = () => {
      timers.forEach(clearTimeout);
      timers = [];
      if (document.hidden) return setStage("moment");
      timers = [
        setTimeout(() => setStage("lost"), settles),
        setTimeout(() => setStage("long"), isLong),
      ];
    };
    count();
    document.addEventListener("visibilitychange", count);
    return () => {
      timers.forEach(clearTimeout);
      document.removeEventListener("visibilitychange", count);
    };
  }, [isLost, tries]);
  const name = deviceName(state?.installationName ?? details?.name);
  if (status === "build-mismatch")
    return {
      id: "updated",
      text: "Couch was updated",
      detail: name,
      lasting: true,
      isStatus: true,
      action: { label: "Reload", run: () => void reloadAppShell() },
    };
  if (!isLost || stage === "moment") return;
  if (stage === "lost")
    return {
      id: "lost",
      text: "Reconnecting…",
      detail: name,
      sign: "offline",
      isStatus: true,
      lasting: true,
    };
  return {
    id: "long",
    text: "Can't reach Couch",
    detail: localHost
      ? "If this goes on, quit Couch and open it again"
      : "Check that you're on the same Wi-Fi",
    sign: "offline",
    isStatus: true,
    lasting: true,
    action: {
      label: TRY_AGAIN,
      run: () => {
        setTries(tries + 1);
        reconnect();
      },
    },
  };
}

/** What there is to say: the lost connection first, then what just happened. Once for the page: the bar and a screen
 * reader have to say the same. */
export function useLine(): Shown | undefined {
  const connection = useConnectionLine();
  const line = useSyncExternalStore(onLine, currentLine, currentLine);
  if (connection) return connection;
  return (
    line && {
      ...line,
      sign: line.kind === "failed" ? "failed" : undefined,
      own: line.kind === "sharing",
      lasting: line.kind === "tap-to-hear",
    }
  );
}

const covers = '[data-slot$="-overlay"]';
const onLayers = (listener: () => void) => {
  const observer = new MutationObserver(listener);
  observer.observe(document.body, { childList: true });
  return () => observer.disconnect();
};
const never = () => () => {};
const isCovered = () => document.querySelector(covers) !== null;
const useIsUnder = (line?: Shown) =>
  useSyncExternalStore(line ? onLayers : never, isCovered, () => false);

// In the bar the timeline takes presses beyond its line, up to where these buttons are.
const over = "relative z-20 shrink-0";
let place: HTMLElement | null = null;
const places = new Set<() => void>();
const onPlace = (listener: () => void) => {
  places.add(listener);
  return () => void places.delete(listener);
};
const setPlace = (element: HTMLElement | null) => {
  place = element;
  places.forEach((listener) => listener());
};

/** Where the line stands in a Sheet that covers the bar and holds what the bar does (the mixer's). */
export function NoticePlace() {
  return <div ref={setPlace} />;
}

const surface =
  "pointer-events-auto w-full max-w-xl rounded-[1.25rem] bg-bar shadow-(--float-shadow)";
// Below the player's own top row: Back, Identify song and Info stay in reach.
const topPlace =
  "window-controls-inset pointer-events-none fixed inset-x-0 top-(--player-top,0px) z-60 flex justify-center px-2 pt-[max(.5rem,env(safe-area-inset-top))] sm:pt-4";

/**
 * The line where it has no bar to stand in: in the bar's place, or at the `top` of the player and the first screens. A
 * Dialog or a Sheet covers the bar too, so meanwhile it stands above that, or in it (NoticePlace).
 */
export function NoticeAlone({ line, at }: { line?: Shown; at: "bar" | "top" | "inside" }) {
  const isUnder = useIsUnder(line);
  const sheet = useSyncExternalStore(
    onPlace,
    () => place,
    () => null,
  );
  const row = line && (
    <LineRow key={line.id} line={line} top={at === "top" || isUnder} className={surface} />
  );
  if (line && sheet)
    return (
      <>
        <Announcement line={line} />
        {/* Its edges are those of what plays under it. */}
        {createPortal(<LineRow key={line.id} line={line} className="-mr-2.5 px-0 pt-3" />, sheet)}
      </>
    );
  return (
    <>
      <Announcement line={line} />
      {row && isUnder && createPortal(<div className={topPlace}>{row}</div>, document.body)}
      {row && !isUnder && at === "top" && <div className={topPlace}>{row}</div>}
      {row && !isUnder && at === "bar" && (
        <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center px-2 pb-2">
          {row}
        </div>
      )}
    </>
  );
}

/** In the bar, in its own surface: one row above what plays. */
export function NoticeLine({ line }: { line?: Shown }) {
  if (useIsUnder(line) || !line) return null;
  return <LineRow key={line.id} line={line} className="border-b border-foreground/10 pr-2.5" />;
}

/**
 * The line itself: the picture of what it is about, what happened, its title second and cut, one button and Close. It
 * never takes the focus.
 */
function LineRow({ line, top, className }: { line: Shown; top?: boolean; className?: string }) {
  const { tvPresentation } = useSessionGate();
  const { action } = line;
  const router = useRouter();
  const row = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  // Closing it, also by its own button, hands the focus back to where it was.
  useEffect(
    () => () => {
      hold("pointer", false);
      hold("focus", false);
    },
    [],
  );
  const leave = (then?: () => void) => {
    const isInside = row.current?.contains(document.activeElement);
    if (!line.lasting) close();
    then?.();
    if (!isInside || line.lasting) return;
    if (cameFrom.current?.isConnected) cameFrom.current.focus({ preventScroll: true });
    else returnLostFocus(router);
  };
  return (
    <div
      ref={row}
      data-notice={top ? "top" : "bar"}
      data-notice-sign={line.sign}
      // A press here is no press beside an open menu or dialog (kit's isToastPress).
      data-slot="toast-viewport"
      data-tv-local-only={line.own ? "" : undefined}
      data-nav-row
      className={cn(
        "flex min-w-0 items-center gap-3 py-1.5 pr-1.5 pl-3 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2",
        className,
      )}
      // A TV's pointer is parked somewhere, not pointing.
      onPointerEnter={() => !tvPresentation && hold("pointer", true)}
      onPointerLeave={() => hold("pointer", false)}
      onFocus={({ relatedTarget }) => {
        if (relatedTarget instanceof HTMLElement && !row.current?.contains(relatedTarget))
          cameFrom.current = relatedTarget;
        // A pressed button keeps the focus long after the press; only keys stay on it to decide.
        if (document.activeElement?.matches(":focus-visible") || tvPresentation)
          hold("focus", true);
      }}
      onBlur={({ relatedTarget }) => {
        hold("focus", false);
        // Left by the keys (navigation.ts) or by a press on nothing, not for another window.
        if (!relatedTarget && document.hasFocus() && row.current?.isConnected)
          cameFrom.current?.focus({ preventScroll: true });
      }}
    >
      <Sign line={line} />
      <span className="flex min-w-0 flex-1 flex-col py-1 text-body sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2.5">
        <span className="font-semibold">{line.text}</span>
        {line.detail && (
          <span
            title={line.detail}
            className={cn(
              "min-w-0 text-meta text-muted-foreground",
              line.sign ? "line-clamp-3" : "truncate",
            )}
          >
            {line.detail}
          </span>
        )}
      </span>
      {action && (
        <Button
          data-notice-action
          variant="secondary"
          className={over}
          onClick={() => leave(action.run)}
        >
          {action.label}
        </Button>
      )}
      {!line.lasting && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close"
          title="Close"
          className={over}
          onClick={() => leave()}
        >
          <XIcon aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

function Sign({ line }: { line: Shown }) {
  if (line.sign === "offline")
    return <WifiOffIcon aria-hidden="true" className="size-5 shrink-0" />;
  if (line.about && !line.about.several) {
    const { title, thumbnail, images } = line.about;
    return (
      <span className="relative shrink-0">
        <span className="block size-9 overflow-hidden rounded-md">
          <MediaArtwork
            title={title}
            thumbnail={thumbnail}
            images={images}
            className="aspect-square object-cover"
          />
        </span>
        {line.sign === "failed" && (
          <TriangleAlertIcon
            aria-hidden="true"
            className="absolute -right-1.5 -bottom-1.5 size-4.5 rounded-full bg-bar p-0.5"
          />
        )}
      </span>
    );
  }
  if (line.sign === "failed")
    return <TriangleAlertIcon aria-hidden="true" className="size-5 shrink-0" />;
  return null;
}

/** For a screen reader, wherever the line stands: what failed at once, the rest when it pauses. */
export function Announcement({
  line,
}: {
  line?: Pick<Shown, "text" | "detail" | "sign" | "isStatus">;
}) {
  const words = line && !line.isStatus && [line.text, line.detail].filter(Boolean).join(", ");
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {line?.sign !== "failed" && words}
      </span>
      <span role="alert" aria-live="assertive" className="sr-only">
        {line?.sign === "failed" && words}
      </span>
    </>
  );
}
