import { useMutation } from "@tanstack/react-query";
import {
  defaultStringifySearch,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { apiSend, unpaired } from "@/api/client";
import { collectionLocation, useDetailNavigation } from "@/detail-navigation";
import { useNavigation } from "@/navigation";
import { useRadioClock } from "@/radio-clock";
import {
  readSearchState,
  searchLocation,
  type SearchRouteState,
} from "@/search-route";
import type { SearchScope } from "@/search-scope";
import type { HistoryPlayback, PlayHow } from "@/sections/home/HomePage";
import { pageLabel } from "@/sections/settings/settings-scope";
import { showsPicture } from "@/session/device-id";
import { providerAction, radioAction } from "@/session/enqueue";
import { whenIdle } from "@/session/parts";
import { useSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { failed } from "@/toasts";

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
import { heardOrSeen, pictureFollows } from "./picture-follows";
import { readRadioRecents, writeRadioRecents } from "./radio-recents";

type Gate = ReturnType<typeof useSessionGate>;

const focusField = () => {
  const field = document.getElementById("media-search");
  field?.focus();
  if (field instanceof HTMLInputElement) field.select();
};

function titleOf(section: string, settings: SettingsPage | null | undefined) {
  if (settings) return `${pageLabel(settings)} · Settings · Couch`;
  return section === "Now" || section === "Home"
    ? "Couch"
    : `${section} · Couch`;
}

function usePlaces({ state, playerTarget, nativeHost }: Gate) {
  const router = useRouter();
  const details = useDetailNavigation();
  const location = useLocation();
  const { pathname, searchStr } = location;
  const section = sectionForPath(pathname, searchStr) ?? "Home";
  const settingsSection = settingsPageForPath(pathname);
  const at = pathname + searchStr;
  const [lastSearch, setLastSearch] = useState("");
  if (pathname === "/search" && lastSearch !== searchStr)
    setLastSearch(searchStr);
  const [lastBrowsePath, setLastBrowsePath] = useState("/");
  if (section !== "Now" && lastBrowsePath !== at) setLastBrowsePath(at);
  const [searchScope, setSearchScope] = useState<SearchScope | null>(null);
  if (pathname === "/search" && searchScope) setSearchScope(null);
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
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser's tab shows the page's name.
  useEffect(() => {
    if (!nativeHost) document.title = titleOf(section, settingsSection);
  }, [nativeHost, section, settingsSection]);

  const sectionUrl = (name: string) =>
    name === "Search"
      ? searchLocation(readSearchState(lastSearch))
      : pathForSection(name);
  const stayInPlayer = (href: string) =>
    void router.navigate({
      href,
      replace: true,
      state: (previous) => previous,
    });
  const changeSection = (name: string) => {
    const to = sectionUrl(name);
    if (to === at) return;
    if (name !== "Now") router.history.push(to);
    else if (section === "Now") stayInPlayer(to);
    else details.open(to);
  };
  const openPlayer = (panel?: "queue" | "info", onDevice?: string) => {
    const targetDeviceId = onDevice ?? playerTarget?.id;
    const queue = panel === "queue" || undefined;
    const href = `/now${defaultStringifySearch({ queue, targetDeviceId })}`;
    if (playerTarget && targetDeviceId === playerTarget.id)
      void router.navigate({ href, replace: true, state: location.state });
    else if (targetDeviceId)
      details.open(
        href,
        section === "Remote" && queue
          ? '[data-remote-page] button[aria-label="Up next"]'
          : undefined
      );
    else if (section === "Now") stayInPlayer(href);
    else
      details.open(
        href,
        undefined,
        panel === "info" ? { playerInfo: true } : undefined
      );
  };
  const leavePlayer = () =>
    details.back(playerTarget ? "/remote" : lastBrowsePath);
  useNavigation(() => {
    if (["/collection", "/item", ...browsePaths].includes(pathname))
      details.back(pathForSection(section));
    else if (section === "Now") leavePlayer();
    else if (section !== "Home" || location.search.edit) changeSection("Home");
  });
  const focusSearch = () => {
    if (section === "Now")
      void router.navigate({ href: lastBrowsePath }).then(focusField);
    else focusField();
  };
  const [browsePath = "/", browseSearch] = lastBrowsePath.split("?");
  return {
    section,
    settingsSection,
    playerBackLabel: sectionForPath(browsePath, browseSearch) ?? "Home",
    sectionUrl,
    changeSection,
    openPlayer,
    leavePlayer,
    changeSettingsSection: (page: SettingsPage | null) => {
      const to = settingsPagePath(page);
      if (to !== pathname) router.history.push(to);
    },
    changeSearch: (next: SearchRouteState) => {
      const to = searchLocation(next);
      if (to !== at) router.history.replace(to);
    },
    searchScope,
    setSearchScope,
    focusSearch,
    scopeSearch: (source: string) => {
      setSearchScope({ source });
      focusSearch();
    },
    openProvider: useCallback(
      (item: ProviderItem, focusSelector?: string) =>
        details.open(collectionLocation(item), focusSelector),
      [details]
    ),
  };
}
type Places = ReturnType<typeof usePlaces>;

type Shown = {
  picture: string | null | undefined;
  presentation: string | null | undefined;
  pictured: boolean;
  isByHand: boolean;
};

function useOpeningPlayer(
  { state, run, playerTarget, tvPresentation }: Gate,
  { section, openPlayer, changeSection }: Places
) {
  const router = useRouter();
  const { pathname } = useLocation();
  const playback = state?.playbacks?.find((item) => item.id === state.playback);
  const picture = showsPicture(state) ? state?.playback : null;
  const pictured = !!picture && !playback?.audioOnly;
  const presentation = state?.presentationId;
  const isKnown = !!state;
  const isByHand = !!state?.playedBy;
  const pickedPicture = useRef<string | null>(null);
  const shownPicture = useRef<(Shown & { settled: boolean }) | null>(null);
  const followPicture = useEffectEvent((now: Shown | null) => {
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
      (tvPresentation || pathname !== welcomePath)
    ) {
      const from = router.latestLocation.href;
      whenIdle(() => router.latestLocation.href === from && openPlayer(), {
        timeout: 50,
      });
    }
  });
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
  return async (id: string) => {
    const picked = state?.playbacks?.find((other) => other.id === id);
    pickedPicture.current =
      id !== state?.playback && showsPicture(picked) ? id : null;
    if (!(await run({ type: "selectPlayback", playbackId: id }))) {
      if (pickedPicture.current === id) pickedPicture.current = null;
      return;
    }
    if (playerTarget) changeSection("Now");
  };
}

function useRecentRadio(installationId: string | undefined) {
  const [recent, setRecent] = useState<{
    installationId?: string;
    stations: RadioStation[];
  }>({ stations: [] });
  if (recent.installationId !== installationId)
    setRecent({
      installationId,
      stations: installationId ? readRadioRecents(installationId) : [],
    });
  const remember = (station: RadioStation) => {
    if (!installationId) return;
    setRecent((current) => {
      const before =
        current.installationId === installationId
          ? current.stations
          : readRadioRecents(installationId);
      const stations = [
        station,
        ...before.filter((entry) => entry.id !== station.id),
      ].slice(0, 8);
      writeRadioRecents(installationId, stations);
      return { installationId, stations };
    });
  };
  return { stations: recent.stations, remember };
}

function usePlayHistory({ credentials, state, run }: Gate) {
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
  return useCallback<HistoryPlayback>(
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
      return false;
    },
    [credentials, profileId, playProgress, run]
  );
}

