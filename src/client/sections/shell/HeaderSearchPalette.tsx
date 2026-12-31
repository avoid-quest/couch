import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Search, Settings } from "lucide-react";
import { Kbd, Skeleton } from "@avoid.quest/ui";
import { DeviceName } from "@/components/DeviceName";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { metaLine } from "@/media-caption";
import { linkAction, useChannelLive, useListCommand, type LinkVerb } from "@/pasted-link";
import { searchRelevance } from "@/search";
import { suggest } from "@/search-palette";
import { typedRow } from "@/search-route";
import { chipScopes, hasScope, isChosen, type Scope, type SearchScope } from "@/search-scope";
import { ScopeChips } from "@/sections/find/ScopeChips";
import type { SearchHit } from "@/sections/find/SearchOnlineResults";
import { groupLabels, type Group } from "@/sections/find/search-groups";
import { names } from "@/sections/find/search-hits";
import { nameOf } from "@/sections/mixer/parts";
import { settingPlace, useOpenSetting } from "@/sections/settings/open-setting";
import { isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { linkTarget } from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import { PaletteLink } from "./PaletteLink";
import { HitRow, PaletteFoot, TopHero, rowMenu, usePaletteHits } from "./PaletteResults";
import { PaletteStart } from "./PaletteStart";

/** What a typed palette's rows answer to besides Enter: Shift+Enter queues, → opens a row's menu and ← closes it. */
export type RowKeys = {
  queue: (value: string) => boolean;
  menu: (value: string, open: boolean) => boolean;
  hint: (value: string) => { enter: string; queue?: string; menu: boolean } | undefined;
};

const none = "none";

export default function HeaderSearchPalette({
  value,
  text,
  url,
  link,
  scope,
  labels,
  completed,
  recents,
  connected,
  selected,
  moved,
  rowKeys,
  listRef,
  surfaceClassName,
  onSelectRow,
  onIds,
  onRescope,
  onChoose,
  onRun,
  onPlayed,
  onSearch,
  onRecent,
  onForget,
  onOpen,
  onPlayStation,
  onClearDraftIfSame,
  onClearDraft,
  onBlurInput,
}: {
  value: string;
  text: string;
  url: string | undefined;
  link: boolean;
  scope: SearchScope;
  labels: string[];
  completed: Scope | undefined;
  recents: string[];
  connected: boolean;
  selected: string;
  moved: RefObject<boolean>;
  rowKeys: RefObject<RowKeys | null>;
  listRef: RefObject<HTMLDivElement | null>;
  surfaceClassName: string;
  onSelectRow: (value: string) => void;
  onIds: (ids: { list?: string; active?: string }) => void;
  onRescope: (next: SearchScope) => void;
  onChoose: (next: Scope) => void;
  onRun: (run: () => void) => void;
  onPlayed: (query: string) => void;
  onSearch: () => void;
  onRecent: (query: string) => void;
  onForget: (query?: string) => void;
  onOpen: (href: string) => void;
  onPlayStation: (station: RadioStation) => void;
  onClearDraftIfSame: (submitted: string) => void;
  onClearDraft: () => void;
  onBlurInput: () => void;
}) {
  const { credentials, run, videoQualityPreference } = useSessionGate();
  const listCommand = useListCommand(run);
  const [menu, setMenu] = useState<string | null>(null);
  // A pasted link's first verb can come later (a station's Play, once Couch finds the station): until it shows, the
  // first row that does takes the selection, so Enter always does something; it comes back unless the keys or pointer
  // moved the selection. A Twitch channel found live leads with Play, as a video does, so Enter plays it.
  const live = useChannelLive(credentials, url ?? "", url ? linkTarget(url) : undefined);
  useLayoutEffect(() => {
    if (!link || moved.current) return;
    const base = typedRow(value, connected) ?? none;
    const preferred = live && base === "link:open" ? "link:play" : base;
    const next = listRef.current?.querySelector(
      `[cmdk-item][data-value="${CSS.escape(preferred)}"]`,
    )
      ? preferred
      : listRef.current?.querySelector<HTMLElement>("[cmdk-item]")?.dataset.value;
    if (next && next !== selected) onSelectRow(next);
  });
  // Keep the combobox input's aria-controls and aria-activedescendant matched to the mounted list and active row.
  useLayoutEffect(() => {
    const list = listRef.current;
    onIds({
      list: list?.id,
      active:
        selected === none
          ? undefined
          : list?.querySelector<HTMLElement>(`[cmdk-item][data-value="${CSS.escape(selected)}"]`)
              ?.id,
    });
  });
  const chipActions = useRef({ onRescope, onChoose });
  useLayoutEffect(() => {
    chipActions.current = { onRescope, onChoose };
  });
  const scopeChips = useMemo(
    () => [
      {
        label: "All",
        checked: !hasScope(scope),
        onPress: () => chipActions.current.onRescope({ kind: undefined, source: "All" }),
      },
      ...chipScopes(scope).map((item) => ({
        label: item.label,
        checked: isChosen(scope, item),
        hint: completed === item && (
          <Kbd aria-hidden="true" className="pointer-coarse:hidden tv:hidden">
            Tab
          </Kbd>
        ),
        onPress: () => chipActions.current.onChoose(item),
      })),
    ],
    [scope.kind, scope.source, completed],
  );
  const onMoreChip = useCallback((label: string) => onSelectRow(`chip:${label}`), [onSelectRow]);
  useEffect(() => () => onIds({}), [onIds]);
  return (
    <Command
      label="Search or paste a link"
      shouldFilter={false}
      loop={false}
      vimBindings={false}
      value={selected}
      onValueChange={onSelectRow}
      className="contents"
    >
      <CommandList
        ref={listRef}
        label="Suggestions"
        onPointerDown={(event) => event.preventDefault()}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" && !isTvPresentation()) {
            moved.current = true;
            event.currentTarget.setAttribute("data-pointer", "");
          }
        }}
        className={surfaceClassName}
      >
        {!link && (
          <ScopeChips
            chips={scopeChips}
            onMore={onMoreChip}
            className="px-0.5 pb-2 touch:sticky touch:-top-4 touch:z-10 touch:-mt-4 touch:bg-background touch:pt-4 tv:pb-6"
          />
        )}
        {text ? (
          <Typed
            text={url ?? value}
            link={link}
            scope={scope}
            labels={labels}
            recents={recents}
            connected={connected}
            selected={selected}
            moved={moved.current}
            rowKeys={rowKeys}
            onSelectRow={onSelectRow}
            onRun={onRun}
            onPlayed={onPlayed}
            onSearch={onSearch}
            onRecent={onRecent}
            onOpen={onOpen}
            onPlayStation={onPlayStation}
            onLink={(verb, list) =>
              onRun(() => {
                if (!url) return;
                // The link stays in the field until it plays, so a failed one can be tried again; a field
                // edited meanwhile keeps its edit.
                const submitted = value;
                void listCommand(
                  linkAction(
                    url,
                    linkTarget(url),
                    verb,
                    videoQualityPreference?.quality ?? "auto",
                    list,
                  ),
                  list,
                  url.replace(/^https?:\/\//i, ""),
                ).then((ok) => {
                  if (ok) onClearDraftIfSame(submitted);
                });
                onBlurInput();
              })
            }
            onHome={(action) =>
              onRun(() => {
                action();
                onClearDraft();
                onBlurInput();
              })
            }
          />
        ) : (
          <PaletteStart
            recents={recents}
            menu={menu}
            onMenu={(id) => setMenu(menu === id ? null : id)}
            onRecent={onRecent}
            onForget={onForget}
            onRun={onRun}
          />
        )}
      </CommandList>
    </Command>
  );
}

