import { livePlayback, playbackControls } from "@/session/playback-controls";
import { useRadioClock } from "@/radio-clock";
import { restoredByUndo } from "@/session/undo";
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
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ErrorInfo,
  type PropsWithChildren,
  type ReactNode,
  type RefObject,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { BookmarkIcon, HouseIcon, SettingsIcon, TvIcon, type LucideIcon } from "lucide-react";
import { providerShape, type ProviderItem } from "../../../shared/providers";
import { freshRadioProgramme, type RadioStation } from "../../../shared/radio";
import type { HistoryPlayback } from "@/sections/home/HomePage";
import type { HistorySelection } from "../../../shared/viewing";
import { DigitalClock } from "@/components/DigitalClock";
import { CouchMark } from "@/components/CouchMark";
import { playOnQuery } from "@/components/PlayOn";
import {
  LocalSharingPrompt,
  useLocalSetupPending,
  usePlaybackDevice,
  useRememberCouchName,
  useShellReady,
} from "@/sections/shell/PlaybackDevice";
import { CouchSwitch } from "@/sections/shell/CouchSwitch";
import { errorText, useSessionGate } from "@/session/session-context";
import { NowPlaying, type PlayerSize } from "./NowPlaying";
import { useBottomBar } from "./bottom-bar";
import { usePlayerSide } from "./player-side";
import { CouchPlayer } from "@/components/CouchPlayer";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { HeaderSearch } from "./HeaderSearch";
import { TvAppearancePreview } from "./TvAppearancePreview";
import { readSearchState, searchLocation, type SearchRouteState } from "@/search";
import type { SearchScope } from "@/search-palette";
import { createId } from "@/session/session";
import { knownConnections } from "@/session/connection";
import { browsePaths, pathForSection, sectionForPath } from "../../../shared/page-paths";
import {
  settingsPageForPath,
  settingsPagePath,
  settingsPages,
  type SettingsPage,
} from "../../../shared/settings-pages";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TryAgain } from "@/components/TryAgain";
import { PageProblem } from "@/components/PageProblem";
import { apiSend } from "@/api/client";
import { useIdleCursor } from "@/useIdleCursor";
import { TvRest, useTvName } from "./TvRest";
import { useNavigation } from "@/navigation";
import {
  collectionLocation,
  DetailFocusRestoration,
  useDetailNavigation,
} from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { Toaster } from "@/components/ui/sonner";
import { failed } from "@/toasts";
import { deviceName, offline, TRY_AGAIN } from "@/copy";
import { PlayerTone, ShellContext, SidePlayerShown } from "./shell-context";
import { useShellLight } from "@/components/AmbientLight";
import { useStationShow } from "@/sections/home/on-air";
import { readRadioRecents, writeRadioRecents } from "./radio-recents";
import { PairForm } from "./PairForm";
import { TvPairing } from "./TvPairing";
import { Onboarding } from "./Onboarding";
import { StatusLine } from "./StatusLine";
import { UpdateCue, useUpdatesReady } from "@/sections/updates/UpdateCue";
import { ShareControl } from "@/sections/share/ShareControl";
import { SharePlayer } from "@/sections/share/SharePlayer";
import { ChooseLayer } from "@/components/ChooseWherePlays";
import { showShare, useShareView } from "@/sections/share/share-view";
import { AddToHomePanel } from "@/sections/home/AddToHome";
import { useNativeWindowTitle } from "@/native-window-title";
import { useTrayStatus } from "./tray-status";
import { useMediaSession } from "@/session/media-session";
import { reloadAppShell } from "@/register-sw";
import { showsPicture } from "@/session/device-id";

// The sections in tab order, with their icons in the phone tab bar. Search is the header's field, not a tab.
const sections: [string, LucideIcon][] = [
  ["Home", HouseIcon],
  ["Saved", BookmarkIcon],
  ["Remote", TvIcon],
  ["Settings", SettingsIcon],
];

