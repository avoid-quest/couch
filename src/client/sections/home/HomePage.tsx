import { livePlayback, playbackControls } from "@/session/playback-controls";
import { DetailSkeleton, MediaTilesSkeleton } from "@/components/LoadingMedia";
import { MediaContext, mediaSubtitle } from "@/components/MediaContext";
import { playbackStatus } from "@/playback-status";
import { browserActions } from "@/original-page";
import { usePlaybackClock } from "@/session/playback-clock";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { X } from "lucide-react";
import { Button, Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@avoid.quest/ui";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Stage, StageTitle } from "@/components/Stage";
import { MediaTile } from "@/components/MediaTile";
import { hasOnlySound, historyShape, majorityShape, savedShape, type ArtShape } from "@/art-shape";
import { historyCaption, mediaCaption, metaLine, savedCaption } from "@/media-caption";
import { Shelf } from "@/components/Shelf";
import { PageHeader } from "@/components/PageHeader";
import { ProgressLine, useDurationClock } from "@/components/DurationBar";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { savedSourceLabel } from "@/saved-source";
import { FROM_START, usePlayOn, waysOf } from "@/components/PlayOn";
import { PlayButton } from "@/components/PlayButton";
import { verbRow } from "@/components/DetailHeader";
import { continueQuery, historyQuery } from "@/api/progress";
import { forLaterQuery, loadForLater } from "@/api/for-later";
import { apiSend } from "@/api/client";
import type { MenuAction } from "@/components/RowMenu";
import { failed } from "@/toasts";
import { QueuePanel, entryShape, knownLength } from "@/sections/now/QueuePanel";
import { useQueueActions, type QueueActionsProps } from "@/sections/now/QueueActions";
import { useShell } from "@/sections/shell/AppShell";
import { useSessionGate } from "@/session/session-context";
import { sourceLabel } from "@/source-label";
import { playsOn } from "@/session/device-id";
import { PlaysOnLine } from "@/sections/shell/PlaysOnLine";
import { returnLostFocus } from "@/sections/shell/NowPlayingBar";
import { TRY_AGAIN } from "@/copy";
import { formatDuration, formatRuntime, formatEndTime } from "@/time-format";
import {
  avoidRadioPlaylistId,
  isRadio,
  radioHost,
  radioShowLabels,
  stationSources,
  type RadioProgrammeDetails,
  type RadioStation,
} from "../../../shared/radio";
import { continueShown, type HistoryItem, type HistorySelection } from "../../../shared/viewing";
import type { ForLaterItem } from "../../../shared/for-later";
import type { QueueEntry } from "../../../shared/protocol";
import { RadioProgress, RadioStationLine } from "@/components/RadioSchedule";
import { useOnAir, useStationMenu, useStationShow } from "./on-air";
import {
  boardRows,
  homeRowLabels,
  isHomePage,
  useHomeRows,
  useKeptOrder,
  type HomeRow,
  type HomeRowId,
} from "./home-rows";
import { PageShelf } from "./PageShelf";
import { Board, BoardArt, BoardList } from "./HomeBoard";
import {
  Failed,
  LiveTvShelf,
  SavedSourceShelf,
  SharedSources,
  SourcesLine,
  sourceHomes,
} from "./HomeSources";
import { MediaRow } from "@/components/MediaRow";
import { useRemovals } from "@/sections/saved/removals";
import { iptvSourcesQuery } from "@/api/iptv";
import { providerFavoritesQuery } from "@/api/providers";
import { useLiveSourceHits } from "@/sections/find/useLiveSourceHits";
import {
  mediaIdentity,
  providerForUrl,
  providerMediaPage,
  type ProviderId,
} from "../../../shared/providers";
import type { CoverSizes } from "../../../shared/media";
import type { PlayOutput } from "../../../shared/play-on";

/** How an item plays or queues: on the Devices Play on names, or next in Up next. */
export type PlayHow = { on?: PlayOutput[]; placement?: "next" };
/** From where people left it, from the start, or from a second of it. */
export type HistoryPlayback = (
  item: Pick<HistoryItem, "mediaId" | "playable" | "queueEntryId">,
  options: {
    fromStart?: boolean;
    position?: number;
    on?: PlayOutput[];
    selection?: HistorySelection;
  },
) => Promise<boolean>;

// A shelf scrolls, so it holds more than fits; a board's list holds its first few. Their headings open the rest.
const shelfLength = 12;
const boardLength = 4;
const recentCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return {
    title: caption.title,
    meta: metaLine(caption.lead, item.creator?.title ?? caption.subtitle),
  };
};
// Continue says how much is left where Played recently says how long it is; the line on the artwork shows how far it got.
const continueCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return {
    title: caption.title,
    meta: metaLine(
      caption.lead,
      item.duration ? `${formatRuntime(Math.max(0, item.duration - item.position))} left` : null,
    ),
  };
};