/**
 * While typing: the best match as the top row (a hero on the TV), then recent searches that match, what the house has and
 * the first of each kind, as the results page orders them, and See all results last, with the kinds that have more. Nothing moves once shown (useSearchGroups).
 */
function Typed({
  text,
  link,
  scope,
  labels,
  recents,
  connected,
  selected,
  moved,
  rowKeys,
  onSelectRow,
  onRun,
  onPlayed,
  onSearch,
  onRecent,
  onOpen,
  onPlayStation,
  onLink,
  onHome,
}: {
  text: string;
  link: boolean;
  scope: SearchScope;
  labels: string[];
  recents: string[];
  connected: boolean;
  selected: string;
  /** Whether the keys or the pointer moved the selection since the last edit. */
  moved: boolean;
  rowKeys: RefObject<RowKeys | null>;
  onSelectRow: (value: string) => void;
  onRun: (run: () => void) => void;
  /** A search whose result was played, to come back to. */
  onPlayed: (query: string) => void;
  onSearch: () => void;
  onRecent: (query: string) => void;
  onOpen: (href: string) => void;
  onPlayStation: (station: RadioStation) => void;
  onLink: (verb: LinkVerb, list: { title?: string; count?: number }) => void;
  onHome: (run: () => void) => void;
}) {
  const remote = usePaletteHits(link ? "" : text, scope, moved);
  const tv = isTvPresentation();
  const { top } = remote;
  // The row whose menu is open, for this query.
  const [menu, setMenu] = useState<{ query: string; id: string } | null>(null);
  const opened = menu?.query === remote.query ? menu.id : null;
  const rowOf = (value: string): SearchHit | undefined =>
    value.startsWith("top:")
      ? top
      : remote.hits.find((hit) => value === `hit:${hit.id}` || value.startsWith(`menu:${hit.id}:`));
  const queueOf = (hit?: SearchHit) =>
    hit?.actions.find(
      (action) => action.label.startsWith("Queue") && action.run && !action.disabled,
    );
  const keys: RowKeys = {
    // Shift+Enter on a result only ever queues; where there is nothing to queue it does nothing.
    queue: (value) => {
      const hit = rowOf(value);
      const runQueue = queueOf(hit)?.run;
      if (runQueue) onRun(runQueue);
      return !!hit;
    },
    menu: (value, open) => {
      const hit = rowOf(value);
      if (!hit || !rowMenu(hit).length || open === (opened === hit.id)) return false;
      setMenu(open ? { query: remote.query, id: hit.id } : null);
      if (!open) onSelectRow(hit === top && tv ? "top:more" : `hit:${hit.id}`);
      return true;
    },
    hint: (value) => {
      if (value === "query" || value === none) return { enter: "See all", menu: false };
      const hit = rowOf(value);
      if (!hit || value.startsWith("menu:")) return;
      return {
        enter: hit.primary.label,
        queue: queueOf(hit)?.label,
        menu: rowMenu(hit).length > 0,
      };
    },
  };
  // The field's keys reach the rows that show: a render React sets aside never publishes its own.
  useLayoutEffect(() => {
    rowKeys.current = keys;
    return () => {
      rowKeys.current = null;
    };
  });
  // Playing a hit makes its query a recent search, once its words are whole ones in the hit: "khruan" finds the band too.
  const relevance = useMemo(() => searchRelevance(remote.query), [remote.query]);
  const playedRef = useRef({ onPlayed, query: remote.query });
  useLayoutEffect(() => {
    playedRef.current = { onPlayed, query: remote.query };
  });
  const rememberedHits = useMemo(() => new WeakMap<SearchHit, SearchHit>(), [relevance]);
  const remembering = (hit: SearchHit): SearchHit => {
    const cached = rememberedHits.get(hit);
    if (cached) return cached;
    if (!relevance.close(hit)) {
      rememberedHits.set(hit, hit);
      return hit;
    }
    const verb = <V extends { label: string; run?: () => void }>(each: V): V => {
      const { label, run } = each;
      if (!run || !["Play", "Play all", "Resume"].includes(label)) return each;
      return {
        ...each,
        run: () => {
          playedRef.current.onPlayed(playedRef.current.query);
          run();
        },
      };
    };
    const wrapped = { ...hit, primary: verb(hit.primary), actions: hit.actions.map(verb) };
    rememberedHits.set(hit, wrapped);
    return wrapped;
  };
  const onToggleMenu = useCallback((id: string) => {
    setMenu((current) =>
      current?.query === playedRef.current.query && current.id === id
        ? null
        : { query: playedRef.current.query, id },
    );
  }, []);
  const onRunRef = useRef(onRun);
  useLayoutEffect(() => {
    onRunRef.current = onRun;
  });
  const stableOnRun = useCallback((action: () => void) => onRunRef.current(action), []);
  const found = useMemo(() => suggest(text, recents), [text, recents]);
  const openSetting = useOpenSetting();
  if (link)
    return (
      <PaletteLink
        url={text}
        connected={connected}
        onOpen={onOpen}
        onLink={onLink}
        onPlayStation={onPlayStation}
        onHome={onHome}
        onSearch={onSearch}
      />
    );
  const { devices, settings } = remote.things;
  // A device is used on the results page, where its controls have room.
  const deviceRows = devices.found.length > 0 && (
    <CommandGroup heading="Devices">
      {devices.found.map((row) => (
        <CommandItem
          key={row.device.id}
          value={`device:${row.device.id}`}
          onSelect={() => onRecent(row.device.name)}
        >
          <DeviceName {...nameOf(row)} />
        </CommandItem>
      ))}
    </CommandGroup>
  );
  const settingRows = settings.found.length > 0 && (
    <CommandGroup heading="Settings">
      {settings.found.slice(0, 3).map((setting) => (
        <CommandItem
          key={`${setting.page}:${setting.label}`}
          value={`setting:${setting.page}:${setting.label}`}
          onSelect={() => onRun(() => openSetting(setting))}
        >
          <Settings aria-hidden="true" className="size-5 text-muted-foreground" />
          <span className="grid min-w-0 flex-1">
            <span className="truncate">{setting.label}</span>
            <span className="truncate text-meta text-muted-foreground tv:text-sm">
              {metaLine("Settings", settingPlace(setting))}
            </span>
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
  const rowsOf = (group: Group) => (
    <CommandGroup key={group.id} heading={groupLabels[group.id]}>
      {group.hits.map((hit) => (
        <HitRow
          key={hit.id}
          hit={remembering(hit)}
          menu={opened === hit.id}
          onMenu={onToggleMenu}
          onRun={stableOnRun}
        />
      ))}
    </CommandGroup>
  );
  const ofTheHouse = remote.groups.filter(({ id }) => id === "shared" || id === "house");
  return (
    <>
      {devices.isNamed && deviceRows}
      {settings.isNamed && settingRows}
      {top &&
        (tv ? (
          <TopHero
            hit={remembering(top)}
            menu={opened === top.id}
            onMenu={() => onToggleMenu(top.id)}
            onRun={stableOnRun}
          />
        ) : (
          <CommandGroup>
            <HitRow
              hit={remembering(top)}
              large
              menu={opened === top.id}
              onMenu={onToggleMenu}
              onRun={stableOnRun}
            />
          </CommandGroup>
        ))}
      {/* The top row's place is kept while the sources answer, so nothing under it moves when it comes. */}
      {remote.awaitsTop && (
        <div aria-hidden="true" className="flex items-center gap-3 px-2.5 py-2 tv:px-2 tv:pb-4">
          <Skeleton className="size-14 tv:size-48" />
          <div className="grid gap-2">
            <Skeleton className="h-4 w-48 tv:h-8 tv:w-96" />
            <Skeleton className="h-3 w-32 tv:h-5 tv:w-64" />
          </div>
        </div>
      )}
      {found.length > 0 && (
        <CommandGroup heading="Recent searches" data-search-recents>
          {found.map((query) => (
            <CommandItem key={query} value={`recent:${query}`} onSelect={() => onRecent(query)}>
              <span className="truncate">{query}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      {ofTheHouse.map(rowsOf)}
      {!devices.isNamed && deviceRows}
      {remote.groups.filter((group) => !ofTheHouse.includes(group)).map(rowsOf)}
      {/* Once nothing can come above them, or they would jump away under a finger. */}
      {!settings.isNamed && remote.isComplete && settingRows}
      <CommandGroup>
        <CommandItem value="query" onSelect={onSearch}>
          <Search aria-hidden="true" className="text-muted-foreground" />
          <span className="min-w-0 truncate">See all results for “{text.trim()}”</span>
          {labels.length > 0 && (
            <span className="max-w-1/2 shrink-0 truncate text-muted-foreground">
              in {labels.join(", ")}
            </span>
          )}
          {remote.more.length > 0 && (
            <span className="min-w-0 flex-1 truncate text-right text-meta text-muted-foreground max-sm:hidden">
              More {names(remote.more)}
            </span>
          )}
        </CommandItem>
      </CommandGroup>
      <PaletteFoot asking={remote.asking} failed={remote.failed} keys={keys.hint(selected)} />
      {remote.sources}
    </>
  );
}