export type ShellValue = ReturnType<typeof useShellValue>;
export { useShell } from "./shell-context";
import { useShell } from "./shell-context";
import type { PlayOn } from "../../../shared/protocol";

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
    setError,
    videoQualityPreference,
    playerTarget,
    localLiveSourceId,
  } = useSessionGate();
  const router = useRouter();
  const detailNavigation = useDetailNavigation();
  const location = useLocation();
  const section = sectionForPath(location.pathname, location.searchStr) ?? "Home";
  const settingsSection = settingsPageForPath(location.pathname);
  const rememberedSearch = useRef<SearchRouteState>({ query: "", source: "All" });
  if (location.pathname === "/search")
    rememberedSearch.current = readSearchState(location.searchStr);
  const lastBrowsePath = useRef("/");
  if (section !== "Now") lastBrowsePath.current = location.pathname + location.searchStr;
  useEffect(() => {
    if (
      section === "Now" &&
      !playerTarget &&
      state &&
      !state.currentEntryId &&
      location.search.queue !== true
    )
      router.history.replace(lastBrowsePath.current);
  }, [
    section,
    playerTarget?.id,
    state?.currentEntryId,
    state?.queue.length,
    !!state,
    location.search.queue,
    router,
  ]);
  const installationId = credentials?.installationId ?? details?.installationId;
  const [recentRadio, setRecentRadio] = useState<{
    installationId: string | null;
    stations: RadioStation[];
  }>({ installationId: null, stations: [] });
  useEffect(() => {
    setRecentRadio({
      installationId: installationId ?? null,
      stations: installationId ? readRadioRecents(installationId) : [],
    });
  }, [installationId]);

  // The app window titles itself with what's playing (useNativeWindowTitle).
  useEffect(() => {
    if (nativeHost) return;
    document.title = settingsSection
      ? `${settingsPages[settingsSection].label} · Settings · Couch`
      : section === "Now" || section === "Home"
        ? "Couch"
        : `${section} · Couch`;
  }, [nativeHost, section, settingsSection]);

  const at = location.pathname + location.searchStr;
  const changePage = (name: string) => {
    // Big-picture behavior: while playing, any navigation opens the browsing
    // layer over the player instead of floating the controls above the page.
    const to = name === "Search" ? searchLocation(rememberedSearch.current) : pathForSection(name);
    if (to !== at) {
      if (name === "Now") {
        if (section === "Now")
          void router.navigate({ href: to, replace: true, state: (previous) => previous });
        else detailNavigation.open(to);
      } else router.history.push(to);
    }
  };
  const changeSection = changePage;
  const openPlayer = (panel?: "queue" | "info", targetDeviceId = playerTarget?.id) => {
    const href = `/now${defaultStringifySearch({ queue: panel === "queue" || undefined, targetDeviceId })}`;
    if (playerTarget && targetDeviceId === playerTarget.id)
      void router.navigate({ href, replace: true, state: location.state });
    else if (targetDeviceId)
      detailNavigation.open(
        href,
        section === "Remote" && panel === "queue"
          ? '[data-remote-page] button[aria-label="Up next"]'
          : undefined,
      );
    else if (section === "Now")
      void router.navigate({ href, replace: true, state: (previous) => previous });
    else
      detailNavigation.open(href, undefined, panel === "info" ? { playerInfo: true } : undefined);
  };
  // An explicit Play opens its picture once. Initial sync, Next and transport reloads keep the page.
  const picture = showsPicture(state) ? state?.playback : null;
  const pickedPicture = useRef<string | null>(null);
  const selectPlayback = async (id: string) => {
    const picked = state?.playbacks?.find((playback) => playback.id === id);
    // Choosing a Playback shows it in the player, in place of this device's share.
    if (!picked?.liveSourceId || picked.liveSourceId !== localLiveSourceId) showShare(false);
    // Picking a film already showing here keeps the page we picked it from.
    pickedPicture.current = id !== state?.playback && showsPicture(picked) ? id : null;
    if (!(await run({ type: "selectPlayback", playbackId: id }))) {
      if (pickedPicture.current === id) pickedPicture.current = null;
      return;
    }
    if (playerTarget) changePage("Now");
  };
  const pictured =
    !!picture && !state?.playbacks?.find((playback) => playback.id === state.playback)?.audioOnly;
  const presentation = state?.presentationId;
  const shownPicture = useRef<{
    picture?: string | null;
    presentation?: string | null;
    settled: boolean;
  } | null>(null);
  useEffect(() => {
    if (!state) {
      shownPicture.current = null;
      return;
    }
    const before = shownPicture.current;
    if (!before) {
      shownPicture.current = { picture, presentation, settled: true };
      return;
    }
    if (before.presentation !== presentation)
      shownPicture.current = { picture: before.picture, presentation, settled: !presentation };
    const current = shownPicture.current!;
    const newlySelected = picture && picture !== current.picture;
    const picked = picture && picture === pickedPicture.current;
    if (picked) pickedPicture.current = null;
    const explicitlyStarted = !!state.playedBy && !current.settled;
    // Consume audio-only starts too: a retry can temporarily clear their media flags.
    if (explicitlyStarted) current.settled = true;
    if (
      pictured &&
      !picked &&
      current.settled &&
      (newlySelected || explicitlyStarted) &&
      section !== "Now" &&
      !restoredByUndo()
    )
      openPlayer();
    current.picture = picture;
  }, [picture, presentation, pictured, !!state?.playedBy, !!state]);
  // The header's field, which the player hides: from there, its page comes back first.
  const focusSearch = () => {
    const focus = () => {
      const field = document.getElementById("media-search") as HTMLInputElement | null;
      field?.focus();
      field?.select();
    };
    if (section === "Now") void router.navigate({ href: lastBrowsePath.current }).then(focus);
    else focus();
  };
  // A source without a home scopes the header's field to itself (a kind, to its sources), so there is one search field.
  const [searchScope, setSearchScope] = useState<SearchScope | null>(null);
  const scopeSearch = (scope: string | SearchScope) => {
    setSearchScope(typeof scope === "string" ? { source: scope } : scope);
    focusSearch();
  };
  const leavePlayer = () => {
    detailNavigation.back(playerTarget ? "/remote" : lastBrowsePath.current);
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
    // A detail page, and Home's own pages (every station, every channel), go back to what opened them.
    if (["/collection", "/item", ...browsePaths].includes(location.pathname)) {
      detailNavigation.back(pathForSection(section));
      return;
    }
    if (section === "Now") leavePlayer();
    else if (section !== "Home") changeSection("Home");
  });

  const enqueueProvider = (
    item: ProviderItem,
    playNow: boolean,
    on?: PlayOn,
    quality = videoQualityPreference.quality,
  ) =>
    run({
      type: "enqueueProvider",
      provider: item.provider,
      url: item.url,
      shape: providerShape(item),
      title: item.title,
      thumbnail: item.thumbnail,
      ...(item.collection ? { collection: item.collection } : {}),
      ...(["bandcamp", "soundcloud"].includes(item.provider) ? {} : { quality }),
      playNow,
      ...on,
    });
  const enqueueRadio = (station: RadioStation, playNow: boolean, on?: PlayOn) => {
    const owner = installationId;
    const result = run(
      station.sourceId
        ? { type: "enqueueRadio", stationId: station.id, entryId: createId(), playNow, ...on }
        : {
            type: "enqueue",
            entry: { id: createId(), title: station.name, source: station.url, kind: "radio" },
            playNow,
            ...on,
          },
    );
    // Recents record what actually played, not what was queued or attempted.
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
    [detailNavigation],
  );

  const { mutateAsync: playProgress } = useMutation({
    mutationFn: ({
      mediaId,
      on,
      ...body
    }: {
      mediaId: string;
      on?: PlayOn;
      fromStart: boolean;
      profileId: string;
      selection?: HistorySelection;
    }) =>
      apiSend(
        credentials!,
        `/api/progress/${encodeURIComponent(mediaId)}/play${playOnQuery(on)}`,
        body,
        "POST",
        35_000,
      ),
  });
  const profileId = state?.activeProfile.id;
  const playHistory = useCallback<HistoryPlayback>(
    async (item, options) => {
      if (item.playable && credentials && profileId !== undefined) {
        setError(null);
        try {
          await playProgress({
            mediaId: item.mediaId,
            on: options.on,
            fromStart: options.fromStart === true,
            profileId,
            ...(options.selection ? { selection: options.selection } : {}),
          });
          return true;
        } catch (reason) {
          setError(errorText(reason));
          return false;
        }
      }
      // Only REST history plays carry Play on, so items that are only in the queue offer plain Play.
      if (item.queueEntryId)
        return run({ type: "play", entryId: item.queueEntryId, fromStart: options.fromStart });
      setError("Couldn't play. It's no longer available.");
      return Promise.resolve(false);
    },
    [credentials, profileId, playProgress, run, setError],
  );

  const player = state?.player;
  const metadataNow = useRadioClock([], state?.radioProgramme);
  const programme =
    connected && freshRadioProgramme(state?.radioProgramme, metadataNow)
      ? state?.radioProgramme
      : null;
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  const available = connected && !!player && player.status !== "unavailable";
  const active = !!player?.playbackId && ["loading", "playing", "paused"].includes(player.status);
  // Terse, stable labels for the header's screen-reader status and the Couch switch.
  const statusLabel = booting
    ? "Starting"
    : {
        connecting: "Connecting",
        syncing: "Syncing",
        connected: player?.status === "unavailable" ? "Player unavailable" : "Connected",
        reconnecting: "Reconnecting",
        "server-unavailable": "Server unavailable",
        "pairing-required": credentials ? "Pairing required" : "Not paired",
        "connection-rejected": "Access refused",
        "build-mismatch": "Couch updated",
      }[status];

  return {
    // The shell only renders routes inside the paired branch; pages can rely
    // on credentials being set.
    credentials: credentials!,
    section,
    settingsSection,
    statusLabel,
    available,
    active,
    programme,
    current,
    playerBackLabel:
      sectionForPath(...(lastBrowsePath.current.split("?") as [string, string?])) ?? "Home",
    recentRadio: recentRadio.installationId === installationId ? recentRadio.stations : [],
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
    sectionUrl: (name: string) =>
      name === "Search" ? searchLocation(rememberedSearch.current) : pathForSection(name),
  };
}

