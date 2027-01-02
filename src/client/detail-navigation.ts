import {
  defaultStringifySearch,
  useLocation,
  useRouter,
  useSearch,
  type ParsedLocation,
} from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type MouseEvent,
} from "react";

import { detailFrom, readFrom, sectionForPath } from "../shared/page-paths";
import type { QueueEntry } from "../shared/protocol";
import { providerForUrl, type ProviderItem } from "../shared/providers";
import { focusPageControl } from "./navigation";
import { isTvPresentation } from "./session/presentation";

type FocusTarget = { selector: string; index: number };
type PageOpener = { href: string; index: number };
declare module "@tanstack/react-router" {
  interface HistoryState {
    detailFocus?: FocusTarget;
    pageOpener?: PageOpener;
    playerInfo?: boolean;
    setting?: { label: string; advanced?: true };
    scrollKey?: string;
    savedLength?: number;
  }
}

const itemKinds = ["history", "saved", "radio", "queue"] as const;
export type ItemKind = (typeof itemKinds)[number];

export const itemLocation = (kind: ItemKind, id: string) =>
  `/item${defaultStringifySearch({ kind, id })}`;
export function readItemSearch(search: Record<string, unknown>): {
  kind?: ItemKind;
  id?: string;
  from?: string;
} {
  const kind = itemKinds.find((known) => known === search.kind);
  const from = readFrom(search.from);
  return {
    ...(kind &&
    typeof search.id === "string" &&
    search.id.trim() &&
    search.id.length <= 2048
      ? { kind, id: search.id }
      : {}),
    ...(from ? { from } : {}),
  };
}

export const collectionLocation = (
  item: Pick<ProviderItem, "provider" | "url" | "collection">,
  search: {
    cursors?: string[];
    page?: number;
    filter?: string;
    part?: string;
  } = {}
) =>
  `/collection${defaultStringifySearch({
    provider: item.provider,
    url: item.url,
    ...(item.collection ? { context: item.collection } : {}),
    ...(search.cursors?.length ? { cursors: search.cursors } : {}),
    ...(search.page && search.page > 1 ? { page: search.page } : {}),
    ...(search.filter ? { filter: search.filter } : {}),
    ...(search.part ? { part: search.part } : {}),
  })}`;

export const useOwnSearch = <T>(read: (search: Record<string, unknown>) => T) =>
  read(useSearch({ strict: false }));

export function keepSection(href: string, section: string | undefined) {
  const from = detailFrom(section);
  return from &&
    /^\/(?:item|collection)\?/u.test(href) &&
    !/[?&]from=/u.test(href)
    ? `${href}&from=${from}`
    : href;
}

export const detailHref = (href: string) =>
  typeof location === "undefined"
    ? href
    : keepSection(href, sectionForPath(location.pathname, location.search));

