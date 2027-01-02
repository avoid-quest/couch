import { CouchMark, ScrollArea, lazyPart } from "@avoid.quest/ui";
import { Link, Outlet, useLocation, useMatches } from "@tanstack/react-router";
import {
  Component,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ErrorInfo,
  type PropsWithChildren,
  type ReactNode,
  type RefObject,
} from "react";

import { CouchPlayer } from "@/components/CouchPlayer";
import { Light } from "@/components/Light";
import { LoadBoundary } from "@/components/LoadBoundary";
import { DidntLoad, Problem } from "@/components/Problem";
import { deviceName } from "@/copy";
import { coverAt } from "@/cover";
import { DetailFocusRestoration } from "@/detail-navigation";
import { ignore } from "@/ignore";
import { cn } from "@/lib/utils";
import { logFailure } from "@/log";
import { useNativeWindowTitle } from "@/native-window-title";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { ShareControl, SharingLine } from "@/sections/share/ShareControl";
import { CouchSwitch } from "@/sections/shell/CouchSwitch";
import {
  useFirstRun,
  usePlaybackDevice,
  useRememberCouchName,
  useShellReady,
} from "@/sections/shell/PlaybackDevice";
import { UpdateCue } from "@/sections/updates/UpdateCue";
import { deviceId } from "@/session/device-id";
import { useMediaSession } from "@/session/media-session";
import { livePlayback } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { hear, onBlocked } from "@/session/tap-to-hear";
import { dismiss, failed, waitingForTap } from "@/toasts";
import { useIdleCursor } from "@/useIdleCursor";

import { welcomePath } from "../../../shared/page-paths";
import { settingsPageForPath } from "../../../shared/settings-pages";
import { useBottomBar } from "./bottom-bar";
import { HeaderSearch } from "./HeaderSearch";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { NoticeAlone, useLine } from "./NoticeLine";
import { NowPlayingBar, PlaceBar } from "./NowPlayingBar";
import { PlayingNowButton } from "./PlayingNow";
import { ShellContext, useShell } from "./shell-context";
import { StatusLine } from "./StatusLine";
import { useTrayStatus } from "./tray-status";
import { useTvKeys } from "./tv-keys";
import { useTvName } from "./tv-name";
import { TvScreens } from "./TvScreens";
import { useShellValue } from "./useShellValue";

const DigitalClock = lazyPart(() =>
  import("@/components/DigitalClock").then((loaded) => ({
    default: loaded.DigitalClock,
  }))
);
const FirstRun = lazyPart(() =>
  import("@/sections/shell/FirstRun").then((loaded) => ({
    default: loaded.FirstRun,
  }))
);
const PairingPage = lazyPart(() => import("./PairingPage"));

const sections = ["Home", "Saved", "Remote", "Settings"];

export type { ShellValue } from "./useShellValue";
export { useShell } from "./shell-context";

class ShellErrorBoundary extends Component<
  PropsWithChildren,
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    logFailure(error, info.componentStack);
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <main id="main" className="px-(--gutter) py-6">
        <DidntLoad
          page
          title="This page didn't load"
          error={this.state.error}
          onRetry={() => this.setState({ error: null })}
        />
      </main>
    );
  }
}

function ShellLight() {
  const { artwork } = useWhatPlays();
  return <Light playing={coverAt(artwork.thumbnail, artwork.images, 16)} />;
}

function useTapToHear() {
  const { state } = useSessionGate();
  const isAtWelcome = useLocation({
    select: ({ pathname }) => pathname === welcomePath,
  });
  const isWelcome = isAtWelcome && !livePlayback(state);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser says when it lets no sound out.
  useEffect(() => {
    if (isWelcome) return;
    const unsubscribe = onBlocked((blocked) => {
      if (blocked) waitingForTap(hear);
      else dismiss("tap-to-hear");
    });
    return () => {
      unsubscribe();
      dismiss("tap-to-hear");
    };
  }, [isWelcome]);
}

function MediaSessionBridge() {
  useMediaSession();
  useTapToHear();
  return null;
}

