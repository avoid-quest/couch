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
import { useLocation, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  Kbd,
  Spinner,
} from "@avoid.quest/ui";
import { lazyPart, LoadBoundary } from "@/components/LazyPart";
import { useDetailNavigation } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { focusPageControl, openLayer } from "@/navigation";
import { isLink, linkOf, readSearchState, searchLocation, typedRow } from "@/search-route";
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
import { searchEverywhere, usePageField, type PageField } from "@/page-field";
import { useShell } from "@/sections/shell/shell-context";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import type { RowKeys } from "./HeaderSearchPalette";
import { forgetSearch, readSearchRecents, rememberSearch } from "./search-recents";

const HeaderSearchPalette = lazyPart(() => import("./HeaderSearchPalette"));

const none = "none";
const notFetching = () => false;
const noopUnsubscribe = () => {};

/** Only transitions on idle↔busy for unsettled provider searches (ignoring settled background refreshes like Twitch). */
function useHasFetchingProviders(enabled: boolean) {
  const client = useQueryClient();
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      enabled
        ? client.getQueryCache().subscribe((event) => {
            if (
              (event.type === "updated" || event.type === "added" || event.type === "removed") &&
              event.query.queryKey[0] === "search" &&
              event.query.queryKey[1] === "providers"
            ) {
              onStoreChange();
            }
          })
        : noopUnsubscribe,
    [client, enabled],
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

// Its scroll padding keeps the selected row clear of the foot (PaletteFoot).
const paletteSurface =
  "glass absolute top-full right-0 z-30 mt-2 max-h-[min(40rem,calc(100dvh-var(--top-bar,4.75rem)-1rem))] w-[max(100%,36rem)] scroll-pb-11 overflow-y-auto p-2 **:[[cmdk-item]]:min-h-(--control-height) touch:fixed touch:inset-x-0 touch:top-(--top-bar) touch:bottom-0 touch:mt-0 touch:max-h-none touch:w-auto touch:rounded-none touch:bg-background touch:px-[calc(var(--gutter)-0.5rem)] touch:pt-4 touch:backdrop-filter-none tv:fixed tv:inset-x-0 tv:top-(--top-bar) tv:bottom-0 tv:mt-0 tv:max-h-none tv:w-auto tv:scroll-pb-16 tv:rounded-none tv:bg-background tv:px-[calc(var(--gutter)-0.5rem)] tv:py-8 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150";

/** Scrolls the selected row (and its group heading when it is first in its group) into view, as cmdk does. */
function scrollSelected(item: HTMLElement) {
  if (item.parentElement?.firstChild === item) {
    item
      .closest('[cmdk-group=""]')
      ?.querySelector('[cmdk-group-heading=""]')
      ?.scrollIntoView({ block: "nearest" });
  }
  item.scrollIntoView({ block: "nearest" });
}

/**
 * The header's search field, on every page, as a command palette. Focused, it lists the kinds to search
 * in, recent searches and what was played; typing suggests what Core holds, and what the sources find.
 * A scope becomes a token in the field (pick it, or type its name and Tab; Backspace removes it), and on the results
 * page the token is the page's kind and source, both ways. Enter on what was typed opens /search?q=…&kind=…&source=…;
 * Enter on a suggestion the keys or the pointer chose opens or plays it, and a pasted link does its first verb. An empty
 * query is Home. It is the TV's Search field
 * too, which a phone's Remote types into (Type on TV), and `/` focuses it.
 */
export function HeaderSearch(props: { className?: string }) {
  const { page, left } = usePageField();
  if (page && left === undefined) return <HereSearch {...props} page={page} />;
  return <SearchEverywhere key={page?.label} {...props} typed={left} />;
}

/** The field on a page that holds a lot: it looks there. Its tag, or Backspace while it is empty, makes it look everywhere. */
function HereSearch({
  page: { label, value: found, onChange, onEnter },
  className,
}: {
  page: PageField;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  // What the page looks for comes back by its address, a moment later: meanwhile the field keeps what is typed, and its caret.
  const [typed, setTyped] = useState<string>();
  const value = typed ?? found;
  const change = (next: string) => {
    if (typed !== undefined) setTyped(next);
    onChange(next);
  };
  return (
    <form
      role="search"
      aria-label={`Search in ${label}`}
      className={cn("min-w-0", className)}
      onSubmit={(event) => {
        event.preventDefault();
        onEnter?.();
        if (isTouch()) input.current?.blur();
      }}
    >
      <InputGroup className="glass pr-0">
        <InputGroupAddon className="shrink-0 pl-1.5">
          <SearchToken
            label={label}
            isReached={isTvPresentation()}
            onRemove={() => searchEverywhere()}
          />
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          id="media-search"
          data-remote-field="find"
          type="search"
          aria-label={`Search in ${label}`}
          placeholder="Search here"
          autoComplete="off"
          maxLength={200}
          className="h-full min-w-0 [&::-webkit-search-cancel-button]:hidden"
          value={value}
          onFocus={() => setTyped(found)}
          onBlur={() => setTyped(undefined)}
          // A link is no word of this page's: everywhere it plays.
          onChange={({ target }) =>
            isLink(target.value) ? searchEverywhere(target.value) : change(target.value)
          }
          onKeyDown={(event) => {
            const { selectionStart, form } = event.currentTarget;
            // A remote's arrows leave the text at either end, for the tag and for Clear, and go on to the page.
            const buttons = [...(form?.querySelectorAll("button") ?? [])];
            const beside =
              (event.key === "ArrowLeft" && selectionStart === 0 && buttons[0]) ||
              (event.key === "ArrowRight" &&
                value &&
                selectionStart === value.length &&
                buttons[1]);
            if (isTvPresentation() && beside) {
              event.preventDefault();
              beside.focus();
            } else if (event.key === "ArrowDown") {
              const page = document.querySelector<HTMLElement>("[data-page]");
              if (!page) return;
              event.preventDefault();
              focusPageControl(page);
            } else if (event.key === "Backspace" && !value) {
              event.preventDefault();
              searchEverywhere();
            } else if (event.key === "Escape" && !isTvPresentation()) {
              event.preventDefault();
              if (value) change("");
              else input.current?.blur();
            }
          }}
        />
        {value && <ClearField onClear={() => (change(""), input.current?.focus())} />}
      </InputGroup>
    </form>
  );
}

/** What the field is narrowed to. A press takes it away. */
function SearchToken({
  label,
  isReached = false,
  onRemove,
}: {
  label: string;
  isReached?: boolean;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      // Backspace takes it away; a remote has none, and goes to it.
      tabIndex={isReached ? 0 : -1}
      data-search-token
      aria-label={`Remove ${label}`}
      title={`Remove ${label}`}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onRemove}
      className="relative h-8 max-w-32 min-w-11 shrink-0 cursor-pointer rounded-sm after:absolute after:-inset-1.5 bg-white/17 px-2.5 text-body text-white hover:bg-white/25"
    >
      <span className="block truncate">{label}</span>
    </button>
  );
}

const ClearField = ({ onClear }: { onClear: () => void }) => (
  <InputGroupAddon align="inline-end" className="shrink-0 pr-2">
    <InputGroupButton size="icon-sm" className="size-9" aria-label="Clear search" onClick={onClear}>
      <X aria-hidden="true" />
    </InputGroupButton>
  </InputGroupAddon>
);

function SearchEverywhere({ className, typed }: { className?: string; typed?: string }) {
  const router = useRouter();
  const { pathname, searchStr } = useLocation();
  const { connected, credentials } = useSessionGate();
  const shell = useShell();
  const details = useDetailNavigation();
  const installationId = credentials?.installationId ?? "";
  const results = pathname === "/search";
  const route = results ? readSearchState(searchStr) : null;
  const routeQuery = route?.query ?? "";
  // The typed query follows the route's query (the results', else empty) until the next edit; a new scope keeps it.
  const routeKey = `${pathname}?${routeQuery}`;
  const [draft, setDraft] = useState({ route: routeKey, value: routeQuery });
  if (draft.route !== routeKey) setDraft({ route: routeKey, value: routeQuery });
  const value = draft.value;
  const text = value.trim();
  const completed = completeScope(text);
  const url = linkOf(text);
  const link = !!url;
  // The field spins only while the submitted query's sources answer.
  const busy = useHasFetchingProviders(connected && results);
  const [open, setOpen] = useState(false);
  // The palette's selected row: a pasted link's first verb, else none (Enter then opens the results). A result is selected
  // only once the keys, the pointer or the TV's focus choose it, so Enter on what was typed never plays a guess.
  const [selected, setSelected] = useState(none);
  const [ariaIds, setAriaIds] = useState<{ list?: string; active?: string }>({});
  const onIds = useCallback((next: { list?: string; active?: string }) => {
    setAriaIds((current) =>
      current.list === next.list && current.active === next.active ? current : next,
    );
  }, []);
  // Whether the keys or the pointer moved the selection since the last edit; until they do, the top row holds still.
  const moved = useRef(false);
  const rowKeys = useRef<RowKeys | null>(null);
  // A pasted list opens on Play all, a page (a channel, a series) on Open, anything else on Play.
  const first = (next: string) => typedRow(next, connected) ?? none;
  const type = (next: string) => {
    // An edit that only adds or removes spaces keeps what's chosen; any other edit hands the selection back to the top row.
    if (next.trim() !== value.trim() || !next.trim()) {
      moved.current = false;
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
  // Come from a page's own search, it goes on with what was typed there.
  useEffect(() => {
    if (typed === undefined) return;
    input.current?.focus();
    if (typed) type(typed);
  }, []);
  // The scope is the results' kind and source; elsewhere, what a source or the palette gave the field until the results carry it.
  const scope: SearchScope = route
    ? { kind: route.kind, source: route.source }
    : (shell.searchScope ?? { source: "All" });
  const rescope = (next: SearchScope) =>
    route
      ? shell.changeSearch({ ...route, kind: next.kind, source: next.source })
      : shell.setSearchScope(hasScope(next) ? next : null);
  useEffect(() => {
    if (results) shell.setSearchScope(null);
  }, [results]);
  // A source that scopes the field (Home's YouTube) opens it, on the TV too.
  useEffect(() => {
    if (shell.searchScope) HeaderSearchPalette.preload();
    if (shell.searchScope && !open && document.activeElement === input.current) show();
  }, [shell.searchScope]);
  // The palette belongs to the focused field: a page that changes under it closes it, and so does the player, which hides
  // the header without blurring the field (a played link, or a picture opening it by itself).
  useEffect(() => {
    if (pathname === "/now" || document.activeElement !== input.current) setOpen(false);
  }, [pathname]);
  const [recents, setRecents] = useState<string[]>([]);
  useEffect(() => {
    setRecents(installationId ? readSearchRecents(installationId) : []);
  }, [installationId]);
  const remember = (query: string) => {
    if (query && !isLink(query) && installationId)
      setRecents(rememberSearch(installationId, query));
  };
  const forget = (query?: string) => {
    if (installationId) setRecents(forgetSearch(installationId, query));
  };
  const search = (query: string, action: "clear" | "submit" | "enter" = "clear") => {
    if (!query && !results) {
      // OK on the TV's magnifier, which stands before the field.
      if (action === "submit") {
        input.current?.focus();
        show();
      }
      return;
    }
    const href = query
      ? searchLocation({ query, ...(isLink(query) ? { source: "All" } : scope) })
      : "/";
    remember(query);
    if (action !== "clear") {
      setOpen(false);
      // The on-screen keyboard would cover the results.
      if (isTouch()) input.current?.blur();
    }
    // Submission goes on to the results; clearing keeps focus here (on the TV too).
    if (href !== pathname + searchStr)
      void router.navigate({
        href,
        replace: results,
        ...(action !== "clear"
          ? {}
          : { state: { detailFocus: { selector: "#media-search", index: 0 } } }),
      });
    // On its own results, the search goes on to them: the closest match takes the focus, and plays only when pressed.
    else if (action !== "clear")
      document.querySelector<HTMLElement>("[data-page] [data-page-first]")?.focus();
  };
  const pick = (query: string) => {
    type(query);
    search(query, "submit");
  };
  const choose = (next: Scope, completing = false) => {
    rescope(completing && isChosen(scope, next) ? scope : chooseScope(scope, next));
    if (text && completed === next) type("");
  };
  const leave = (then: () => void) => {
    setOpen(false);
    then();
  };
  // On the results page, typing anywhere outside a control goes on with the query.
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
        "button, a, input, select, textarea, summary, [role=button], [role=link], [role=option], [contenteditable=true]",
      )
    )
      return;
    input.current?.focus();
    type(`${value}${event.key}`);
    event.preventDefault();
  });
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
  // Left and Right move between the TV's columns in the empty palette.
  const list = useRef<HTMLDivElement>(null);
  const across = (step: number) => {
    const columns = [
      ...(list.current?.querySelectorAll<HTMLElement>("[data-palette-column]") ?? []),
    ].filter((column) => column.querySelector("[cmdk-item]"));
    const items = (column?: HTMLElement) => [
      ...(column?.querySelectorAll<HTMLElement>('[cmdk-item]:not([aria-disabled="true"])') ?? []),
    ];
    const at = columns.findIndex((column) =>
      column.querySelector('[cmdk-item][aria-selected="true"]'),
    );
    const row = items(columns[at]).findIndex(
      (item) => item.getAttribute("aria-selected") === "true",
    );
    const next = items(columns[at + step]).at(Math.min(row, items(columns[at + step]).length - 1));
    const nextValue = next?.getAttribute("data-value");
    if (at < 0 || !next || !nextValue) return false;
    setSelected(nextValue);
    scrollSelected(next);
    return true;
  };
  // The chips and the TV hero's verbs are lines: Left and Right move along one, Up and Down leave it, and a line is entered
  // on its chosen chip, else its first.
  const line = (key: string) => {
    const items = [
      ...(list.current?.querySelectorAll<HTMLElement>('[cmdk-item]:not([aria-disabled="true"])') ??
        []),
    ];
    const values = items.map((item) => item.dataset.value ?? "");
    const lineOf = (itemValue?: string) =>
      ["chip:", "top:"].find((prefix) => itemValue?.startsWith(prefix));
    const enter = (itemValue?: string) => {
      const prefix = lineOf(itemValue);
      const members = items.filter(
        (item) => prefix && (item.dataset.value ?? "").startsWith(prefix),
      );
      const landing = members.find((item) => item.dataset.checked === "true") ?? members[0];
      return landing ? landing.dataset.value : itemValue;
    };
    const at = values.indexOf(selected);
    const own = lineOf(selected);
    const members = own ? values.filter((itemValue) => itemValue.startsWith(own)) : [];
    let next: string | undefined;
    if (own && (key === "ArrowLeft" || key === "ArrowRight"))
      next = members[members.indexOf(selected) + (key === "ArrowLeft" ? -1 : 1)] ?? selected;
    else if (own && key === "ArrowDown")
      next =
        enter(values.slice(at + 1).find((itemValue) => !itemValue.startsWith(own))) ?? selected;
    else if (own && key === "ArrowUp")
      next =
        enter(values.slice(0, at).findLast((itemValue) => !itemValue.startsWith(own))) ?? selected;
    else if (key === "ArrowUp" && lineOf(values[at - 1])) next = enter(values[at - 1]);
    else if (key === "ArrowDown" && lineOf(values[at + 1])) next = enter(values[at + 1]);
    if (!next) return false;
    setSelected(next);
    const nextItem = items.find((item) => item.dataset.value === next);
    if (nextItem) scrollSelected(nextItem);
    return true;
  };
  // Moves selection one row down or up in the mounted palette list (matches cmdk's non-looping navigation).
  const stepSelection = (delta: 1 | -1) => {
    const items = [
      ...(list.current?.querySelectorAll<HTMLElement>('[cmdk-item]:not([aria-disabled="true"])') ??
        []),
    ];
    if (!items.length) return;
    const at = items.findIndex((item) => item.getAttribute("aria-selected") === "true");
    const next = items[at + delta];
    const nextValue = next?.getAttribute("data-value");
    if (!next || !nextValue) return;
    setSelected(nextValue);
    scrollSelected(next);
  };
  // A link plays as itself, outside any scope.
  const labels = link ? [] : scopeLabels(scope);
  const tokens = useId();
  return (
    <form
      role="search"
      aria-label="Search"
      aria-busy={busy}
      data-search-open={open || undefined}
      data-search-filled={!!(value || labels.length) || undefined}
      className={cn("flex min-w-0 items-center gap-1", className)}
      onPointerEnter={HeaderSearchPalette.preload}
      onSubmit={(event) => {
        event.preventDefault();
        if (!composing.current)
          search(
            text,
            "submitter" in event.nativeEvent && event.nativeEvent.submitter ? "submit" : "enter",
          );
      }}
      onFocus={(event) => {
        HeaderSearchPalette.preload();
        if (event.nativeEvent.target === input.current && !open && !isTvPresentation()) show();
      }}
      onBlur={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        ))
          setOpen(false);
      }}
    >
      <div className="relative min-w-0 flex-1">
        <InputGroup className="glass pr-0">
          <InputGroupAddon className="min-w-0 shrink pl-3.5 has-[[data-search-token]]:pl-1.5">
            {busy ? (
              <Spinner aria-hidden="true" className="size-5" />
            ) : (
              !value && !labels.length && <Search aria-hidden="true" className="size-5 shrink-0" />
            )}
            {/* The scope's tokens: a press removes one (the keyboard's Backspace, the TV's own row in the palette). */}
            <div
              data-search-tokens
              className="flex min-w-0 items-center gap-2 overflow-x-auto [scrollbar-width:none] empty:hidden"
            >
              {labels.map((label) => (
                <SearchToken
                  key={label}
                  label={label}
                  onRemove={() => {
                    rescope(
                      label === scope.source
                        ? { kind: scope.kind, source: "All" }
                        : { source: scope.source },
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
            // The field keeps the focus after a choice, so a press opens the palette again.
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
              // While an IME composes, its keys finish the text: Enter (Shift+Enter too) never submits or queues.
              if (
                event.nativeEvent.isComposing ||
                composing.current ||
                event.nativeEvent.keyCode === 229
              ) {
                if (event.key === "Enter") event.preventDefault();
                return;
              }
              // The keys take the palette's selection back from the pointer (index.css: cmdk).
              list.current?.removeAttribute("data-pointer");
              const plain = !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
              if (event.key.startsWith("Arrow")) moved.current = true;
              const rows = open && text && !link ? rowKeys.current : null;
              const atEnd = event.currentTarget.selectionStart === value.length;
              // The TV hero's Left and Right move along its verbs; its menu is its "…".
              const onHero = selected.startsWith("top:");
              if (
                (rows &&
                  ((event.key === "Enter" && event.shiftKey && rows.queue(selected)) ||
                    (plain &&
                      event.key === "ArrowRight" &&
                      atEnd &&
                      !onHero &&
                      rows.menu(selected, true)) ||
                    (plain &&
                      ((event.key === "ArrowLeft" && !onHero) || event.key === "Escape") &&
                      rows.menu(selected, false)))) ||
                (open && !link && plain && event.key.startsWith("Arrow") && line(event.key))
              ) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              // Keep modified arrow shortcuts for native text selection and caret moves.
              if (!plain && event.key.startsWith("Arrow")) {
                event.stopPropagation();
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                // Closed, Enter submits without the Search button, as Type on TV does; the TV's OK opens the palette instead.
                // Open, it does the selected row, or submits while none is (or while suggestions are still loading).
                if (!open) {
                  if (isTvPresentation()) show();
                  else event.currentTarget.form?.requestSubmit();
                } else if (selected !== none) {
                  const chosen = list.current?.querySelector<HTMLElement>(
                    '[cmdk-item][aria-selected="true"]',
                  );
                  if (chosen) chosen.click();
                  else event.currentTarget.form?.requestSubmit();
                } else {
                  event.currentTarget.form?.requestSubmit();
                }
              } else if (open && plain && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                stepSelection(event.key === "ArrowDown" ? 1 : -1);
              }
              // Off the TV, Esc clears the open palette's field, then closes it and leaves; a closed palette's field (after a
              // search) it just leaves. The TV's Back closes the palette, then stays Back.
              else if (event.key === "Escape") {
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
              }
              // Tab turns a scope's name into its token; Backspace in an empty field takes the last token away.
              else if (event.key === "Tab" && plain && open && !link && completed) {
                event.preventDefault();
                choose(completed, true);
              } else if (event.key === "Backspace" && !value && hasScope(scope)) {
                event.preventDefault();
                rescope(dropScope(scope));
              }
              // A recent search goes with Delete, which has no text to take here.
              else if (event.key === "Delete" && open && !value && selected.startsWith("recent:")) {
                event.preventDefault();
                forget(selected.slice("recent:".length));
              }
              // The field keeps Home and End for its text.
              else if (event.key === "Home" || event.key === "End") event.stopPropagation();
              else if (
                open &&
                !value &&
                plain &&
                isTvPresentation() &&
                (event.key === "ArrowLeft" || event.key === "ArrowRight")
              ) {
                if (across(event.key === "ArrowLeft" ? -1 : 1)) event.preventDefault();
              }
              // Closed, Down goes on to the page, as it does from the header's tabs.
              else if (event.key === "ArrowDown" && plain && !open) {
                const page = document.querySelector<HTMLElement>("[data-page]");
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
              className="hidden pr-3 pointer-fine:flex touch:hidden group-has-[input:focus]/input-group:invisible tv:hidden"
            >
              <Kbd aria-hidden="true">/</Kbd>
            </InputGroupAddon>
          )}
          {(value || labels.length > 0) && <ClearField onClear={clear} />}
        </InputGroup>
        {/* On a desktop, the field's own list: under it, its width and its left edge, on the menus' ground. On a phone and
          the TV, the whole screen under the header. A press keeps the field focused (a tap or a Safari click would blur
          it first and take the list away). */}
        {open && (
          <LoadBoundary
            title="Suggestions didn't load"
            fallback={
              <div
                aria-hidden="true"
                onPointerDown={(event) => event.preventDefault()}
                className={cn(paletteSurface, "hidden touch:block tv:block")}
              />
            }
            wrapError={(content) => (
              <div onPointerDown={(event) => event.preventDefault()} className={paletteSurface}>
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
              onPlayStation={(station) => leave(() => void shell.enqueueRadio(station, true))}
              onClearDraftIfSame={(submitted) =>
                setDraft((current) =>
                  current.value === submitted ? { ...current, value: "" } : current,
                )
              }
              onClearDraft={() => setDraft((current) => ({ ...current, value: "" }))}
              onBlurInput={() => input.current?.blur()}
            />
          </LoadBoundary>
        )}
      </div>
      {/* A phone has no Esc: Cancel closes the open palette. */}
      {open && (
        <Button
          type="button"
          variant="ghost"
          className="hidden shrink-0 px-1 touch:inline-flex tv:hidden"
          onPointerDown={(event) => event.preventDefault()}
          onClick={close}
        >
          Cancel
        </Button>
      )}
    </form>
  );
}

/**
 * The field itself: a combobox over the palette's rows while it is open, and a plain field while closed so a remote's
 * arrows leave it. The focus stays here; the palette's selected row is its active descendant.
 */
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
      role="combobox"
      aria-expanded={open}
      aria-autocomplete="list"
      aria-controls={open ? ariaIds.list : undefined}
      aria-activedescendant={open ? ariaIds.active : undefined}
      {...props}
    />
  );
}
