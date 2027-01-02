import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Kbd,
  Spinner,
  lazyPart,
} from "@avoid.quest/ui";
import { matchQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useRouter } from "@tanstack/react-router";
import { Search } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";

import { LoadBoundary } from "@/components/LoadBoundary";
import { useDetailNavigation } from "@/detail-navigation";
import { ignore } from "@/ignore";
import { cn } from "@/lib/utils";
import { focusPageControl, openLayer } from "@/navigation";
import { usePageField } from "@/page-field";
import {
  isLink,
  linkOf,
  readSearchState,
  searchLocation,
  typedRow,
} from "@/search-route";
import {
  chooseScope,
  completeScope,
  dropScope,
  hasScope,
  isChosen,
  scopeLabels,
  type Scope,
  type SearchScope,
} from "@/search-scope";
import { useShell } from "@/sections/shell/shell-context";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { useStateFor } from "@/state-for";

import type { RowKeys } from "./HeaderSearchPalette";
import { HereSearch } from "./HereSearch";
import {
  forgetSearch,
  readSearchRecents,
  rememberSearch,
} from "./search-recents";
import { ClearField, SearchToken } from "./SearchFieldParts";

const HeaderSearchPalette = lazyPart(() => import("./HeaderSearchPalette"));

const none = "none";
const notFetching = () => false;

function useHasFetchingProviders(enabled: boolean) {
  const client = useQueryClient();
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      enabled
        ? client.getQueryCache().subscribe((event) => {
            if (
              (event.type === "updated" ||
                event.type === "added" ||
                event.type === "removed") &&
              matchQuery({ queryKey: ["search", "providers"] }, event.query)
            ) {
              onStoreChange();
            }
          })
        : ignore,
    [client, enabled]
  );
  const getSnapshot = useCallback(() => {
    if (!enabled) return false;
    for (const query of client.getQueryCache().getAll()) {
      if (
        query.queryKey[0] === "search" &&
        query.queryKey[1] === "providers" &&
        query.state.fetchStatus === "fetching" &&
        query.state.status !== "success"
      ) {
        return true;
      }
    }
    return false;
  }, [client, enabled]);
  return useSyncExternalStore(subscribe, getSnapshot, notFetching);
}

const paletteSurface =
  "glass absolute top-full right-0 z-30 mt-2 max-h-[min(40rem,calc(100dvh-var(--top-bar,4.75rem)-1rem))] w-[max(100%,36rem)] scroll-pb-11 overflow-y-auto p-2 **:[[cmdk-item]]:min-h-(--control-height) touch:fixed touch:inset-x-0 touch:top-(--top-bar) touch:bottom-0 touch:mt-0 touch:max-h-none touch:w-auto touch:rounded-none touch:bg-background touch:px-[calc(var(--gutter)-0.5rem)] touch:pt-4 touch:backdrop-filter-none tv:fixed tv:inset-x-0 tv:top-(--top-bar) tv:bottom-0 tv:mt-0 tv:max-h-none tv:w-auto tv:scroll-pb-16 tv:rounded-none tv:bg-background tv:px-[calc(var(--gutter)-0.5rem)] tv:py-8 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150";

function scrollSelected(item: HTMLElement) {
  if (item.parentElement?.firstChild === item) {
    item
      .closest('[cmdk-group=""]')
      ?.querySelector('[cmdk-group-heading=""]')
      ?.scrollIntoView({ block: "nearest" });
  }
  item.scrollIntoView({ block: "nearest" });
}

const itemsOf = (column?: HTMLElement) => [
  ...(column?.querySelectorAll<HTMLElement>(
    '[cmdk-item]:not([aria-disabled="true"])'
  ) ?? []),
];

const lineOf = (itemValue?: string) =>
  ["chip:", "top:"].find((prefix) => itemValue?.startsWith(prefix));

function PaletteInput({
  open,
  ariaIds,
  ref,
  ...props
}: ComponentProps<typeof InputGroupInput> & {
  open: boolean;
  ariaIds: { list?: string; active?: string };
}) {
  return (
    <InputGroupInput
      ref={ref}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A select can't be typed into.
      role="combobox"
      aria-expanded={open}
      aria-autocomplete="list"
      aria-controls={open ? ariaIds.list : undefined}
      aria-activedescendant={open ? ariaIds.active : undefined}
      {...props}
    />
  );
}