const statusLabelOf = ({ booting, status, state, credentials }: Gate) =>
  booting
    ? "Starting"
    : {
        connecting: "Connecting",
        syncing: "Syncing",
        connected:
          state?.player.status === "unavailable" ? "Can't play" : "Connected",
        reconnecting: "Reconnecting",
        "server-unavailable": "Can't reach Couch",
        "pairing-required": credentials ? "Pairing required" : "Not paired",
        "connection-rejected": "Wrong address",
        "build-mismatch": "Couch updated",
      }[status];

export function useShellValue() {
  const gate = useSessionGate();
  const { credentials, state, details, connected, run } = gate;
  const { quality } = gate.videoQualityPreference;
  const places = usePlaces(gate);
  const selectPlayback = useOpeningPlayer(gate, places);
  const recentRadio = useRecentRadio(
    credentials?.installationId ?? details?.installationId
  );
  const playHistory = usePlayHistory(gate);
  const player = state?.player;
  const programme = state?.radioProgramme;
  const now = useRadioClock([], programme);
  return {
    ...places,
    credentials: credentials ?? unpaired,
    statusLabel: statusLabelOf(gate),
    available: connected && !!player && player.status !== "unavailable",
    active:
      !!player?.playbackId &&
      ["loading", "playing", "paused"].includes(player.status),
    programme:
      connected && freshRadioProgramme(programme, now) ? programme : null,
    current: state?.queue.find((entry) => entry.id === state.currentEntryId),
    recentRadio: recentRadio.stations,
    selectPlayback,
    enqueueProvider: (
      item: ProviderItem,
      playNow: boolean,
      how: PlayHow = {}
    ) => run(providerAction(item, playNow, how, quality)),
    enqueueRadio: (
      station: RadioStation,
      playNow: boolean,
      how: PlayHow = {}
    ) => {
      const result = run(radioAction(station, playNow, how));
      if (playNow)
        void result.then((ok) => {
          if (ok) recentRadio.remember(station);
        });
      return result;
    },
    playHistory,
  };
}
export type ShellValue = ReturnType<typeof useShellValue>;