function ConnectionStatus() {
  const {
    nativeHost,
    localHost,
    state,
    status,
    details,
    credentials,
    connected,
  } = useSessionGate();
  const device = usePlaybackDevice();
  const remoteApp = nativeHost && !localHost;
  const name = deviceName(
    state?.installationName ??
      details?.name ??
      (remoteApp && device?.address
        ? device.address.replace(/^https?:\/\//iu, "")
        : undefined)
  );
  if (status === "connection-rejected")
    return (
      <Problem
        error={`${name} doesn't open at this address. Use the address it shows.`}
      />
    );
  if (!credentials || status === "pairing-required") return null;
  if (!connected) return null;
  if (state?.player.status === "unavailable" && state.player.error)
    return <StatusLine>{state.player.error}</StatusLine>;
  return null;
}

function AppPage({ children }: PropsWithChildren) {
  const { nativeHost, tvPresentation } = useSessionGate();
  const className = "app-page flex min-w-0 flex-1 flex-col";
  const found = { "data-scroll-restoration-id": "app-page" };
  return nativeHost && !tvPresentation && !/Mac/u.test(navigator.platform) ? (
    <ScrollArea
      className="app-page-scroll flex min-h-0 min-w-0 flex-1 flex-col"
      viewportClassName={className}
      viewportProps={found}
    >
      {children}
    </ScrollArea>
  ) : (
    <div className={className} {...found}>
      {children}
    </div>
  );
}

function useTopBar(ref: RefObject<HTMLElement | null>, shown: boolean) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The page leaves as much room at its top as the header takes.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !shown) return;
    const root = document.documentElement.style;
    const publish = () =>
      root.setProperty("--top-bar", `${element.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element, { box: "border-box" });
    return () => {
      observer.disconnect();
      root.removeProperty("--top-bar");
    };
  }, [ref, shown]);
}

function SectionTabs({ className }: { className: string }) {
  const { section, sectionUrl } = useShell();
  const { tvPresentation, state } = useSessionGate();
  const remote =
    !tvPresentation && !!state?.devices?.some((device) => device.tv);
  return (
    <nav
      data-app-nav
      aria-label="Main navigation"
      className={cn("tabs", className)}
    >
      {sections
        .filter((name) => name !== "Remote" || remote)
        .map((name) => (
          <Link
            key={name}
            to={sectionUrl(name)}
            aria-current={section === name ? "page" : undefined}
          >
            {name}
          </Link>
        ))}
    </nav>
  );
}

type Gate = ReturnType<typeof useSessionGate>;

function AppHeader({
  ref,
  hidden,
  gate: { tvPresentation, credentials, connected },
  installationName,
  tvName,
  status,
  onShortcuts,
}: {
  ref: RefObject<HTMLElement | null>;
  hidden: boolean;
  gate: Gate;
  installationName: string | undefined;
  tvName: string;
  status: ReactNode;
  onShortcuts: (opener: HTMLElement | null) => void;
}) {
  const { pathname } = useLocation();
  const { section, statusLabel } = useShell();
  const settingsPage = settingsPageForPath(pathname) ?? "";
  return (
    <header
      ref={ref}
      hidden={hidden}
      className="app-header drag-region @container/header sticky top-0 z-30 shrink-0"
    >
      <div className="app-header-controls drag-region window-controls-inset">
        <div className="app-header-couch flex min-w-0 items-center">
          {tvPresentation ? (
            <span className="text-body text-soft flex min-w-0 items-center gap-2.5">
              <CouchMark connected={connected} />
              <span className="truncate">{tvName}</span>
            </span>
          ) : (
            <CouchSwitch
              key={pathname}
              credentials={credentials}
              connected={connected}
              status={statusLabel}
              installationName={installationName}
              onShortcuts={section !== "Remote" ? onShortcuts : undefined}
            />
          )}
        </div>
        <SectionTabs className="app-header-nav touch:hidden tv:flex" />
        <div className="app-header-search">
          {pathname !== "/" && (
            <div className="touch:hidden tv:contents contents">
              <PlayingNowButton />
            </div>
          )}
          <HeaderSearch className="touch:max-w-none max-w-90 flex-1" />
          <ShareControl />
        </div>
        {tvPresentation && (
          <LoadBoundary title="Clock didn't load" onError={ignore}>
            <DigitalClock className="text-muted-foreground" />
          </LoadBoundary>
        )}
      </div>
      <div
        data-app-status
        className="flex flex-wrap items-center gap-2 px-(--gutter) pb-3 empty:hidden"
      >
        {!["updates", "device-updates"].includes(settingsPage) && <UpdateCue />}
      </div>
      {status && (
        <div className="grid gap-3 px-(--gutter) pb-3 empty:hidden">
          {status}
        </div>
      )}
    </header>
  );
}

function AppFooter({
  ref,
  hidden,
  isShown,
  isCovered,
  gate: { state, connected, run },
  line,
}: {
  ref: RefObject<HTMLDivElement | null>;
  hidden: boolean;
  isShown: boolean;
  isCovered: boolean;
  gate: Gate;
  line: ReturnType<typeof useLine>;
}) {
  const { current, active, openPlayer } = useShell();
  const isOver = ["error", "ended"].includes(state?.player.status ?? "");
  const isPlaying = !isCovered && !!current && (active || isOver);
  const playsElsewhere =
    !!state?.playsOn && state.playsOn.deviceId !== deviceId();
  const hasPlace = !isCovered && !isPlaying && (playsElsewhere || !!current);
  return (
    <div ref={ref} className="app-footer" hidden={hidden}>
      {isShown && (
        <>
          <NoticeAlone line={line} at={isPlaying ? "inside" : "bar"} />
          <SharingLine />
        </>
      )}
      {isPlaying && !hidden && state && (
        <NowPlayingBar
          news={line}
          state={state}
          connected={connected}
          run={run}
          onOpen={openPlayer}
        />
      )}
      {hasPlace && state && (
        <PlaceBar state={state} connected={connected} run={run} />
      )}
      <SectionTabs className="touch:flex tv:hidden hidden" />
    </div>
  );
}
// oxlint-disable-next-line complexity -- The shell puts its parts together: nearly each condition shows or hides one of them.
function ShellChrome({ children }: PropsWithChildren) {
  const shell = useShell();
  const gate = useSessionGate();
  const { nativeHost, localHost, tvPresentation, credentials, state } = gate;
  const { section, statusLabel } = shell;
  const { pathname } = useLocation();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsOpener = useRef<HTMLElement>(null);
  const [previewMounted, setPreviewMounted] = useState(false);
  if (tvPresentation && state?.appearance?.preview && !previewMounted)
    setPreviewMounted(true);
  const name = gate.details?.name;
  const installationName = state?.installationName ?? name;
  useNativeWindowTitle(nativeHost, state, gate.connected, name);
  useTrayStatus(statusLabel);
  useTvKeys(tvPresentation, {
    onHome: () => shell.changeSection("Home"),
    onInfo: () => {
      if (section !== "Now") shell.openPlayer("info");
    },
  });
  const device = usePlaybackDevice();
  const setupPending = useFirstRun(credentials);
  const paired = !!credentials && !gate.pairingRequired;
  useShellReady(!localHost || paired);
  const playerVisible = useMatches({
    select: (matches) => matches.some((match) => match.routeId === "/now"),
  });
  const remoteVisible = useMatches({
    select: (matches) => matches.some((match) => match.routeId === "/remote"),
  });
  const onPlayer = paired && playerVisible;
  const isWelcome = paired && pathname === welcomePath;
  useIdleCursor(tvPresentation && !onPlayer);
  const tvName = useTvName();
  useRememberCouchName(installationName);
  const footer = useRef<HTMLDivElement>(null);
  const hasFooter = paired && !setupPending && !onPlayer && !isWelcome;
  useBottomBar(footer, hasFooter);
  const header = useRef<HTMLElement>(null);
  useTopBar(header, paired && !setupPending);
  const line = useLine();
  const status = <ConnectionStatus />;

  if (credentials && device && setupPending)
    return (
      <div className="app-shell drag-region flex flex-col">
        <LoadBoundary page title="Setup didn't load">
          <FirstRun credentials={credentials} device={device} />
        </LoadBoundary>
        <NoticeAlone line={line} at="top" />
      </div>
    );

  return (
    <div
      className={cn(
        "app-shell flex flex-col",
        tvPresentation && "tv-shell",
        !paired && "drag-region"
      )}
    >
      <main id="main" className="flex flex-1 flex-col">
        {tvPresentation && (
          <TvScreens
            gate={gate}
            isPaired={paired}
            isPreviewing={previewMounted}
            onPreviewFailed={(error) => {
              setPreviewMounted(false);
              failed("Display size preview didn't load", error);
            }}
          />
        )}
        <div
          className="tv-browser flex flex-1 flex-col"
          data-tv-navigation-scope={tvPresentation ? "" : undefined}
        >
          <output className="sr-only">{statusLabel}</output>
          {paired && (
            <AppHeader
              ref={header}
              hidden={onPlayer || isWelcome}
              gate={gate}
              installationName={installationName}
              tvName={tvName}
              status={!onPlayer && status}
              onShortcuts={(opener) => {
                shortcutsOpener.current = opener;
                setShortcutsOpen(true);
              }}
            />
          )}
          <AppPage>
            {!paired ? (
              <LoadBoundary page title="Pairing didn't load">
                <PairingPage status={status} />
              </LoadBoundary>
            ) : (
              <>
                {!tvPresentation && section !== "Remote" && (
                  <KeyboardShortcuts
                    open={shortcutsOpen}
                    onOpenChange={setShortcutsOpen}
                    openerRef={shortcutsOpener}
                  />
                )}
                <div
                  className={cn(
                    "isolate min-w-0 flex-1",
                    isWelcome
                      ? "flex flex-col"
                      : !onPlayer && "px-(--gutter) pt-8 pb-12"
                  )}
                >
                  {children}
                </div>
              </>
            )}
          </AppPage>
          {paired && (
            <AppFooter
              ref={footer}
              hidden={onPlayer || isWelcome}
              isShown={hasFooter}
              isCovered={playerVisible || remoteVisible}
              gate={gate}
              line={line}
            />
          )}
          {!hasFooter && <NoticeAlone line={line} at="top" />}
        </div>
      </main>
    </div>
  );
}

export function AppShell() {
  const { state, run } = useSessionGate();
  const shell = useShellValue();
  return (
    <ShellErrorBoundary>
      <DetailFocusRestoration />
      <ShellContext.Provider value={shell}>
        <ShellLight />
        <CouchPlayer
          state={shell.section === "Remote" ? null : state}
          run={run}
        >
          <ShellChrome>
            <Outlet />
          </ShellChrome>
        </CouchPlayer>
      </ShellContext.Provider>
      <MediaSessionBridge />
    </ShellErrorBoundary>
  );
}
