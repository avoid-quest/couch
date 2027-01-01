import { CouchMark, ScrollArea, lazyPart } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";
import {
  defaultStringifySearch,
  Link,
  Outlet,
  useLocation,
  useMatches,
  useRouter,
} from "@tanstack/react-router";
import {
  Component,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ErrorInfo,
  type PropsWithChildren,
  type RefObject,
} from "react";

import { apiSend, unpaired } from "@/api/client";
import { CouchPlayer } from "@/components/CouchPlayer";
import { Light } from "@/components/Light";
import { LoadBoundary } from "@/components/LoadBoundary";
import { DidntLoad, Problem } from "@/components/Problem";
import { deviceName } from "@/copy";
import { coverAt } from "@/cover";
import {
  collectionLocation,
  DetailFocusRestoration,
  useDetailNavigation,
} from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { useNativeWindowTitle } from "@/native-window-title";
import { useNavigation } from "@/navigation";
import { useRadioClock } from "@/radio-clock";
import {
  readSearchState,
  searchLocation,
  type SearchRouteState,
} from "@/search-route";
import type { SearchScope } from "@/search-scope";
import type { HistoryPlayback, PlayHow } from "@/sections/home/HomePage";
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
import { deviceId, showsPicture } from "@/session/device-id";
import { providerAction, radioAction } from "@/session/enqueue";
import { useMediaSession } from "@/session/media-session";
import { whenIdle } from "@/session/parts";
import { livePlayback } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { hear, onBlocked } from "@/session/tap-to-hear";
import { wasAnswered } from "@/session/what-failed";
import { dismiss, failed, waitingForTap } from "@/toasts";
import { useIdleCursor } from "@/useIdleCursor";

import {
  browsePaths,
  pathForSection,
  sectionForPath,
  welcomePath,
} from "../../../shared/page-paths";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import type { ProviderItem } from "../../../shared/providers";
import { freshRadioProgramme, type RadioStation } from "../../../shared/radio";
import {
  settingsPageForPath,
  settingsPagePath,
  type SettingsPage,
} from "../../../shared/settings-pages";
import type { HistorySelection } from "../../../shared/viewing";
import { useBottomBar } from "./bottom-bar";
import { HeaderSearch } from "./HeaderSearch";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { NoticeAlone, useLine } from "./NoticeLine";
import { NowPlayingBar, PlaceBar } from "./NowPlayingBar";
import { heardOrSeen, pictureFollows } from "./picture-follows";
import { PlayingNowButton } from "./PlayingNow";
import { readRadioRecents, writeRadioRecents } from "./radio-recents";
import { ShellContext } from "./shell-context";
import { StatusLine } from "./StatusLine";
import { useTrayStatus } from "./tray-status";
import { useTvKeys } from "./tv-keys";
import { useTvName } from "./tv-name";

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
const TvAppearancePreview = lazyPart(() =>
  import("./TvAppearancePreview").then((loaded) => ({
    default: loaded.TvAppearancePreview,
  }))
);
const TvRest = lazyPart(() =>
  import("./TvRest").then((loaded) => ({ default: loaded.TvRest }))
);
const PairingPage = lazyPart(() => import("./PairingPage"));

const sections = ["Home", "Saved", "Remote", "Settings"];

export type ShellValue = ReturnType<typeof useShellValue>;
export { useShell } from "./shell-context";
import { pageLabel } from "@/sections/settings/settings-scope";

import { useShell } from "./shell-context";