type Hero =
  | { kind: "playing" }
  | { kind: "continue"; item: HistoryItem }
  | { kind: "radio"; station: RadioStation; show: RadioProgrammeDetails };

/**
 * Home is the evening's departures board: one large item on top (what you control playing now, else the
 * first thing to continue, else the first station on air), then shelves of tiles, each headed by the
 * clock time it matters at. Each device picks which shelves it shows and in what order.
 */
export function HomePage() {
  const shell = useShell();
  const { on, play } = usePlayOn();
  const { credentials, available, current } = shell;
  const {
    state,
    connected,
    run,
    queue: queued,
    nativeHost,
    videoQualityPreference,
  } = useSessionGate();
  const details = useDetailNavigation();
  const [queueOpen, setQueueOpen] = useState(false);
  const layout = useHomeRows();
  const onHome = layout.rows.filter((row) => row.shown);
  const hasRow = (id: HomeRowId) => onHome.some((row) => row.id === id);
  const historyShown = hasRow("continue") || hasRow("recent");
  const history = useQuery({ ...historyQuery(credentials), enabled: connected && historyShown });
  const continueHeld = useQuery({
    ...continueQuery(credentials),
    enabled: connected && hasRow("continue"),
  });
  const later = useQuery({ ...forLaterQuery(credentials), enabled: connected && hasRow("later") });
  const {
    stations: allStations,
    show: onAir,
    playing: playingStation,
    meta: showMeta,
    pending: radioPending,
    favorites,
    builtIn,
  } = useOnAir(hasRow("radio"), shell.recentRadio);
  const resume = useMutation({
    mutationFn: ({
      item,
      fromStart,
      on,
    }: {
      item: HistoryItem;
      fromStart: boolean;
      on?: PlayOutput[];
    }) => play((on) => shell.playHistory(item, { fromStart, on }), on),
  });
  const resumable = (item: HistoryItem) =>
    available && !resume.isPending && !!(item.playable || item.queueEntryId);
  // Each tile's menu holds its Details' verbs, and Details itself where the press plays.
  const stationMenu = useStationMenu();
  const queueItem = (title: string, work: () => Promise<unknown>) =>
    void queued(title, work).catch((reason) => failed(`Couldn't queue ${title}.`, reason));
  const removals = useRemovals(credentials);
  const remove = (title: string, work: () => Promise<unknown>) =>
    void work().catch((reason) => failed(`Couldn't remove ${title}.`, reason));
  const historyMenu = (item: HistoryItem, resumes: boolean): MenuAction[] => [
    {
      label: item.position > 0 ? "Resume" : "Play",
      disabled: !resumable(item),
      run: () => resume.mutate({ item, fromStart: item.position === 0 }),
    },
    ...(resumes
      ? [
          {
            label: "Details",
            run: () => details.open(itemLocation("history", item.mediaId)),
          },
        ]
      : []),
    ...(item.position > 0
      ? [
          {
            label: FROM_START,
            disabled: !resumable(item),
            run: () => resume.mutate({ item, fromStart: true }),
          },
        ]
      : []),
    ...([undefined, "next"] as const).map((placement) => ({
      label: placement ? "Play next" : "Queue",
      disabled: !connected,
      run: () =>
        queueItem(item.title, () =>
          apiSend(credentials, `/api/progress/${encodeURIComponent(item.mediaId)}/queue`, {
            profileId: state?.activeProfile.id,
            placement,
          }),
        ),
    })),
    ...browserActions(item.url),
    {
      label: "Play on",
      disabled: !resumable(item) || !item.playable,
      soundOnly: hasOnlySound(item.sourceLabel),
      playOn: (on) => resume.mutate({ item, fromStart: item.position === 0, on }),
    },
    ...(resumes
      ? [
          {
            label: "Remove from Continue",
            disabled: !connected,
            run: () => remove(item.title, () => removals.fromContinue(item)),
          },
        ]
      : []),
  ];
  const savedMenu = (item: ForLaterItem): MenuAction[] => {
    const start = (on?: PlayOutput[]) =>
      void play((on) => loadForLater(credentials, item.id, "play", on), on).catch((reason) =>
        failed(`Couldn't play ${item.title}.`, reason),
      );
    return [
      { label: "Play", disabled: !available, run: () => start() },
      ...(["next", "append"] as const).map((mode) => ({
        label: mode === "next" ? "Play next" : "Queue",
        disabled: !connected,
        run: () => queueItem(item.title, () => loadForLater(credentials, item.id, mode)),
      })),
      {
        label: "Play on",
        disabled: !available,
        soundOnly: hasOnlySound(savedSourceLabel(item)),
        playOn: start,
      },
      ...browserActions(item.url),
      {
        label: "Remove",
        disabled: !connected,
        run: () => remove(item.title, () => removals.fromLater(item)),
      },
    ];
  };

  const queue = state?.queue ?? [];
  const currentIndex = queue.findIndex((entry) => entry.id === state?.currentEntryId);
  const cursor =
    currentIndex >= 0
      ? currentIndex
      : queue.findIndex((entry) => entry.id === state?.queueCursorEntryId);
  const upcoming = playbackControls(state).queue ? queue.slice(cursor + 1) : [];

  const past = history.data?.items ?? [];
  const started = continueHeld.data?.items ?? [];
  // One programme can be known by each form of its link (a share's ?si=, a moved catalogue).
  const identityOf = (url?: string) =>
    (url && mediaIdentity(providerMediaPage(url) ?? url)) || undefined;
  // An item whose media isn't known is kept apart from the others by its exact page.
  const keyOf = (url?: string) => identityOf(url) ?? url;
  // What plays or waits paused in another Playback this window sees is that Playback's, not Continue's.
  const elsewhere = new Set(
    (state?.playbacks ?? [])
      .filter((playback) => ["loading", "playing", "paused"].includes(playback.status))
      .map((playback) => playback.mediaId),
  );
  const unfinished = started.filter((item) => !elsewhere.has(item.mediaId));
  // What failed here doesn't lead as Continue either.
  const failedEntry = current && state?.player.status === "error" ? current.id : undefined;
  const resumeLead = unfinished.find((item) => !failedEntry || item.queueEntryId !== failedEntry);
  const firstOnAir = allStations.find((station) => onAir(station.id));
  // The hero waits for what decides it (undefined), so it never swaps under the focus; null when there is nothing to lead with.
  // An item that failed doesn't lead: the now-playing bar keeps it, with why, and Home leads with what can play.
  const hero: Hero | null | undefined = !state
    ? undefined
    : current && state.player.status !== "error"
      ? { kind: "playing" }
      : hasRow("continue") && continueHeld.isPending
        ? undefined
        : hasRow("continue") && resumeLead
          ? { kind: "continue", item: resumeLead }
          : radioPending
            ? undefined
            : // A hidden Radio's queries are off, but their cache (and recents) still hold stations on air.
              hasRow("radio") && firstOnAir
              ? { kind: "radio", station: firstOnAir, show: onAir(firstOnAir.id)! }
              : null;
  const playingMedia =
    current && [...past, ...started].find((item) => item.queueEntryId === current.id)?.mediaId;
  // Play replaces the hero's verbs with its playing title. Hand over lost focus,
  // as page entry would, unless the user moved elsewhere while playback started.
  const leading = useRef(false);
  const playHero = (item: HistoryItem, fromStart: boolean) => {
    leading.current = true;
    resume.mutate(
      { item, fromStart },
      {
        onSettled: (ok) => {
          if (!ok) leading.current = false;
        },
      },
    );
  };
  const playRadioHero = (station: RadioStation) => {
    leading.current = true;
    void shell.enqueueRadio(station, true).then((ok) => {
      if (!ok) leading.current = false;
    });
  };
  // Its Play button's other ways take the hero's verbs away as its main part does.
  const fromHero = (actions: MenuAction[]) =>
    waysOf(actions).map(({ playOn, run, ...action }): MenuAction => {
      const leads = !!playOn || action.label === FROM_START;
      return {
        ...action,
        playOn: playOn && ((on) => ((leading.current = true), playOn(on))),
        run: run && (() => ((leading.current = leads), run())),
      };
    });
  useEffect(() => {
    if (hero?.kind !== "playing" || !leading.current) return;
    leading.current = false;
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>("[data-home-hero] [data-page-first]")?.focus();
  }, [hero?.kind]);
  // Shelves keep the order Home opened with, less the item that led it then, so nothing moves under the focus: a station that starts playing stays where it is, marked Playing.
  const continueReady = !hasRow("continue") || !continueHeld.isPending;
  const continued = useKeptOrder(
    unfinished,
    (item) => item.mediaId,
    hero !== undefined && continueReady,
    hero?.kind === "continue" ? hero.item.mediaId : playingMedia,
  ).slice(0, continueShown - 1);
  // Played recently and For later leave out what Continue shows, or would if it weren't playing here or elsewhere.
  const continuing = new Set(
    (hasRow("continue")
      ? [
          ...(hero?.kind === "continue" ? [hero.item] : []),
          ...continued,
          ...started.filter((item) => elsewhere.has(item.mediaId) || item.mediaId === playingMedia),
        ]
      : []
    )
      .map((item) => keyOf(item.url))
      .filter(Boolean),
  );
  const recent = useKeptOrder(
    past.filter(
      (item) => !(item.position > 0 && !item.watched) && !continuing.has(keyOf(item.url)),
    ),
    (item) => item.mediaId,
    hero !== undefined && continueReady && !history.isPending,
    playingMedia,
  );
  // One Radio shelf: your stations (played here lately, saved) first, then the rest on air (on-air.ts).
  const stations = useKeptOrder(
    allStations,
    (station) => station.id,
    hero !== undefined && !radioPending,
    hero?.kind === "radio" ? hero.station.id : allStations.find(playingStation)?.id,
  ).slice(0, shelfLength);
  const onAirPending = favorites.isPending || builtIn.isPending;
  const currentUrl = current?.source.startsWith("web:") ? current.source.slice(4) : undefined;
  const playingIdentity = identityOf(currentUrl);
  const savedMedia = useKeptOrder(
    later.data?.items.filter((item) => {
      const identity = identityOf(item.url);
      return (
        item.kind !== "radio" &&
        !item.endless &&
        !continuing.has(keyOf(item.url)) &&
        (!currentUrl || item.url !== currentUrl) &&
        (!identity || identity !== playingIdentity)
      );
    }) ?? [],
    (item) => item.id,
    hero !== undefined && !later.isPending,
  );
  const stationMeta = (station: RadioStation, show: RadioProgrammeDetails | null) =>
    metaLine(
      showMeta(station, show) ||
        (station.sourceId === avoidRadioPlaylistId
          ? undefined
          : station.groupTitle || station.countryCode),
    );
  const filled: Partial<Record<HomeRowId, boolean>> = {
    upNext: !!upcoming.length,
    continue: !!continued.length,
    later: !!savedMedia.length,
    recent: !!recent.length,
  };
  // The sources: shared inputs, Live TV while a source has channels, and what's saved from each source with a home.
  const sharedSources = useLiveSourceHits("");
  const iptv = useQuery({
    ...iptvSourcesQuery(credentials),
    enabled: connected && hasRow("live-tv"),
  });
  const shownHomes = sourceHomes.filter(hasRow);
  const sourceFavorites = useQuery({
    ...providerFavoritesQuery(credentials),
    enabled: connected && shownHomes.length > 0,
  });
  const saved = (provider: ProviderId) =>
    sourceFavorites.data?.favorites.filter((item) => item.provider === provider) ?? [];

  const live = !!(current?.endless || current?.kind === "radio");
  const at = playsOn(state);
  const show = useStationShow();
  // A station without its show reads Radio, as the player does, never its stream's host.
  const status = playbackStatus(state, connected);
  const playing = current && mediaCaption({ ...current, title: show?.title || current.title });
  const playingMeta = metaLine(
    playing?.lead,
    current && mediaSubtitle({ ...current, subtitle: playing?.subtitle }),
    ...radioShowLabels(show),
    radioHost(show),
    current && !isRadio(current) && sourceLabel(current.source),
    !livePlayback(state) && !status.quiet && status.label,
  );
  const heroCaption =
    hero?.kind === "continue"
      ? {
          ...historyCaption(hero.item),
          ...(hero.item.creator ? { meta: mediaCaption(hero.item).lead } : {}),
        }
      : undefined;

  const lead = !hero ? null : hero.kind === "playing" ? (
    current &&
    playing && (
      <HomeHero
        at={at}
        context={
          <MediaContext
            collection={current.collection}
            creator={current.creator}
            radio={
              isRadio(current) && current.source.startsWith("radio:")
                ? { id: current.source.slice(6), title: current.title }
                : undefined
            }
          />
        }
        thumbnail={show?.artworkUrl ?? current.thumbnail}
        images={show?.images ?? current.images}
        shape={entryShape(current)}
        title={playing.title}
        meta={playingMeta}
        progress={
          live ? (
            <RadioProgress show={show} />
          ) : (
            <PlayingProgress current={current} speed={state?.player.speed || 1} />
          )
        }
        // The now-playing bar below holds the transport, so the playing Stage holds none: its title and picture open the player.
        open={() => shell.changeSection("Now")}
      />
    )
  ) : hero.kind === "continue" && heroCaption ? (
    <HomeHero
      context={<MediaContext collection={hero.item.collection} creator={hero.item.creator} />}
      thumbnail={hero.item.thumbnail}
      images={hero.item.images}
      shape={historyShape(hero.item)}
      title={heroCaption.title}
      meta={heroCaption.meta}
      // Not playing, it has no end time: how much is left, as Details says it.
      progress={
        hero.item.duration ? (
          <ProgressLine position={hero.item.position} duration={hero.item.duration} />
        ) : undefined
      }
    >
      <PlayButton
        pageFirst
        title={hero.item.title}
        label="Resume"
        disabled={!resumable(hero.item)}
        onPlay={() => playHero(hero.item, false)}
        actions={fromHero(historyMenu(hero.item, true))}
      />
      {/* Resume's playback destination lacks the history actions, so Continue keeps a Details stop. */}
      <Button
        variant="ghost"
        size="lg"
        aria-label={`Details ${hero.item.title}`}
        onClick={() => details.open(itemLocation("history", hero.item.mediaId))}
      >
        Details
      </Button>
    </HomeHero>
  ) : hero.kind === "radio" ? (
    <HomeHero
      context={
        <RadioStationLine
          className="text-sm"
          station={<MediaContext radio={{ id: hero.station.id, title: hero.station.name }} />}
          tags={hero.station.tags}
        />
      }
      thumbnail={hero.show.artworkUrl ?? hero.station.logoUrl}
      images={hero.show.images}
      shape="square"
      title={hero.show.title}
      meta={metaLine(...radioShowLabels(hero.show), radioHost(hero.show))}
      progress={<RadioProgress show={hero.show} />}
    >
      <PlayButton
        pageFirst
        title={hero.station.name}
        label="Play"
        disabled={!available}
        onPlay={() => playRadioHero(hero.station)}
        actions={fromHero(stationMenu(hero.station))}
      />
    </HomeHero>
  ) : null;

  // A list takes its items' majority shape; an item of another shape is contained in that frame.
  const shelfShape = (shapes: ArtShape[]) =>
    shapes.every((shape) => shape === shapes[0]) ? (shapes[0] ?? "video") : "square";
  const continueShape = shelfShape(continued.map(historyShape));
  const laterShape = shelfShape(savedMedia.slice(0, shelfLength).map(savedShape));
  const recentShape = shelfShape(recent.slice(0, shelfLength).map(historyShape));
  // With no Stage, a remote starts on the board's first row.
  const firstBoard =
    !hero && onHome.find(({ id }) => !isHomePage(id) && boardRows.includes(id) && filled[id])?.id;
  const lists: Partial<Record<HomeRow["id"], ReactNode>> = {
    continue: !!continued.length && (
      <Shelf title="Continue" href="/saved?tab=played">
        {continued.map((item, index) => (
          <li key={item.mediaId} className="flex shrink-0">
            <MediaTile
              natural
              data-history-details={item.mediaId}
              data-page-first={(firstBoard === "continue" && index === 0) || undefined}
              related={{ collection: item.collection, creator: item.creator }}
              shape={continueShape}
              own={historyShape(item)}
              {...continueCaption(item)}
              source={item.url}
              thumbnail={item.thumbnail}
              images={item.images}
              progress={item.duration ? item.position / item.duration : undefined}
              aria-label={`Resume ${item.title}`}
              disabled={!resumable(item)}
              onClick={() => resume.mutate({ item, fromStart: false })}
              menu={historyMenu(item, true)}
            />
          </li>
        ))}
      </Shelf>
    ),

    upNext: !!upcoming.length && (
      <UpcomingBoard
        cursor={cursor}
        pageFirst={firstBoard === "upNext"}
        onMore={() => setQueueOpen(true)}
      />
    ),

    later: !!savedMedia.length && (
      <Shelf title="For later" href="/saved?tab=later">
        {savedMedia.slice(0, shelfLength).map((item, index) => (
          <li key={item.id} className="flex shrink-0">
            <MediaTile
              natural
              data-saved-details={item.id}
              data-page-first={(firstBoard === "later" && index === 0) || undefined}
              related={{ collection: item.collection, creator: item.creator }}
              shape={laterShape}
              own={savedShape(item)}
              title={savedCaption(item).title}
              meta={metaLine(mediaCaption(item).lead, item.creator?.title ?? item.subtitle)}
              source={item.url}
              thumbnail={item.thumbnail}
              images={item.images}
              aria-label={`Details ${item.title}`}
              href={itemLocation("saved", item.id)}
              onClick={() => details.open(itemLocation("saved", item.id))}
              menu={savedMenu(item)}
            />
          </li>
        ))}
      </Shelf>
    ),

    recent: !!recent.length && (
      <Shelf title="Played recently" href="/saved?tab=played">
        {recent.slice(0, shelfLength).map((item, index) => (
          <li key={item.mediaId} className="flex shrink-0">
            <MediaTile
              natural
              data-history-details={item.mediaId}
              data-page-first={(firstBoard === "recent" && index === 0) || undefined}
              related={{ collection: item.collection, creator: item.creator }}
              shape={recentShape}
              own={historyShape(item)}
              {...recentCaption(item)}
              source={item.url}
              thumbnail={item.thumbnail}
              images={item.images}
              aria-label={`Details ${item.title}`}
              href={itemLocation("history", item.mediaId)}
              onClick={() => details.open(itemLocation("history", item.mediaId))}
              menu={historyMenu(item, false)}
            />
          </li>
        ))}
      </Shelf>
    ),

    shared: !!sharedSources.length && <SharedSources hits={sharedSources} />,

    // Every station on air, yours (played here lately, saved) first; the heading opens every station.
    radio: !!stations.length && (
      <Shelf title="Radio" label="Radio stations" href="/radio">
        {stations.map((station, index) => {
          const show = onAir(station.id);
          const logo = !show?.artworkUrl || show.artworkUrl === station.logoUrl;
          return (
            <li key={station.id} className="flex shrink-0">
              {/* Every picture stands at the shelf's height in its own shape, a logo on its square ground, so a row reads as one shelf. */}
              <MediaTile
                className="home-radio-tile"
                fit="contain"
                natural={!logo}
                logo={logo}
                data-page-first={index === 0 || undefined}
                shape="square"
                title={station.name}
                meta={stationMeta(station, show)}
                thumbnail={show?.artworkUrl ?? station.logoUrl}
                images={show?.images}
                source={stationSources(station)}
                aria-label={on(`Play ${station.name}`)}
                disabled={!available}
                onClick={() => void shell.enqueueRadio(station, true)}
                menu={stationMenu(station)}
              />
            </li>
          );
        })}
      </Shelf>
    ),

    "live-tv": iptv.data?.sources.some((source) => source.channelCount) ? (
      <LiveTvShelf />
    ) : iptv.error && !iptv.data ? (
      <Failed what="Live TV" retry={() => void iptv.refetch()} />
    ) : null,
    // Saved channels fail once, where the first source shelf would be.
    ...Object.fromEntries(
      sourceHomes.map((provider) => [
        provider,
        provider === shownHomes[0] && sourceFavorites.error && !sourceFavorites.data ? (
          <Failed what="saved channels" retry={() => void sourceFavorites.refetch()} />
        ) : (
          <SavedSourceShelf provider={provider} items={saved(provider)} />
        ),
      ]),
    ),
    sources: <SourcesLine />,
    ...Object.fromEntries(
      onHome
        .filter(({ id }) => isHomePage(id))
        .map(({ id, name = "" }) => {
          const provider = providerForUrl(id);
          return [id, provider && <PageShelf provider={provider} url={id} name={name} />];
        }),
    ),
  };
  // A list or shelf still loading holds its place, so nothing moves under the focus when it arrives.
  const pending = (id: HomeRow["id"]) =>
    connected &&
    (id === "later"
      ? later.isPending
      : id === "continue"
        ? continueHeld.isPending
        : id === "recent"
          ? history.isPending
          : id === "radio"
            ? onAirPending
            : false);
  const section = (id: HomeRow["id"]) =>
    lists[id] ||
    (!isHomePage(id) &&
      pending(id) &&
      (id === "upNext" ? (
        <BoardList title={homeRowLabels[id]} loading />
      ) : (
        <Shelf title={homeRowLabels[id]} loading>
          <MediaTilesSkeleton shape="square" />
        </Shelf>
      )));
  // Adjacent artwork shelves share the width, as do compact history and queue lists.
  const groupKind = (id: HomeRow["id"]) =>
    isHomePage(id) || id === "continue" || id === "later" || id === "recent"
      ? "shelves"
      : id === "upNext"
        ? "board"
        : id;
  const groups = onHome.reduce<HomeRow["id"][][]>((all, row) => {
    const last = all.at(-1);
    if (last && groupKind(row.id) === groupKind(last[0]!)) last.push(row.id);
    else all.push([row.id]);
    return all;
  }, []);

  const continueFailed = hasRow("continue") && continueHeld.error;
  return (
    <section data-page="Home" aria-label="Home" className="grid gap-section">
      <PageHeader title="Home" hidden />
      {(continueFailed || (hasRow("recent") && history.error)) && (
        <Alert variant="destructive">
          <AlertDescription>
            {continueFailed ? "Couldn't load Continue." : "Couldn't load Played recently."}
          </AlertDescription>
          <AlertAction>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void Promise.all([continueHeld.refetch(), history.refetch()])}
            >
              {TRY_AGAIN}
            </Button>
          </AlertAction>
        </Alert>
      )}
      {hasRow("later") && later.error && (
        <Alert variant="destructive">
          <AlertDescription>Couldn't load For later.</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="sm" onClick={() => void later.refetch()}>
              {TRY_AGAIN}
            </Button>
          </AlertAction>
        </Alert>
      )}
      {hasRow("radio") && !stations.length && (favorites.error || builtIn.error) && (
        <Alert variant="destructive">
          <AlertDescription>Couldn't load Radio.</AlertDescription>
          <AlertAction>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void Promise.all([favorites.refetch(), builtIn.refetch()])}
            >
              {TRY_AGAIN}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {hero === undefined && <DetailSkeleton home />}
      {lead}
      {hero !== undefined &&
        groups.map((group) =>
          groupKind(group[0]!) === "shelves" ? (
            group.some((id) => lists[id] || pending(id)) && (
              // Named by its last row, as Add to Home adds above it: the other shelves stay as they are.
              <div className="home-shelves" key={group.at(-1)}>
                {group.map((id) => (
                  <Fragment key={id}>{section(id)}</Fragment>
                ))}
              </div>
            )
          ) : groupKind(group[0]!) === "board" ? (
            group.some((id) => lists[id] || pending(id)) && (
              <Board key={group.join(" ")}>
                {group.map((id) => (
                  <Fragment key={id}>{section(id)}</Fragment>
                ))}
              </Board>
            )
          ) : (
            <Fragment key={group[0]}>{section(group[0]!)}</Fragment>
          ),
        )}

      <Sheet open={queueOpen} onOpenChange={setQueueOpen}>
        <SheetContent
          size="lg"
          className="w-full gap-0 overflow-y-auto bg-background"
          showCloseButton={false}
        >
          <SheetHeader className="sticky top-0 z-10 flex-row items-center justify-between gap-2 border-b bg-background px-6 py-4">
            <SheetTitle>Up next</SheetTitle>
            <SheetClose
              render={<Button variant="ghost" size="icon-lg" className="-mr-2.5 size-11" />}
              aria-label="Close"
              title="Close"
            >
              <X aria-hidden="true" />
            </SheetClose>
          </SheetHeader>
          <div className="px-6 pt-4 pb-8">
            <QueuePanel
              state={state}
              credentials={credentials}
              connected={connected}
              available={available}
              nativeHost={nativeHost}
              defaultQuality={videoQualityPreference.quality}
              run={run}
              titled={false}
            />
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}

// Only the progress and timetable subscribe to playback time; a tick must not render Home's shelves and artwork.
function PlayingProgress({ current, speed }: { current: QueueEntry; speed: number }) {
  const clock = usePlaybackClock();
  const now = useDurationClock();
  const length = clock.duration || knownLength(current);
  if (!length) return null;
  const remaining = Math.max(0, length - clock.position) / speed;
  return (
    <ProgressLine
      position={clock.position}
      duration={length}
      label={`${formatDuration(remaining)} left, ends ${formatEndTime(remaining, now)}`}
    />
  );
}

function UpcomingBoard({
  cursor,
  pageFirst,
  onMore,
}: {
  cursor: number;
  pageFirst: boolean;
  onMore: () => void;
}) {
  const { credentials, available, current } = useShell();
  const { state, connected, run } = useSessionGate();
  const playbackClock = usePlaybackClock();
  const now = useDurationClock();
  const queue = state?.queue ?? [];
  const upcoming = playbackControls(state).queue ? queue.slice(cursor + 1) : [];
  const shape = majorityShape(upcoming.slice(0, boardLength).map(entryShape));
  const length = current
    ? current.endless
      ? null
      : playbackClock.duration || knownLength(current)
    : 0;
  // Up next as a timetable: each entry starts when the one before it ends.
  let clock =
    length == null
      ? null
      : Math.max(0, length - playbackClock.position) / (state?.player.speed || 1);
  const plan = upcoming.map((entry) => {
    const starts = clock,
      seconds = knownLength(entry);
    clock = clock == null || seconds == null ? null : clock + seconds;
    return { entry, starts, seconds };
  });
  return (
    <BoardList
      title="Up next"
      time={clock != null ? `until ${formatEndTime(clock, now)}` : undefined}
      more={
        upcoming.length > boardLength && (
          <Button
            variant="ghost"
            className="-ml-3.5 justify-self-start text-muted-foreground"
            onClick={onMore}
          >
            {upcoming.length - boardLength} more
          </Button>
        )
      }
    >
      {plan.slice(0, boardLength).map(({ entry, starts, seconds }, index) => (
        <UpNextRow
          key={entry.id}
          entry={entry}
          shape={shape}
          pageFirst={pageFirst && index === 0}
          disabled={!available}
          onPlay={() => void run({ type: "play", entryId: entry.id })}
          meta={
            seconds == null
              ? undefined
              : metaLine(
                  formatDuration(seconds),
                  starts != null && `ends ${formatEndTime(starts + seconds, now)}`,
                )
          }
          verbs={{
            credentials,
            entry,
            index: cursor + 1 + index,
            queue,
            connected,
            run,
            firstUpcomingIndex: cursor + 1,
            lastUpcomingIndex: queue.length - 1,
          }}
        />
      ))}
    </BoardList>
  );
}

/** An Up next entry's row: its press plays it now, and its menu holds what its Up next row in the player does. */
function UpNextRow({
  entry,
  shape,
  meta,
  disabled,
  onPlay,
  verbs,
  pageFirst,
}: {
  entry: QueueEntry;
  shape: ArtShape;
  meta?: string;
  disabled: boolean;
  onPlay: () => void;
  verbs: QueueActionsProps;
  pageFirst: boolean;
}) {
  const caption = mediaCaption(entry);
  return (
    <MediaRow
      compact
      pageFirst={pageFirst}
      related={{ collection: entry.collection, creator: entry.creator }}
      shape={shape}
      own={entryShape(entry)}
      title={caption.title}
      art={<BoardArt thumbnail={entry.thumbnail} images={entry.images} title={entry.title} />}
      meta={metaLine(caption.lead, meta)}
      primary={{ label: "Play", disabled, onClick: onPlay }}
      menu={useQueueActions(verbs)}
    />
  );
}

/**
 * The board's top line, Home's Stage (Stage.tsx): a compact whole picture beside its title, one muted meta line and its links, how far it got, then its verbs. Its verbs are a row, so Up and Down
 * pass between it and the shelves. While something plays (`open`), the now-playing bar holds the transport, so the
 * Stage has no verbs: its title is the one stop and opens the player, as its picture does under a pointer.
 */
function HomeHero({
  thumbnail,
  images,
  shape,
  title,
  meta,
  context,
  at = null,
  progress,
  open,
  children,
}: {
  thumbnail?: string;
  images?: CoverSizes;
  shape: ArtShape;
  title: string;
  meta?: string;
  context?: ReactNode;
  at?: ReturnType<typeof playsOn>;
  progress?: ReactNode;
  open?: () => void;
  children?: ReactNode;
}) {
  const router = useRouter();
  // Stop from anywhere replaces the playing title: return its lost focus as the bar does.
  const titleFocused = useRef(false);
  useLayoutEffect(() => {
    if (open)
      return () => {
        if (titleFocused.current) {
          titleFocused.current = false;
          returnLostFocus(router);
        }
      };
  }, [!!open, router]);
  return (
    <Stage
      data-home-hero
      size="home"
      label={title}
      thumbnail={thumbnail ?? ""}
      images={images}
      shape={shape}
      title={title}
      onPicture={open}
    >
      {open ? (
        <div data-nav-row className="w-full">
          <StageTitle as="h2" title={title}>
            <button
              type="button"
              data-page-first
              aria-label={`Open player: ${title}`}
              className="cursor-pointer rounded-sm text-left [font:inherit] [letter-spacing:inherit]"
              onFocus={() => {
                titleFocused.current = true;
              }}
              onBlur={() => {
                titleFocused.current = false;
              }}
              onClick={open}
            >
              {title}
            </button>
          </StageTitle>
        </div>
      ) : (
        <StageTitle as="h2" title={title} />
      )}
      {/* The meta line and its links read as one block under the title. */}
      {(meta || context) && (
        <div className="home-hero-meta flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <PlaysOnLine at={at}>
            {meta && (
              <p className="text-sm leading-relaxed break-words text-muted-foreground">{meta}</p>
            )}
            {context}
          </PlaysOnLine>
        </div>
      )}
      {progress}
      {children && (
        <div data-nav-row className={`mt-2 w-full ${verbRow}`}>
          {children}
        </div>
      )}
    </Stage>
  );
}