export const plainClick =
  (press: (event: MouseEvent<HTMLElement>) => void) =>
  (event: MouseEvent<HTMLElement>) => {
    if (
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    press(event);
  };

export function queueItemLocation(
  entry: Pick<QueueEntry, "id" | "source" | "collection">
) {
  const url = entry.source.replace(/^web:/u, ""),
    provider = providerForUrl(url);
  return entry.source.startsWith("radio:")
    ? itemLocation("radio", entry.source.slice(6))
    : provider
      ? collectionLocation({ provider, url, collection: entry.collection })
      : itemLocation("queue", entry.id);
}

function opener(asked?: string): FocusTarget | undefined {
  const active = document.activeElement;
  if (asked) return { selector: asked, index: 0 };
  if (!(active instanceof HTMLElement) || active === document.body) return;
  const label = active.getAttribute("aria-label");
  const id = active.id.startsWith("base-ui-") ? "" : active.id;
  const href = active.getAttribute("href");
  const own = id
    ? `#${CSS.escape(id)}`
    : label
      ? `${active.tagName.toLowerCase()}[aria-label="${CSS.escape(label)}"]`
      : href
        ? `a[href="${CSS.escape(href)}"]`
        : undefined;
  if (!own) return;
  const page = active.closest<HTMLElement>("[data-page]")?.dataset.page;
  const scope = page
    ? `[data-page="${CSS.escape(page)}"]`
    : active.closest("[data-now-playing]")
      ? "[data-now-playing]"
      : "";
  const selector = scope ? `${scope} ${own}` : own;
  return {
    selector,
    index: [...document.querySelectorAll(selector)].indexOf(active),
  };
}

export const scrollKey = ({
  href,
  state,
}: Pick<ParsedLocation, "href" | "state">) =>
  state.scrollKey ?? state.__TSR_key ?? href;

export function restoreDetailFocus(target?: FocusTarget) {
  const element =
    target &&
    document.querySelectorAll<HTMLElement>(target.selector)[target.index];
  if (!element || element.matches(":disabled") || element.closest("[inert]"))
    return false;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  return document.activeElement === element;
}

export function useDetailNavigation() {
  const router = useRouter({ warn: false });
  const open = useCallback(
    (
      href: string,
      focusSelector?: string,
      state?: { playerInfo?: boolean }
    ) => {
      if (!router) return;
      const location = router.state.location;
      const focus = opener(focusSelector);
      if (focus) {
        router.history.replace(location.href, {
          ...location.state,
          detailFocus: focus,
          scrollKey: scrollKey(location),
        });
        router.history.flush();
      }
      void router.navigate({
        href: keepSection(
          href,
          sectionForPath(location.pathname, location.searchStr)
        ),
        state: {
          ...state,
          pageOpener: {
            href: location.href,
            index: location.state.__TSR_index,
          },
        },
      });
    },
    [router]
  );
  const back = useCallback(
    (fallback = "/search") => {
      if (!router) return;
      const target = router.state.location.state.pageOpener;
      const distance =
        target && target.index - router.state.location.state.__TSR_index;
      if (distance && distance < 0) router.history.go(distance);
      else if (target)
        void router.navigate({ href: target.href, replace: true });
      else if (
        router.state.location.pathname !== "/now" &&
        router.history.canGoBack()
      )
        router.history.back();
      else void router.navigate({ href: fallback, replace: true });
    },
    [router]
  );
  return useMemo(() => ({ open, back }), [open, back]);
}

export function DetailFocusRestoration() {
  const location = useLocation();
  const router = useRouter();
  const previousPage = useRef<string | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A page that opens takes the focus, or gives it back to what opened it.
  useEffect(() => {
    const filterable = [
      "/search",
      "/collection",
      "/radio",
      "/live-tv",
      "/saved",
    ].includes(location.pathname);
    const params = new URLSearchParams(location.searchStr);
    if (filterable) {
      for (const name of [
        "filter",
        "page",
        "part",
        "radioSource",
        "group",
        ...(location.pathname === "/search" ? ["source", "kind"] : []),
        ...(location.pathname === "/saved" ? ["tab", "q"] : []),
      ])
        params.delete(name);
    }
    params.sort();
    const pageKey = `${location.pathname}?${params}`;
    const samePage = previousPage.current === pageKey;
    previousPage.current = pageKey;
    if (filterable && samePage) return;
    const tv = isTvPresentation();
    const target =
      location.state.detailFocus ??
      (["/item", "/collection"].includes(location.pathname)
        ? { selector: "[data-page] h1", index: 0 }
        : undefined);
    if (location.pathname === "/now" && !target) return;
    if (!target && !tv) return;
    const returning = !!location.state.detailFocus;
    const isOpening = tv && !returning;
    const home = isOpening && location.pathname === "/";
    let fallbackFocus: Element | null = null;
    const restore = () => {
      if (isOpening) {
        const page = document.querySelector<HTMLElement>("[data-page]");
        if (page) focusPageControl(page);
        if (!document.activeElement?.matches("[data-page-first]"))
          fallbackFocus = document.activeElement;
        return (
          !!page?.contains(document.activeElement) &&
          document.activeElement !== document.body
        );
      }
      if (restoreDetailFocus(target)) return true;
      if (returning && location.pathname !== "/now") {
        const page = document.querySelector<HTMLElement>("[data-page]");
        if (page) {
          focusPageControl(page);
          fallbackFocus = document.activeElement;
        }
      }
      return false;
    };
    restore();
    let restoring = false;
    const observer = new MutationObserver(() => {
      const isFirst =
        isOpening && document.activeElement?.matches("[data-page-first]");
      if (
        document.activeElement !== document.body &&
        document.activeElement !== fallbackFocus &&
        !isFirst
      )
        return;
      restoring = true;
      restore();
      restoring = false;
    });
    const chosen = () => {
      if (!restoring) stop();
    };
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("keydown", stop, true);
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("click", stop, true);
      window.removeEventListener("focusin", chosen, true);
    };
    const timer = home ? undefined : setTimeout(stop, 15_000);
    const unsubscribe = router.subscribe(
      "onBeforeNavigate",
      ({ toLocation }) => {
        if (toLocation.state.__TSR_key !== location.state.__TSR_key) stop();
      }
    );
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "inert"],
    });
    window.addEventListener("keydown", stop, true);
    window.addEventListener("pointerdown", stop, true);
    window.addEventListener("click", stop, true);
    window.addEventListener("focusin", chosen, true);
    return stop;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each visit has a key, and the rest of its address comes with it.
  }, [location.state.__TSR_key, router]);
  return null;
}