function useShellValue() {
  const {
    nativeHost,
    credentials,
    state,
    status,
    details,
    connected,
    run,
    booting,
    videoQualityPreference,
    playerTarget,
    tvPresentation,
  } = useSessionGate();
  const router = useRouter();
  const detailNavigation = useDetailNavigation();
  const location = useLocation();
  const section =
    sectionForPath(location.pathname, location.searchStr) ?? "Home";
  const settingsSection = settingsPageForPath(location.pathname);
  const at = location.pathname + location.searchStr;
  const [lastSearch, setLastSearch] = useState("");
  if (location.pathname === "/search" && lastSearch !== location.searchStr)
    setLastSearch(location.searchStr);
  const [lastBrowsePath, setLastBrowsePath] = useState("/");
  if (section !== "Now" && lastBrowsePath !== at) setLastBrowsePath(at);
  const hasNothingToShow =
    section === "Now" &&
    !playerTarget &&
    !!state &&
    !state.currentEntryId &&
    location.search.queue !== true;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The router leaves the player when Core says that its item is over.
  useEffect(() => {
    if (hasNothingToShow) router.history.replace(lastBrowsePath);
  }, [hasNothingToShow, lastBrowsePath, router]);
  const installationId = credentials?.installationId ?? details?.installationId;
  const [recentRadio, setRecentRadio] = useState<{
    installationId?: string;
    stations: RadioStation[];
  }>({ stations: [] });
  if (recentRadio.installationId !== installationId)
    setRecentRadio({
      installationId,
      stations: installationId ? readRadioRecents(installationId) : [],
    });

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser's tab shows the page's name.
  useEffect(() => {
    if (nativeHost) return;
    document.title = settingsSection
      ? `${pageLabel(settingsSection)} · Settings · Couch`
      : section === "Now" || section === "Home"
        ? "Couch"
        : `${section} · Couch`;
  }, [nativeHost, section, settingsSection]);

  const sectionUrl = (name: string) =>
    name === "Search"
      ? searchLocation(readSearchState(lastSearch))
      : pathForSection(name);
  const changePage = (name: string) => {
    const to = sectionUrl(name);
    if (to !== at) {
      if (name === "Now") {
        if (section === "Now")
          void router.navigate({
            href: to,
            replace: true,
            state: (previous) => previous,
          });
        else detailNavigation.open(to);
      } else router.history.push(to);
    }
  };
  const changeSection = changePage;
  const openPlayer = (panel?: "queue" | "info", deviceId?: string) => {
    const targetDeviceId = deviceId ?? playerTarget?.id;
    const href = `/now${defaultStringifySearch({ queue: panel === "queue" || undefined, targetDeviceId })}`;
    if (playerTarget && targetDeviceId === playerTarget.id)
      void router.navigate({ href, replace: true, state: location.state });
    else if (targetDeviceId)
      detailNavigation.open(
        href,
        section === "Remote" && panel === "queue"
          ? '[data-remote-page] button[aria-label="Up next"]'
          : undefined
      );
    else if (section === "Now")
      void router.navigate({
        href,
        replace: true,
        state: (previous) => previous,
      });
    else
      detailNavigation.open(
        href,
        undefined,
        panel === "info" ? { playerInfo: true } : undefined
      );
  };
  const picture = showsPicture(state) ? state?.playback : null;
  const pickedPicture = useRef<string | null>(null);
  const selectPlayback = async (id: string) => {
    const picked = state?.playbacks?.find((playback) => playback.id === id);
    pickedPicture.current =
      id !== state?.playback && showsPicture(picked) ? id : null;
    if (!(await run({ type: "selectPlayback", playbackId: id }))) {
      if (pickedPicture.current === id) pickedPicture.current = null;
      return;
    }
    if (playerTarget) changePage("Now");
  };
  const playback = state?.playbacks?.find(
    (playback) => playback.id === state.playback
  );
  const pictured = !!picture && !playback?.audioOnly;
  const presentation = state?.presentationId;
  const shownPicture = useRef<{
    picture?: string | null;
    presentation?: string | null;
    settled: boolean;
  } | null>(null);
  const isKnown = !!state;
  const isByHand = !!state?.playedBy;
  const followPicture = useEffectEvent(
    (
      now: {
        picture?: string | null;
        presentation?: string | null;
        pictured: boolean;
        isByHand: boolean;
      } | null
    ) => {
      const before = now && shownPicture.current;
      if (!now || !before) {
        shownPicture.current = now && { ...now, settled: true };
        return;
      }
      const isSame = before.presentation === now.presentation;
      const settled = isSame ? before.settled : !now.presentation;
      const newlySelected = now.picture && now.picture !== before.picture;
      const picked = now.picture && now.picture === pickedPicture.current;
      if (picked) pickedPicture.current = null;
      const explicitlyStarted = now.isByHand && !settled;
      shownPicture.current = { ...now, settled: settled || explicitlyStarted };
      if (
        now.pictured &&
        !picked &&
        shownPicture.current.settled &&
        (newlySelected || explicitlyStarted) &&
        section !== "Now" &&
        (tvPresentation || location.pathname !== welcomePath)
      ) {
        const from = router.latestLocation.href;
        whenIdle(() => router.latestLocation.href === from && openPlayer(), {
          timeout: 50,
        });
      }
    }
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core starts a picture, and the router opens the player for it.
  useEffect(
    () =>
      followPicture(
        isKnown ? { picture, presentation, pictured, isByHand } : null
      ),
    [picture, presentation, pictured, isByHand, isKnown]
  );
  const wasHeard = useRef(false);
  const playsAs = heardOrSeen(state?.player, playback, !!picture);
  const followSound = useEffectEvent(
    (now: typeof playsAs, startedByHand: boolean) => {
      const next = pictureFollows(wasHeard.current, now, {
        isTv: tvPresentation,
        isByHand: startedByHand,
      });
      wasHeard.current = next.wasHeard;
      if (next.opens && section !== "Now") openPlayer();
    }
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core goes from sound to a picture, and the router opens the player for it.
  useEffect(() => followSound(playsAs, isByHand), [playsAs, isByHand]);
  const focusSearch = () => {
    const focus = () => {
      const field = document.getElementById("media-search");
      field?.focus();
      if (field instanceof HTMLInputElement) field.select();
    };
    if (section === "Now")
      void router.navigate({ href: lastBrowsePath }).then(focus);
    else focus();
  };
  const [searchScope, setSearchScope] = useState<SearchScope | null>(null);
  if (location.pathname === "/search" && searchScope) setSearchScope(null);
  const scopeSearch = (source: string) => {
    setSearchScope({ source });
    focusSearch();
  };
  const leavePlayer = () => {
    detailNavigation.back(playerTarget ? "/remote" : lastBrowsePath);
  };
  const changeSettingsSection = (page: SettingsPage | null) => {
    const to = settingsPagePath(page);
    if (to !== location.pathname) router.history.push(to);
  };
  const changeSearch = (state: SearchRouteState) => {
    const to = searchLocation(state);
    if (to !== at) router.history.replace(to);
  };
  useNavigation(() => {
    if (["/collection", "/item", ...browsePaths].includes(location.pathname)) {
      detailNavigation.back(pathForSection(section));
      return;
    }
    if (section === "Now") leavePlayer();
    else if (section !== "Home" || location.search.edit) changeSection("Home");
  });

  const enqueueProvider = (
    item: ProviderItem,
    playNow: boolean,
    how: PlayHow = {}
  ) => run(providerAction(item, playNow, how, videoQualityPreference.quality));
  const enqueueRadio = (
    station: RadioStation,
    playNow: boolean,
    how: PlayHow = {}
  ) => {
    const owner = installationId;
    const result = run(radioAction(station, playNow, how));
    if (playNow)
      void result.then((ok) => {
        if (!ok || !owner) return;
        setRecentRadio((current) => {
          const next = [
            station,
            ...(current.installationId === owner
              ? current.stations
              : readRadioRecents(owner)
            ).filter((entry) => entry.id !== station.id),
          ].slice(0, 8);
          writeRadioRecents(owner, next);
          return { installationId: owner, stations: next };
        });
      });
    return result;
  };
  const openProvider = useCallback(
    (item: ProviderItem, focusSelector?: string) =>
      detailNavigation.open(collectionLocation(item), focusSelector),
    [detailNavigation]
  );

  const { mutateAsync: playProgress } = useMutation({
    mutationFn: ({
      mediaId,
      on,
      ...body
    }: {
      mediaId: string;
      on?: PlayOutput[];
      fromStart: boolean;
      position?: number;
      profileId: string;
      selection?: HistorySelection;
    }) =>
      apiSend(
        credentials ?? unpaired,
        `/api/progress/${encodeURIComponent(mediaId)}/play${playOnQuery(on)}`,
        body,
        "POST",
        35_000
      ),
  });
  const profileId = state?.activeProfile.id;
  const playHistory = useCallback<HistoryPlayback>(
    async function playHistory(item, options) {
      if (item.playable && credentials && profileId !== undefined) {
        try {
          await playProgress({
            mediaId: item.mediaId,
            on: options.on,
            fromStart: options.fromStart === true,
            position: options.position,
            profileId,
            ...(options.selection ? { selection: options.selection } : {}),
          });
          return true;
        } catch (reason) {
          failed("Couldn't play", reason, {
            retry: wasAnswered(reason)
              ? () => void playHistory(item, options)
              : undefined,
          });
          return false;
        }
      }
      if (item.queueEntryId)
        return run({
          type: "play",
          entryId: item.queueEntryId,
          fromStart: options.fromStart,
        });
      failed("Can't play this anymore");
      return Promise.resolve(false);
    },
    [credentials, profileId, playProgress, run]
  );

  const player = state?.player;
  const metadataNow = useRadioClock([], state?.radioProgramme);
  const programme =
    connected && freshRadioProgramme(state?.radioProgramme, metadataNow)
      ? state?.radioProgramme
      : null;
  const current = state?.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const available = connected && !!player && player.status !== "unavailable";
  const active =
    !!player?.playbackId &&
    ["loading", "playing", "paused"].includes(player.status);
  const statusLabel = booting
    ? "Starting"
    : {
        connecting: "Connecting",
        syncing: "Syncing",
        connected:
          player?.status === "unavailable" ? "Can't play" : "Connected",
        reconnecting: "Reconnecting",
        "server-unavailable": "Can't reach Couch",
        "pairing-required": credentials ? "Pairing required" : "Not paired",
        "connection-rejected": "Wrong address",
        "build-mismatch": "Couch updated",
      }[status];

  const [browsePath = "/", browseSearch] = lastBrowsePath.split("?");

  return {
    credentials: credentials ?? unpaired,
    section,
    settingsSection,
    statusLabel,
    available,
    active,
    programme,
    current,
    playerBackLabel: sectionForPath(browsePath, browseSearch) ?? "Home",
    recentRadio: recentRadio.stations,
    changeSection,
    selectPlayback,
    openPlayer,
    leavePlayer,
    focusSearch,
    changeSearch,
    changeSettingsSection,
    searchScope,
    setSearchScope,
    scopeSearch,
    openProvider,
    enqueueProvider,
    enqueueRadio,
    playHistory,
    sectionUrl,
  };
}

class ShellErrorBoundary extends Component<
  PropsWithChildren,
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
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

function ShellLight() {
  const { artwork } = useWhatPlays();
  return <Light playing={coverAt(artwork.thumbnail, artwork.images, 16)} />;
}

function MediaSessionBridge() {
  useMediaSession();
  useTapToHear();
  return null;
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
        ? device.address.replace(/^https?:\/\//i, "")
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

function ShellChrome({ children }: PropsWithChildren) {
  const shell = useShell();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [previewMounted, setPreviewMounted] = useState(false);
  const shortcutsOpener = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const {
    nativeHost,
    localHost,
    tvPresentation,
    credentials,
    state,
    details,
    pairingRequired,
    connected,
    run,
  } = useSessionGate();
  useNativeWindowTitle(nativeHost, state, connected, details?.name);
  const { section, statusLabel, active, current } = shell;
  useTrayStatus(statusLabel);
  const setupPending = useFirstRun(credentials);
  const device = usePlaybackDevice();
  useTvKeys(tvPresentation, {
    onHome: () => shell.changeSection("Home"),
    onInfo: () => {
      if (section !== "Now") shell.openPlayer("info");
    },
  });
  const player = state?.player;
  const paired = !!credentials && !pairingRequired;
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
  const installationName = state?.installationName ?? details?.name;
  const tvName = useTvName();
  useRememberCouchName(installationName);
  const nowPlaying =
    !!current &&
    (active || player?.status === "error" || player?.status === "ended") &&
    !playerVisible &&
    !remoteVisible;
  const playsElsewhere =
    !!state?.playsOn && state.playsOn.deviceId !== deviceId();
  const showsPlace =
    !nowPlaying &&
    !playerVisible &&
    !remoteVisible &&
    (playsElsewhere || !!current);
  const footer = useRef<HTMLDivElement>(null);
  const hasFooter = paired && !setupPending && !onPlayer && !isWelcome;
  useBottomBar(footer, hasFooter);
  const header = useRef<HTMLElement>(null);
  useTopBar(header, paired && !setupPending);

  const line = useLine();
  const status = <ConnectionStatus />;
  if (tvPresentation && state?.appearance?.preview && !previewMounted)
    setPreviewMounted(true);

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
        {tvPresentation && paired && (
          <LoadBoundary title="Rest screen didn't load" onError={() => {}}>
            <TvRest
              playing={
                player?.status === "playing" || player?.status === "loading"
              }
            />
          </LoadBoundary>
        )}
        {tvPresentation && previewMounted && state?.appearance && (
          <LoadBoundary
            title="Display size preview didn't load"
            onError={(error) => {
              setPreviewMounted(false);
              failed("Display size preview didn't load", error);
            }}
          >
            <TvAppearancePreview
              appearance={state.appearance}
              credentials={credentials}
              connected={connected}
            />
          </LoadBoundary>
        )}
        <div
          className="tv-browser flex flex-1 flex-col"
          data-tv-navigation-scope={tvPresentation ? "" : undefined}
        >
          <span role="status" className="sr-only">
            {statusLabel}
          </span>
          {paired && (
            <header
              ref={header}
              hidden={onPlayer || isWelcome}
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
                      onShortcuts={
                        section !== "Remote"
                          ? (opener) => {
                              shortcutsOpener.current = opener;
                              setShortcutsOpen(true);
                            }
                          : undefined
                      }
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
                  <LoadBoundary title="Clock didn't load" onError={() => {}}>
                    <DigitalClock className="text-muted-foreground" />
                  </LoadBoundary>
                )}
              </div>
              <div
                data-app-status
                className="flex flex-wrap items-center gap-2 px-(--gutter) pb-3 empty:hidden"
              >
                {!["updates", "device-updates"].includes(
                  settingsPageForPath(pathname) ?? ""
                ) && <UpdateCue />}
              </div>
              {!onPlayer && (
                <div className="grid gap-3 px-(--gutter) pb-3 empty:hidden">
                  {status}
                </div>
              )}
            </header>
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
            <div
              ref={footer}
              className="app-footer"
              hidden={onPlayer || isWelcome}
            >
              {hasFooter && (
                <NoticeAlone line={line} at={nowPlaying ? "inside" : "bar"} />
              )}
              {hasFooter && <SharingLine />}
              {nowPlaying && !isWelcome && state && (
                <NowPlayingBar
                  news={line}
                  state={state}
                  connected={connected}
                  run={run}
                  onOpen={shell.openPlayer}
                />
              )}
              {showsPlace && state && (
                <PlaceBar state={state} connected={connected} run={run} />
              )}
              <SectionTabs className="touch:flex tv:hidden hidden" />
            </div>
          )}
          {!hasFooter && <NoticeAlone line={line} at="top" />}
        </div>
      </main>
    </div>
  );
}

function AppPage({ children }: PropsWithChildren) {
  const { nativeHost, tvPresentation } = useSessionGate();
  const className = "app-page flex min-w-0 flex-1 flex-col";
  const found = { "data-scroll-restoration-id": "app-page" };
  return nativeHost && !tvPresentation && !/Mac/.test(navigator.platform) ? (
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
