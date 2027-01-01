import { Button, NowPlayingBar } from "@avoid.quest/ui";
import { useRouter } from "@tanstack/react-router";
import { WifiOffIcon } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { deviceName, TRY_AGAIN } from "@/copy";
import { ignore } from "@/ignore";
import { cn } from "@/lib/utils";
import { reloadAppShell } from "@/register-sw";
import { useSessionGate } from "@/session/session-context";
import { useStateFor } from "@/state-for";
import { close, currentLine, hold, onLine, type Line } from "@/toasts";

import { returnLostFocus } from "./bottom-bar";

export type Shown = Omit<Line, "id" | "kind"> & {
  id: number | string;
  sign?: "failed" | "offline";
  isStatus?: boolean;
  own?: boolean;
  lasting?: boolean;
};

const settles = 1_000;
const isLong = 5_000;

function useConnectionLine(): Shown | undefined {
  const { status, state, details, localHost, reconnect } = useSessionGate();
  const isLost = status === "reconnecting" || status === "server-unavailable";
  const [tries, setTries] = useStateFor(isLost, () => 0);
  const [stage, setStage] = useStateFor<"moment" | "lost" | "long">(
    `${isLost} ${tries}`,
    () => (tries ? "lost" : "moment")
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Timers count how long a page in sight has been without Couch.
  useEffect(() => {
    if (!isLost) return;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const count = () => {
      timers = [
        setTimeout(() => setStage("lost"), settles),
        setTimeout(() => setStage("long"), isLong),
      ];
    };
    const turn = () => {
      for (const timer of timers) clearTimeout(timer);
      if (document.hidden) setStage("moment");
      else count();
    };
    if (!document.hidden) count();
    document.addEventListener("visibilitychange", turn);
    return () => {
      for (const timer of timers) clearTimeout(timer);
      document.removeEventListener("visibilitychange", turn);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again counts from the start.
  }, [isLost, tries, setStage]);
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
      : "Check your Wi-Fi",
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
const never = () => ignore;
const isCovered = () => document.querySelector(covers) !== null;
const useIsUnder = (line?: Shown) =>
  useSyncExternalStore(line ? onLayers : never, isCovered, () => false);

let place: HTMLElement | null = null;
const places = new Set<() => void>();
const onPlace = (listener: () => void) => {
  places.add(listener);
  return () => void places.delete(listener);
};
const setPlace = (element: HTMLElement | null) => {
  place = element;
  for (const listener of places) listener();
};

export function NoticePlace() {
  return <div ref={setPlace} />;
}

const surface = "pointer-events-auto";
const topPlace =
  "notice-top window-controls-inset pointer-events-none fixed inset-x-0 top-(--player-top,0px) z-60 flex justify-center px-(--gutter) pt-[max(.5rem,env(safe-area-inset-top))] pb-8";

export function NoticeAlone({
  line,
  at,
}: {
  line?: Shown;
  at: "bar" | "top" | "inside";
}) {
  const isUnder = useIsUnder(line);
  const sheet = useSyncExternalStore(
    onPlace,
    () => place,
    () => null
  );
  const row = line && (
    <LineRow
      key={line.id}
      line={line}
      top={at === "top" || isUnder}
      className={surface}
    />
  );
  if (line && sheet)
    return (
      <>
        <Announcement line={line} />
        {createPortal(
          <LineRow key={line.id} line={line} className="-mr-2.5 px-0 pt-3" />,
          sheet
        )}
      </>
    );
  return (
    <>
      <Announcement line={line} />
      {row &&
        isUnder &&
        createPortal(<div className={topPlace}>{row}</div>, document.body)}
      {row && !isUnder && at === "top" && <div className={topPlace}>{row}</div>}
      {row && !isUnder && at === "bar" && (
        <NowPlayingBar
          title=""
          label="Couch says"
          notice={row}
          className="absolute inset-x-0 bottom-full px-(--gutter)"
        >
          {null}
        </NowPlayingBar>
      )}
    </>
  );
}

export function useNotice(line?: Shown) {
  const isUnder = useIsUnder(line);
  return line && !isUnder ? <LineRow key={line.id} line={line} /> : undefined;
}

const doublePressMs = 400;

function keepPlace(line: HTMLElement | null) {
  const box = line?.getBoundingClientRect();
  if (!box) return;
  const press = new AbortController();
  window.addEventListener(
    "click",
    (event) => {
      const { clientX: x, clientY: y } = event;
      if (
        !event.detail ||
        x < box.left ||
        x > box.right ||
        y < box.top ||
        y > box.bottom
      )
        return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, signal: press.signal }
  );
  setTimeout(() => press.abort(), doublePressMs);
}

function LineRow({
  line,
  top,
  className,
}: {
  line: Shown;
  top?: boolean;
  className?: string;
}) {
  const { tvPresentation } = useSessionGate();
  const { action } = line;
  const router = useRouter();
  const row = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A line that goes lets go of its own clock.
  useEffect(
    () => () => {
      hold("pointer", false);
      hold("focus", false);
    },
    []
  );
  const leave = (then?: () => void) => {
    const isInside = row.current?.contains(document.activeElement);
    if (!line.lasting) {
      keepPlace(row.current);
      close();
    }
    then?.();
    if (!isInside || line.lasting) return;
    if (cameFrom.current?.isConnected)
      cameFrom.current.focus({ preventScroll: true });
    else returnLostFocus(router);
  };
  return (
    <div
      ref={row}
      data-notice={top ? "top" : "bar"}
      data-notice-sign={line.sign}
      data-slot="toast-viewport"
      data-tv-local-only={line.own ? "" : undefined}
      data-nav-row
      className={cn(
        "motion-safe:animate-in motion-safe:fade-in-0 flex min-w-0 items-center gap-3 motion-safe:duration-200",
        className
      )}
      onPointerEnter={() => !tvPresentation && hold("pointer", true)}
      onPointerLeave={() => hold("pointer", false)}
      onFocus={({ relatedTarget }) => {
        if (
          relatedTarget instanceof HTMLElement &&
          !row.current?.contains(relatedTarget)
        )
          cameFrom.current = relatedTarget;
        if (document.activeElement?.matches(":focus-visible") || tvPresentation)
          hold("focus", true);
      }}
      onBlur={({ relatedTarget }) => {
        hold("focus", false);
        if (!relatedTarget && document.hasFocus() && row.current?.isConnected)
          cameFrom.current?.focus({ preventScroll: true });
      }}
    >
      {line.sign === "offline" && (
        <WifiOffIcon aria-hidden="true" className="size-5 shrink-0" />
      )}
      <span className="grid min-w-0">
        <span className="text-body truncate">{line.text}</span>
        {line.detail && (
          <span title={line.detail} className="text-meta text-soft truncate">
            {line.detail}
          </span>
        )}
      </span>
      {action && (
        <Button
          data-notice-action
          variant="secondary"
          className="shrink-0"
          onClick={() => leave(action.run)}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}

export function Announcement({
  line,
}: {
  line?: Pick<Shown, "text" | "detail" | "sign" | "isStatus">;
}) {
  const words =
    line &&
    !line.isStatus &&
    [line.text, line.detail].filter(Boolean).join(", ");
  return (
    <>
      <output aria-live="polite" className="sr-only">
        {line?.sign !== "failed" && words}
      </output>
      <span role="alert" aria-live="assertive" className="sr-only">
        {line?.sign === "failed" && words}
      </span>
    </>
  );
}