class ShellErrorBoundary extends Component<PropsWithChildren, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <PageProblem>
        <TryAgain onClick={() => this.setState({ error: null })} />
      </PageProblem>
    );
  }
}

export function AppShell() {
  const { state, run } = useSessionGate();
  const shell = useShellValue();
  // Mount Sonner's listener before the bridge replays a pending audio-unlock notice.
  return (
    <ShellErrorBoundary>
      <DetailFocusRestoration />
      <ShellContext.Provider value={shell}>
        <CouchPlayer state={shell.section === "Remote" ? null : state} run={run}>
          <ShellChrome>
            <Outlet />
          </ShellChrome>
        </CouchPlayer>
      </ShellContext.Provider>
      <MediaSessionBridge />
    </ShellErrorBoundary>
  );
}

function MediaSessionBridge() {
  useMediaSession();
  return null;
}

const isOffline = (status: string) => status === "server-unavailable" || status === "reconnecting";

// The whole app's problems (Couch out of reach, refusing this address, updated, its player unavailable) as one quiet
// line in one fixed place: the header's status row, or the pairing page when there is no header. The app pointed at
// another Couch offers to try again or use this computer.
function ConnectionStatus() {
  const { nativeHost, localHost, state, status, details, credentials, connected, reconnect } =
    useSessionGate();
  const device = usePlaybackDevice();
  const remoteApp = nativeHost && !localHost;
  const name = deviceName(
    state?.installationName ??
      details?.name ??
      (remoteApp && device?.address ? device.address.replace(/^https?:\/\//i, "") : undefined),
  );
  if (status === "connection-rejected")
    return (
      <StatusLine>{name} refused this address. Open Couch at the address it shows.</StatusLine>
    );
  if (status === "build-mismatch")
    return (
      <StatusLine
        actions={
          <Button variant="secondary" size="sm" onClick={() => void reloadAppShell()}>
            Reload
          </Button>
        }
      >
        {name} was updated.
      </StatusLine>
    );
  if (isOffline(status))
    return (
      <StatusLine
        busy
        actions={
          remoteApp && (
            <>
              <TryAgain onClick={reconnect} />
              <Button variant="ghost" size="sm" onClick={() => void device?.choose("local")}>
                Use this computer
              </Button>
            </>
          )
        }
      >
        {offline(name)}
      </StatusLine>
    );
  if (!credentials || status === "pairing-required") return null;
  if (!connected) return null;
  if (state?.player.status === "unavailable" && state.player.error)
    return <StatusLine>{state.player.error}</StatusLine>;
  return null;
}

// Unpaired, the page stands alone: no header, its own mark and title the only brand, and the window drags by it. The
// header's Couch switch becomes one line under the description, where there is somewhere else to go: the app (this
// computer or another), or a browser that knew a Couch before. The TV picks its Couch in Settings, as when paired.
function PairingPage({ status }: { status: ReactNode }) {
  const {
    nativeHost,
    localHost,
    tvPresentation,
    credentials,
    details,
    booting,
    retryHost,
    connected,
  } = useSessionGate();
  const { statusLabel } = useShell();
  const [typing, setTyping] = useState(false);
  const device = usePlaybackDevice();
  const origin = credentials?.origin ?? device?.address ?? location.origin;
  const switchable =
    !tvPresentation &&
    (nativeHost || !!credentials || knownConnections().some((item) => item.origin !== origin));
  const couch = switchable && (
    <span className="mt-1 flex flex-wrap items-baseline gap-x-3">
      <span className="min-w-0 whitespace-nowrap">
        {localHost ? "This computer" : new URL(origin).host}
      </span>
      <CouchSwitch
        inline
        credentials={credentials}
        connected={connected}
        status={statusLabel}
        installationName={details?.name}
      />
    </span>
  );
  if (localHost)
    return (
      <Onboarding title="Starting Couch" description={couch || undefined}>
        {status}
        {booting ? (
          <StatusLine busy dismissible={false}>
            Starting…
          </StatusLine>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Couldn't start Couch on this computer. If it keeps failing, restart this computer.
            </p>
            <Button className="justify-self-start" onClick={retryHost}>
              {TRY_AGAIN}
            </Button>
          </>
        )}
      </Onboarding>
    );
  const replaced =
    !!credentials?.installationId &&
    !!details?.installationId &&
    credentials.installationId !== details.installationId;
  const name = deviceName(details?.name);
  const lost = credentials && (
    <Alert variant="destructive">
      <AlertDescription>
        {replaced
          ? "A different Couch is at this address. Pair again."
          : "This device was removed. Pair again."}
      </AlertDescription>
    </Alert>
  );
  // A TV shows a code a phone approves; typing the host's code with a remote stays one press away.
  if (tvPresentation && !typing)
    return (
      <TvPairing
        status={
          <>
            {status}
            {lost}
          </>
        }
        onEnterCode={() => setTyping(true)}
      />
    );
  return (
    <Onboarding
      title={`Pair with ${details?.name ?? new URL(origin).host}`}
      description={
        <>
          On {name}, choose Pair a device, then enter the code it shows.{couch}
        </>
      }
    >
      {status}
      {lost}
      <PairForm />
      {tvPresentation && (
        <Button
          variant="ghost"
          data-back
          className="-ml-3 justify-self-start"
          onClick={() => setTyping(false)}
        >
          Scan with a phone instead
        </Button>
      )}
    </Onboarding>
  );
}

function ShellChrome({ children }: PropsWithChildren) {
  const shell = useShell();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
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
    error,
    setError,
    localLiveSourceId,
  } = useSessionGate();
  useNativeWindowTitle(nativeHost, state, connected, details?.name);
  const { section, statusLabel, active, current } = shell;
  useTrayStatus(statusLabel);
  const setupPending = useLocalSetupPending(credentials);
  useEffect(() => {
    if (!tvPresentation) return;
    const onHome = () => shell.changeSection("Home");
    // On the player a remote's Info shows or hides Info there (PlayerPage); elsewhere it opens the player with Info shown.
    const onInfo = () => {
      if (section !== "Now") shell.openPlayer("info");
    };
    window.addEventListener("couch-home", onHome);
    window.addEventListener("couch-info", onInfo);
    return () => {
      window.removeEventListener("couch-home", onHome);
      window.removeEventListener("couch-info", onInfo);
    };
  }, [tvPresentation, section]);
  const player = state?.player;
  const paired = !!credentials && !pairingRequired;
  // This computer's Couch has started once its Core answered with a connection; until
  // then the shell shows Starting… or Couldn't start Couch (PairingPage).
  useShellReady(!localHost || paired);
  // The URL can move before the presented route. Keep the shell's bar in step with the page.
  const playerVisible = useMatches({
    select: (matches) => matches.some((match) => match.routeId === "/now"),
  });
  const remoteVisible = useMatches({
    select: (matches) => matches.some((match) => match.routeId === "/remote"),
  });
  const onPlayer = paired && playerVisible;
  useIdleCursor(tvPresentation && !onPlayer);
  const installationName = state?.installationName ?? details?.name;
  const tvName = useTvName();
  useRememberCouchName(installationName);
  // The player follows this device's share as it starts, even while nobody receives it; choosing or starting another
  // Playback shows that one instead, and the header's pill shows the share again (share-view.ts).
  const shareView = useShareView();
  useEffect(() => showShare(!!localLiveSourceId), [localLiveSourceId]);
  // The share's own Playback ending leaves the share in the player, with nobody receiving it: the selection Core moves
  // on to afterwards doesn't take its place.
  const sharePlayback = useRef<string | null>(null);
  useEffect(() => {
    const playback = state?.playbacks?.find((item) => item.id === state.playback);
    if (!playback || playback.liveSourceId === localLiveSourceId) return;
    const previous = sharePlayback.current;
    sharePlayback.current = null;
    if (!previous || state?.playbacks?.some((item) => item.id === previous && item.running))
      showShare(false);
  }, [state?.playback, state?.currentEntryId]);
  useEffect(() => {
    const running = state?.playbacks?.find(
      (item) =>
        item.running &&
        !item.private &&
        !!item.liveSourceId &&
        item.liveSourceId === localLiveSourceId,
    );
    if (running) sharePlayback.current = running.id;
    else if (!localLiveSourceId) sharePlayback.current = null;
  }, [state?.playbacks, localLiveSourceId]);
  const sharing = paired && !!localLiveSourceId && shareView.shown && !remoteVisible;
  // The full share is modal: what it covers is out of reach of focus and screen readers; messages stay reachable.
  const shareFull = !!state && sharing && shareView.full;
  const phone =
    useSyncExternalStore(subscribePhoneLayout, isPhoneLayout, () => false) && !tvPresentation;
  // Live audio shows in the player while this device listens: leaving closes it, and its message and Home offer Join.
  const outside = livePlayback(state) && !playbackControls(state).leave;
  const nowPlaying =
    (sharing ||
      (!!current &&
        !outside &&
        (active || player?.status === "error" || player?.status === "ended"))) &&
    !playerVisible &&
    !remoteVisible;
  // Now playing stands at the side on desktops and the TV, folds to a capsule there when this window minimises it, and
  // is the dock above a phone's tabs.
  const [minimised, setMinimised] = useState(false);
  // The sharing pill raises a minimised player on the share.
  useEffect(() => {
    if (shareView.raised) setMinimised(false);
  }, [shareView.raised]);
  const { side: playerSide } = usePlayerSide();
  const playerSize: PlayerSize = phone ? "dock" : minimised ? "mini" : "side";
  const sidePlayer = paired && nowPlaying && !!state && playerSize === "side";
  // The footer holds the capsule or the dock and the phone tab bar; its height is --bottom-bar.
  const footer = useRef<HTMLDivElement>(null);
  useBottomBar(footer, paired && !setupPending && !onPlayer, nowPlaying && !sidePlayer);
  const nowPlayingView =
    state && sharing ? (
      <SharePlayer
        state={state}
        size={playerSize}
        side={playerSide}
        onSize={(size) => setMinimised(size === "mini")}
      />
    ) : (
      state && (
        <NowPlaying
          state={state}
          connected={connected}
          run={run}
          size={playerSize}
          side={playerSide}
          onOpen={() => shell.openPlayer()}
          onSize={(size) => setMinimised(size === "mini")}
        />
      )
    );
  const header = useRef<HTMLElement>(null);
  useTopBar(header, paired && !setupPending);
  const tone = useShellTone();

  // A failed action is a message beside nothing else (docs/design.md "Problems").
  useEffect(() => {
    if (!error) return;
    failed(error);
    setError(null);
  }, [error]);
  // Core couldn't save progress or Up next: said once each time it starts failing.
  const progressError = state?.progressError;
  useEffect(() => {
    if (progressError) failed(progressError);
  }, [progressError]);

  if (setupPending)
    return (
      <div className="app-shell drag-region flex flex-col bg-background">
        <LocalSharingPrompt credentials={credentials} />
      </div>
    );

  return (
    <div
      className={cn(
        "app-shell flex flex-col",
        tvPresentation && "tv-shell",
        !paired && "drag-region",
      )}
      data-side-player={sidePlayer || undefined}
      data-player-side={playerSide}
      data-wash={paired ? tone.wash : undefined}
      style={tone.style}
    >
      <PlayerTone value={tone.style}>
        {paired && <div aria-hidden="true" className="wash" />}
        <main id="main" className="flex flex-1 flex-col">
          {tvPresentation && paired && (
            <TvRest playing={player?.status === "playing" || player?.status === "loading"} />
          )}
          {tvPresentation && state?.appearance && (
            <TvAppearancePreview
              appearance={state.appearance}
              credentials={credentials}
              connected={connected}
            />
          )}
          <div
            className="tv-browser flex flex-1 flex-col"
            data-tv-navigation-scope={tvPresentation ? "" : undefined}
          >
            <span role="status" className="sr-only">
              {statusLabel}
            </span>
            {/* One header on every screen, the TV's: the Couch switch at the left (the TV names itself there),
              the tabs centred, then search and the clock at the right. It stays at the top on a solid ground while the page
              scrolls under it; Up from a page's first row reaches it on the TV. Phones keep the switch and search,
              with their tabs in the bottom bar and Settings last. Unpaired there is none: the pairing page stands alone. */}
            {paired && (
              <header
                ref={header}
                hidden={onPlayer}
                inert={shareFull}
                className="app-header drag-region @container/header sticky top-0 z-30 shrink-0"
              >
                <div className="app-header-controls drag-region window-controls-inset grid min-h-18 items-center gap-x-3 gap-y-2 px-(--gutter) py-3">
                  {/* On a phone the open search takes the whole row. */}
                  <div className="app-header-couch flex min-w-0 items-center">
                    {/* The TV has no Couch switch: its Couch choice lives in Settings → This device. */}
                    {tvPresentation ? (
                      <span className="flex min-w-0 items-center gap-2 text-body font-medium">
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
                  {/* Phones keep the sections in the bottom tab bar, for thumb reach; a narrow TV has no touch, so it keeps them here. */}
                  <SectionTabs className="app-header-nav flex items-center gap-1 touch:hidden tv:flex" />
                  {/* Share stands after the search, and becomes the share's pill while this device shares. */}
                  <HeaderSearch className="app-header-search w-full" />
                  <ShareControl />
                  {tvPresentation && (
                    <DigitalClock className="app-header-tools text-muted-foreground" />
                  )}
                </div>
                {/* The whole app's one status place, inside the measured header: nothing over the page's content.
                  It takes no room while it holds only a dismissed line or the update cue's announcement. */}
                <div
                  data-app-status
                  className="flex flex-wrap items-center gap-2 px-(--gutter) pb-3 not-has-[>:not([hidden],.sr-only)]:pb-0"
                >
                  <ConnectionStatus />
                  {!["updates", "device-updates"].includes(settingsPageForPath(pathname) ?? "") && (
                    <UpdateCue />
                  )}
                </div>
              </header>
            )}
            {sidePlayer && (
              <div inert={shareFull} className="contents">
                {nowPlayingView}
              </div>
            )}
            <AppPage inert={shareFull} sidePlayer={sidePlayer}>
              {!paired ? (
                <PairingPage status={<ConnectionStatus />} />
              ) : (
                <>
                  {!tvPresentation && section !== "Remote" && (
                    <KeyboardShortcuts
                      open={shortcutsOpen}
                      onOpenChange={setShortcutsOpen}
                      openerRef={shortcutsOpener}
                    />
                  )}
                  {/* Cached routes appear immediately; the player fades in without freezing the page for snapshots. */}
                  <div
                    className={cn(
                      "isolate min-w-0 flex-1",
                      !onPlayer && "px-(--gutter) pt-8 pb-12",
                    )}
                  >
                    {children}
                  </div>
                </>
              )}
            </AppPage>
            {/* Fixed, not sticky: Chromium centres a focused control that sits inside the page's scroll padding, which
              the footer itself fills, so focus in a sticky footer scrolled the page beneath it by hundreds of pixels. */}
            {paired && (
              <div
                ref={footer}
                inert={shareFull}
                // A phone's dock stands on the tabs' ground, so no line of the page shows between them.
                className={cn(
                  "app-footer fixed inset-x-0 bottom-0 z-20",
                  playerSize === "dock" && nowPlaying && "bg-background",
                  onPlayer && "hidden",
                )}
              >
                {nowPlaying && !sidePlayer && nowPlayingView}
                <SectionTabs bar className="hidden border-t bg-background touch:flex tv:hidden" />
              </div>
            )}
            {state && shareFull && (
              <SharePlayer
                state={state}
                size="full"
                side={playerSide}
                onSize={(size) => setMinimised(size === "mini")}
              />
            )}
            {paired && <ChooseLayer side={playerSide} phone={phone} />}
            {/* Inside the TV's navigation scope, so a remote reaches a toast's action (navigation.ts). */}
            <Toaster tvPresentation={tvPresentation} />
            {paired && <AddToHomePanel />}
          </div>
        </main>
      </PlayerTone>
    </div>
  );
}

/**
 * The player's tone (docs/design.md, Colour), from what plays' picture; paused keeps it, and nothing playing has none to
 * show. With it how lit the page's wash is: playing or loading, paused, or after it the last tone.
 */
function useShellTone() {
  const { active, current } = useShell();
  const status = useSessionGate().state?.player?.status;
  const programme = useStationShow();
  return useShellLight(
    active ? programme?.artworkUrl || current?.thumbnail : undefined,
    active ? (status === "paused" ? "paused" : "playing") : undefined,
  );
}

// Where the phone's layout starts (the touch variant, index.css): bottom tabs, and Now playing as their dock.
const phoneLayout = "(max-width: 959px), (pointer: coarse)";
const subscribePhoneLayout = (onChange: () => void) => {
  const media = window.matchMedia(phoneLayout);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
const isPhoneLayout = () => window.matchMedia(phoneLayout).matches;

function AppPage({
  children: page,
  inert,
  sidePlayer,
}: PropsWithChildren<{ inert: boolean; sidePlayer: boolean }>) {
  const { nativeHost, tvPresentation } = useSessionGate();
  const children = <SidePlayerShown value={sidePlayer}>{page}</SidePlayerShown>;
  const props = {
    className: "app-page flex min-w-0 flex-1 flex-col",
    "data-scroll-restoration-id": "app-page",
    inert,
  };
  return nativeHost && !tvPresentation && !/Mac/.test(navigator.platform) ? (
    <ScrollArea
      type="auto"
      className="app-page-scroll flex min-h-0 min-w-0 flex-1 flex-col"
      viewportProps={props}
    >
      {children}
    </ScrollArea>
  ) : (
    <div {...props}>{children}</div>
  );
}

/** Publishes the sticky header's height as --top-bar, which the page's scroll padding clears (index.css), as --bottom-bar does below. */
function useTopBar(ref: RefObject<HTMLElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !shown) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(([entry]) => {
      root.setProperty("--top-bar", `${Math.round(entry!.borderBoxSize[0]!.blockSize)}px`);
    });
    observer.observe(element, { box: "border-box" });
    return () => {
      observer.disconnect();
      root.removeProperty("--top-bar");
    };
  }, [ref, shown]);
}

// The sections as tabs: text in the header on the TV and wide screens, icons over labels in the phone tab bar (`bar`),
// with Settings last. Remote shows on a device that can drive a TV while the Couch has one.
function SectionTabs({ bar = false, className }: { bar?: boolean; className?: string }) {
  const { section, sectionUrl } = useShell();
  const { tvPresentation, state } = useSessionGate();
  // A TV that's off still has its Remote.
  const remote = !tvPresentation && !!state?.devices?.some((device) => device.tv);
  // A ready update is a dot on Settings, where its Updates says "Update ready".
  const updateReady = useUpdatesReady() > 0;
  return (
    <nav data-app-nav aria-label="Main navigation" className={className}>
      {sections
        .filter(([name]) => name !== "Remote" || remote)
        .map(([name, Icon]) => {
          const dot = name === "Settings" && updateReady;
          return (
            <Button
              key={name}
              asChild
              variant="ghost"
              className={cn(
                // Words: the chosen one ink, the rest quiet (faint in the phone's tabs), no mark under it.
                "relative border-0 font-medium hover:bg-transparent hover:text-foreground aria-[current=page]:text-foreground",
                bar
                  ? "h-auto min-h-16 min-w-0 flex-1 flex-col gap-1 px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] rounded-none text-[0.6875rem] leading-none text-subtle-foreground"
                  : "min-h-11 min-w-11 px-3 text-body text-muted-foreground",
              )}
            >
              <Link
                to={sectionUrl(name)}
                aria-current={section === name ? "page" : undefined}
                aria-label={dot ? `${name}, update ready` : name}
                title={dot ? `${name}: update ready` : name}
              >
                <Icon
                  aria-hidden="true"
                  className={cn("size-5", !bar && "@min-[52rem]/header:hidden tv:hidden")}
                />
                <span
                  className={cn(!bar && "sr-only @min-[52rem]/header:not-sr-only tv:not-sr-only")}
                >
                  {name}
                </span>
                {dot && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full bg-foreground",
                      bar
                        ? "absolute top-2.5 left-[calc(50%+0.625rem)]"
                        : "absolute top-2 right-2 @min-[52rem]/header:static tv:static",
                    )}
                  />
                )}
              </Link>
            </Button>
          );
        })}
    </nav>
  );
}