function SearchEverywhere({
  className,
  typed,
}: {
  className?: string;
  typed?: string;
}) {
  const router = useRouter();
  const { pathname, searchStr } = useLocation();
  const { connected, credentials } = useSessionGate();
  const shell = useShell();
  const { searchScope } = shell;
  const details = useDetailNavigation();
  const installationId = credentials?.installationId ?? "";
  const results = pathname === "/search";
  const route = results ? readSearchState(searchStr) : null;
  const routeQuery = route?.query ?? "";
  const routeKey = `${pathname}?${routeQuery}`;
  const first = (next: string) => typedRow(next, connected) ?? none;
  const [draft, setDraft] = useState({
    route: routeKey,
    value: typed || routeQuery,
  });
  if (draft.route !== routeKey)
    setDraft({ route: routeKey, value: routeQuery });
  const value = draft.value;
  const text = value.trim();
  const completed = completeScope(text);
  const url = linkOf(text);
  const link = !!url;
  const busy = useHasFetchingProviders(connected && results);
  const [open, setOpen] = useState(!!typed);
  const [selected, setSelected] = useState(() => (typed ? first(typed) : none));
  const [ariaIds, setAriaIds] = useState<{ list?: string; active?: string }>(
    {}
  );
  const onIds = useCallback((next: { list?: string; active?: string }) => {
    setAriaIds((current) =>
      current.list === next.list && current.active === next.active
        ? current
        : next
    );
  }, []);
  const [moved, setMoved] = useState(false);
  const rowKeys = useRef<RowKeys | null>(null);
  const type = (next: string) => {
    if (next.trim() !== value.trim() || !next.trim()) {
      setMoved(false);
      setSelected(first(next));
    }
    setDraft((current) => ({ ...current, value: next }));
    HeaderSearchPalette.preload();
    setOpen(true);
  };
  const show = () => {
    HeaderSearchPalette.preload();
    setSelected(first(value));
    setOpen(true);
  };
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes from a page's own field to the one for everything.
  useEffect(() => {
    if (typed !== undefined) input.current?.focus();
  }, [typed]);
  const scope: SearchScope = route
    ? { kind: route.kind, source: route.source }
    : (searchScope ?? { source: "All" });
  const rescope = (next: SearchScope) =>
    route
      ? shell.changeSearch({ ...route, kind: next.kind, source: next.source })
      : shell.setSearchScope(hasScope(next) ? next : null);
  const showForScope = useEffectEvent(() => {
    if (!open && document.activeElement === input.current) show();
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Another page chooses where to search, and the field may have the focus already.
  useEffect(() => {
    if (!searchScope) return;
    HeaderSearchPalette.preload();
    showForScope();
  }, [searchScope]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Suggestions stay over the next page only while the field has the focus, which the document knows.
  useEffect(() => {
    if (pathname === "/now" || document.activeElement !== input.current)
      setOpen(false);
  }, [pathname]);
  const [recents, setRecents] = useStateFor(installationId, () =>
    installationId ? readSearchRecents(installationId) : []
  );
  const remember = (query: string) => {
    if (query && !isLink(query) && installationId)
      setRecents(rememberSearch(installationId, query));
  };
  const forget = (query?: string) => {
    if (installationId) setRecents(forgetSearch(installationId, query));
  };
  const search = (
    query: string,
    action: "clear" | "submit" | "enter" = "clear"
  ) => {
    if (!query && !results) {
      if (action === "submit") {
        input.current?.focus();
        show();
      }
      return;
    }
    const href = query
      ? searchLocation({
          query,
          ...(isLink(query) ? { source: "All" } : scope),
        })
      : "/";
    remember(query);
    if (action !== "clear") {
      setOpen(false);
      if (isTouch()) input.current?.blur();
    }
    if (href !== pathname + searchStr)
      void router.navigate({
        href,
        replace: results,
        ...(action !== "clear"
          ? {}
          : {
              state: { detailFocus: { selector: "#media-search", index: 0 } },
            }),
      });
    else if (action !== "clear")
      document
        .querySelector<HTMLElement>("[data-page] [data-page-first]")
        ?.focus();
  };
  const pick = (query: string) => {
    type(query);
    search(query, "submit");
  };
  const choose = (next: Scope, completing = false) => {
    rescope(
      completing && isChosen(scope, next) ? scope : chooseScope(scope, next)
    );
    if (text && completed === next) type("");
  };
  const leave = (then: () => void) => {
    setOpen(false);
    then();
  };
  const typeToSearch = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.key.length !== 1 ||
      event.key === " " ||
      document.querySelector(openLayer)
    )
      return;
    if (
      !(event.target instanceof HTMLElement) ||
      event.target.closest(
        "button, a, input, select, textarea, summary, [role=button], [role=link], [role=option], [contenteditable=true]"
      )
    )
      return;
    input.current?.focus();
    type(`${value}${event.key}`);
    event.preventDefault();
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What somebody types on the page of results goes to the field.
  useEffect(() => {
    if (!results) return;
    const onKeyDown = (event: KeyboardEvent) => typeToSearch(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [results]);
  const clear = () => {
    type("");
    shell.setSearchScope(null);
    search("");
    input.current?.focus();
  };
  const close = () => {
    setOpen(false);
    input.current?.blur();
  };
  const list = useRef<HTMLDivElement>(null);
  const across = (step: number) => {
    const columns = [
      ...(list.current?.querySelectorAll<HTMLElement>(
        "[data-palette-column]"
      ) ?? []),
    ].filter((column) => column.querySelector("[cmdk-item]"));
    const at = columns.findIndex((column) =>
      column.querySelector('[cmdk-item][aria-selected="true"]')
    );
    const row = itemsOf(columns[at]).findIndex(
      (item) => item.getAttribute("aria-selected") === "true"
    );
    const next = itemsOf(columns[at + step]).at(
      Math.min(row, itemsOf(columns[at + step]).length - 1)
    );
    const nextValue = next?.getAttribute("data-value");
    if (at < 0 || !next || !nextValue) return false;
    setSelected(nextValue);
    scrollSelected(next);
    return true;
  };
  const line = (key: string) => {
    const items = [
      ...(list.current?.querySelectorAll<HTMLElement>(
        '[cmdk-item]:not([aria-disabled="true"])'
      ) ?? []),
    ];
    const values = items.map((item) => item.dataset.value ?? "");
    const enter = (itemValue?: string) => {
      const prefix = lineOf(itemValue);
      const members = items.filter(
        (item) => prefix && (item.dataset.value ?? "").startsWith(prefix)
      );
      const landing =
        members.find((item) => item.dataset.checked === "true") ?? members[0];
      return landing ? landing.dataset.value : itemValue;
    };
    const at = values.indexOf(selected);
    const own = lineOf(selected);
    const members = own
      ? values.filter((itemValue) => itemValue.startsWith(own))
      : [];
    let next: string | undefined;
    if (own && (key === "ArrowLeft" || key === "ArrowRight"))
      next =
        members[members.indexOf(selected) + (key === "ArrowLeft" ? -1 : 1)] ??
        selected;
    else if (own && key === "ArrowDown")
      next =
        enter(
          values.slice(at + 1).find((itemValue) => !itemValue.startsWith(own))
        ) ?? selected;
    else if (own && key === "ArrowUp")
      next =
        enter(
          values
            .slice(0, at)
            .findLast((itemValue) => !itemValue.startsWith(own))
        ) ?? selected;
    else if (key === "ArrowUp" && lineOf(values[at - 1]))
      next = enter(values[at - 1]);
    else if (key === "ArrowDown" && lineOf(values[at + 1]))
      next = enter(values[at + 1]);
    if (!next) return false;
    setSelected(next);
    const nextItem = items.find((item) => item.dataset.value === next);
    if (nextItem) scrollSelected(nextItem);
    return true;
  };
  const stepSelection = (delta: 1 | -1) => {
    const items = [
      ...(list.current?.querySelectorAll<HTMLElement>(
        '[cmdk-item]:not([aria-disabled="true"])'
      ) ?? []),
    ];
    if (!items.length) return;
    const at = items.findIndex(
      (item) => item.getAttribute("aria-selected") === "true"
    );
    const next = items[at + delta];
    const nextValue = next?.getAttribute("data-value");
    if (!next || !nextValue) return;
    setSelected(nextValue);
    scrollSelected(next);
  };
  const labels = link ? [] : scopeLabels(scope);
  const tokens = useId();
  return (
    <search
      aria-label="Search"
      aria-busy={busy}
      data-search-open={open || undefined}
      data-search-filled={!!(value || labels.length) || undefined}
      className={cn("min-w-0", className)}
      onPointerEnter={HeaderSearchPalette.preload}
      onFocus={(event) => {
        HeaderSearchPalette.preload();
        if (
          event.nativeEvent.target === input.current &&
          !open &&
          !isTvPresentation()
        )
          show();
      }}
      onBlur={(event) => {
        if (!(
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ))
          setOpen(false);
      }}
    >
      <form
        className="flex min-w-0 items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current)
            search(
              text,
              "submitter" in event.nativeEvent && event.nativeEvent.submitter
                ? "submit"
                : "enter"
            );
        }}
      >
        <div className="relative min-w-0 flex-1">
          <InputGroup className="glass pr-0">
            <InputGroupAddon className="min-w-0 shrink pl-3.5 has-[[data-search-token]]:pl-1.5">
              {busy ? (
                <Spinner aria-hidden="true" className="size-5" />
              ) : (
                !value &&
                !labels.length && (
                  <Search aria-hidden="true" className="size-5 shrink-0" />
                )
              )}
              <div
                data-search-tokens
                className="flex min-w-0 [scrollbar-width:none] items-center gap-2 overflow-x-auto empty:hidden"
              >
                {labels.map((label) => (
                  <SearchToken
                    key={label}
                    label={label}
                    onRemove={() => {
                      rescope(
                        label === scope.source
                          ? { kind: scope.kind, source: "All" }
                          : { source: scope.source }
                      );
                      input.current?.focus();
                    }}
                  />
                ))}
              </div>
            </InputGroupAddon>
            <span id={tokens} hidden>
              {labels.length ? `In ${labels.join(", ")}` : ""}
            </span>
            <PaletteInput
              ref={input}
              open={open}
              ariaIds={ariaIds}
              id="media-search"
              data-remote-field="find"
              type="search"
              aria-label="Search or paste a link"
              aria-describedby={labels.length ? tokens : undefined}
              placeholder="Search"
              maxLength={4096}
              autoComplete="off"
              className="h-full min-w-16 [&::-webkit-search-cancel-button]:hidden"
              value={value}
              onChange={(event) => type(event.target.value)}
              onClick={() => {
                if (!open) show();
              }}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={(event) => {
                composing.current = false;
                type(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (
                  event.nativeEvent.isComposing ||
                  composing.current ||
                  // oxlint-disable-next-line typescript/no-deprecated -- Safari says only so that the key belongs to a word still being put together.
                  event.nativeEvent.keyCode === 229
                ) {
                  if (event.key === "Enter") event.preventDefault();
                  return;
                }
                list.current?.removeAttribute("data-pointer");
                const plain =
                  !event.shiftKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.altKey;
                if (event.key.startsWith("Arrow")) setMoved(true);
                const rows = open && text && !link ? rowKeys.current : null;
                const atEnd =
                  event.currentTarget.selectionStart === value.length;
                const onHero = selected.startsWith("top:");
                if (
                  (rows &&
                    ((event.key === "Enter" &&
                      event.shiftKey &&
                      rows.queue(selected)) ||
                      (plain &&
                        event.key === "ArrowRight" &&
                        atEnd &&
                        !onHero &&
                        rows.menu(selected, true)) ||
                      (plain &&
                        ((event.key === "ArrowLeft" && !onHero) ||
                          event.key === "Escape") &&
                        rows.menu(selected, false)))) ||
                  (open &&
                    !link &&
                    plain &&
                    event.key.startsWith("Arrow") &&
                    line(event.key))
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                if (!plain && event.key.startsWith("Arrow")) {
                  event.stopPropagation();
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!open) {
                    if (isTvPresentation()) show();
                    else event.currentTarget.form?.requestSubmit();
                  } else if (selected !== none) {
                    const chosen = list.current?.querySelector<HTMLElement>(
                      '[cmdk-item][aria-selected="true"]'
                    );
                    if (chosen) chosen.click();
                    else event.currentTarget.form?.requestSubmit();
                  } else {
                    event.currentTarget.form?.requestSubmit();
                  }
                } else if (
                  open &&
                  plain &&
                  (event.key === "ArrowDown" || event.key === "ArrowUp")
                ) {
                  event.preventDefault();
                  stepSelection(event.key === "ArrowDown" ? 1 : -1);
                } else if (event.key === "Escape") {
                  if (!isTvPresentation()) {
                    event.preventDefault();
                    if (open && value) clear();
                    else {
                      if (!results) shell.setSearchScope(null);
                      close();
                    }
                  } else if (open) {
                    event.preventDefault();
                    setOpen(false);
                  }
                } else if (
                  event.key === "Tab" &&
                  plain &&
                  open &&
                  !link &&
                  completed
                ) {
                  event.preventDefault();
                  choose(completed, true);
                } else if (
                  event.key === "Backspace" &&
                  !value &&
                  hasScope(scope)
                ) {
                  event.preventDefault();
                  rescope(dropScope(scope));
                } else if (
                  event.key === "Delete" &&
                  open &&
                  !value &&
                  selected.startsWith("recent:")
                ) {
                  event.preventDefault();
                  forget(selected.slice("recent:".length));
                } else if (event.key === "Home" || event.key === "End")
                  event.stopPropagation();
                else if (
                  open &&
                  !value &&
                  plain &&
                  isTvPresentation() &&
                  (event.key === "ArrowLeft" || event.key === "ArrowRight")
                ) {
                  if (across(event.key === "ArrowLeft" ? -1 : 1))
                    event.preventDefault();
                } else if (event.key === "ArrowDown" && plain && !open) {
                  const page =
                    document.querySelector<HTMLElement>("[data-page]");
                  if (page) {
                    event.preventDefault();
                    focusPageControl(page);
                  }
                }
              }}
            />
            {!value && !labels.length && (
              <InputGroupAddon
                align="inline-end"
                className="touch:hidden tv:hidden hidden pr-3 group-has-[input:focus]/input-group:invisible pointer-fine:flex"
              >
                <Kbd aria-hidden="true">/</Kbd>
              </InputGroupAddon>
            )}
            {(value || labels.length > 0) && <ClearField onClear={clear} />}
          </InputGroup>
          {open && (
            <LoadBoundary
              title="Suggestions didn't load"
              fallback={
                <div
                  aria-hidden="true"
                  onPointerDown={(event) => event.preventDefault()}
                  className={cn(paletteSurface, "touch:block tv:block hidden")}
                />
              }
              renderError={(content) => (
                <div
                  onPointerDown={(event) => event.preventDefault()}
                  className={paletteSurface}
                >
                  {content}
                </div>
              )}
            >
              <HeaderSearchPalette
                value={value}
                text={text}
                url={url}
                link={link}
                scope={scope}
                labels={labels}
                completed={completed}
                recents={recents}
                connected={connected}
                selected={selected}
                moved={moved}
                onMoved={() => setMoved(true)}
                rowKeys={rowKeys}
                listRef={list}
                surfaceClassName={paletteSurface}
                onSelectRow={setSelected}
                onIds={onIds}
                onRescope={rescope}
                onChoose={(item) => choose(item)}
                onRun={leave}
                onPlayed={remember}
                onSearch={() => search(text, "enter")}
                onRecent={pick}
                onForget={forget}
                onOpen={(href) => leave(() => details.open(href))}
                onPlayStation={(station) =>
                  leave(() => void shell.enqueueRadio(station, true))
                }
                onClearDraftIfSame={(submitted) =>
                  setDraft((current) =>
                    current.value === submitted
                      ? { ...current, value: "" }
                      : current
                  )
                }
                onClearDraft={() =>
                  setDraft((current) => ({ ...current, value: "" }))
                }
                onBlurInput={() => input.current?.blur()}
              />
            </LoadBoundary>
          )}
        </div>
        {open && (
          <Button
            type="button"
            variant="ghost"
            className="touch:inline-flex tv:hidden hidden shrink-0 px-1"
            onPointerDown={(event) => event.preventDefault()}
            onClick={close}
          >
            Cancel
          </Button>
        )}
      </form>
    </search>
  );
}

export function HeaderSearch(props: { className?: string }) {
  const { page, left } = usePageField();
  if (page && left === undefined) return <HereSearch {...props} page={page} />;
  return <SearchEverywhere key={page?.label} {...props} typed={left} />;
}
