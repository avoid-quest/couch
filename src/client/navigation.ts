import { isInNotice } from "./toasts";
import { useEffect, useEffectEvent } from "react";
import type { NavigationKey } from "../shared/protocol";
import { isTvPresentation } from "./session/presentation";
import { startHold } from "./hold";

const focusable =
  'button, a[href], input, select, textarea, [tabindex="0"], [role="option"], [role^="menuitem"]';
const portals =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"]';
/** Whether a key or a remote acted last, not a pointer. */
export const isByKeys = () => document.documentElement.hasAttribute("data-keyboard");
/** What is open over the page, but the palette. */
export const openLayer =
  ':is([role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="popover-content"], [data-slot="select-content"])[data-open]';
/** A slider: Video.js's element, or the input in a shared one's thumb. */
export const sliders = '[role="slider"], input[type="range"]';
const localOnly = "[data-tv-local-only], .tv-local-only";
const lineAtTop = '[data-notice="top"]';
const navigationRow = '[data-nav-row], [data-slot="field"]';
let remoteNavigation = false;
// The TV fader that OK handed the Up/Down keys to (#644 ticket 12).
let adjusting: HTMLElement | null = null;
/** Hands a TV fader the keys along it, as OK does; null hands them back. */
export function adjust(fader: HTMLElement | null) {
  adjusting?.removeAttribute("data-adjusting");
  adjusting = fader;
  fader?.setAttribute("data-adjusting", "");
}
// Not in a layer or a panel that is on its way out. A closed collapsible says so on its root too, around its own button.
const rendered = (element: HTMLElement) =>
  !element.closest('[hidden], [data-closed]:not([data-slot="collapsible"])') &&
  element.getClientRects().length > 0 &&
  getComputedStyle(element).visibility !== "hidden";
const visible = (element: HTMLElement) =>
  rendered(element) &&
  !element.closest('[inert], [aria-hidden="true"]') &&
  !element.matches(':disabled, [aria-disabled="true"]');
const lastVisible = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(visible).at(-1);
const navigationScope = () =>
  lastVisible(portals) ??
  lastVisible("[data-tv-navigation-scope]") ??
  document.querySelector<HTMLElement>(".watch-mode") ??
  document.body;
// Couch's line (NoticeLine) is a stop above the bar; over the player's top it is reached only by Up past the top
// (moveFocus), never in passing.
const controlsIn = (scope: HTMLElement) =>
  [...scope.querySelectorAll<HTMLElement>(focusable)].filter(
    (element) =>
      visible(element) &&
      !element.closest(lineAtTop) &&
      (!remoteNavigation || !element.closest(localOnly)) &&
      !element.matches('[role="tablist"], [role="tabpanel"]') &&
      (element.tabIndex >= 0 || element.matches('[role="option"], [role^="menuitem"]')),
  );
// With nothing focused (after a page change), the first key starts in the page, not on the header.
const entry = (controls: HTMLElement[]) =>
  controls.find((element) => element.matches("[data-page-first]")) ??
  controls.find((element) => element.closest("[data-page]")) ??
  controls[0];

// A slider is placed by its whole track, not by its thumb, which moves with the value.
const box = (element: Element) =>
  (
    element.closest(':is([data-slot="slider"], [data-slot="seek-bar"])') ?? element
  ).getBoundingClientRect();

function focus(element: HTMLElement | undefined) {
  if (!element) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * A control that disables itself while it saves drops the focus. By keys it gets it back once it is enabled again, unless
 * somebody has moved on meanwhile.
 */
export function returnFocus({
  target,
  relatedTarget,
}: Pick<FocusEvent, "target" | "relatedTarget">) {
  if (relatedTarget || !(target instanceof HTMLElement) || !target.matches(":disabled")) return;
  const saved = new MutationObserver(() => {
    if (target.matches(":disabled")) return;
    saved.disconnect();
    if (isByKeys() && document.activeElement === document.body) focus(target);
  });
  saved.observe(target, { attributeFilter: ["disabled"] });
}

/**
 * What plays leaves its shelf, and what is removed its list, with the focus on it. On a TV the control now nearest to that
 * place takes it. A page that opens, a list and the bar have rules of their own, which go first.
 */
export function keepFocus() {
  let last: { element: Element; page: Element | null; path: string; place: DOMRect } | null = null;
  const remember = () => {
    const element = document.activeElement;
    if (element && element !== document.body)
      last = {
        element,
        page: element.closest("[data-page]"),
        path: location.pathname,
        place: box(element),
      };
  };
  const removed = new MutationObserver(() => {
    if (!last || last.element.isConnected || document.activeElement !== document.body) return;
    const { page, path, place } = last;
    last = null;
    requestAnimationFrame(() => {
      // The address changes before its page does, so a control of the old page may have been focused at the new one.
      const isElsewhere = path !== location.pathname || page?.isConnected === false;
      if (isElsewhere || document.activeElement !== document.body) return;
      // In the player its picture takes it, and PlayerPage what comes next: the nearest one may be Stop, and a second OK
      // comes quickly.
      const picture = page?.querySelector<HTMLElement>("[data-player-surface]");
      if (picture) return picture.focus({ preventScroll: true });
      const distance = (element: Element) =>
        Math.hypot(box(element).left - place.left, box(element).top - place.top);
      focus(controlsIn(navigationScope()).toSorted((a, b) => distance(a) - distance(b))[0]);
    });
  });
  // A press comes after the focus has scrolled into view, so it knows the place.
  for (const event of ["focusin", "click"]) window.addEventListener(event, remember, true);
  removed.observe(document.body, { childList: true, subtree: true });
  return () => {
    for (const event of ["focusin", "click"]) window.removeEventListener(event, remember, true);
    removed.disconnect();
  };
}

/** Use the same enabled, visible controls for page entry as for D-pad movement. */
export function focusPageControl(scope: HTMLElement) {
  focus(
    entry(controlsIn(scope)) ?? scope.querySelector<HTMLElement>('h1[tabindex="-1"]') ?? undefined,
  );
}

function moveFocus(key: string) {
  const scope = navigationScope();
  const controls = controlsIn(scope);
  const active = document.activeElement;
  // Any arrow leaves the line at the top, which returns the focus to where it came from; sideways lie its own buttons.
  if (active instanceof HTMLElement && active.closest(lineAtTop)) {
    const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    const buttons = [...document.querySelectorAll<HTMLElement>(`${lineAtTop} button`)];
    const beside = step ? buttons[buttons.indexOf(active) + step] : undefined;
    if (beside) focus(beside);
    else active.blur();
    return;
  }
  if (
    !(active instanceof HTMLElement) ||
    !scope.contains(active) ||
    !visible(active) ||
    active === scope ||
    (remoteNavigation && active.closest(localOnly))
  ) {
    focus(entry(controls));
    return;
  }
  if (key === "ArrowDown" && active.closest(".app-header-controls")) {
    const first = [...scope.querySelectorAll<HTMLElement>("[data-page-first]")].find(
      (element) => visible(element) && (!remoteNavigation || !element.closest(localOnly)),
    );
    if (first) {
      focus(first);
      return;
    }
  }
  if (key === "ArrowDown" && active.closest(`.player-page :is(${sliders})`)) {
    const play = scope.querySelector<HTMLElement>(".player-page [data-play-button]");
    if (play && visible(play)) {
      focus(play);
      return;
    }
  }
  // Rails enter their content regardless of the selected section's height.
  // Geometric neighbours alone can strand a lower rail item beside a short page.
  const page = active.closest("[data-page]");
  const content = page?.querySelector<HTMLElement>("[data-nav-content]");
  if (key === "ArrowRight" && active.closest("[data-nav-rail]") && content) {
    focus(entry(controls.filter((element) => content.contains(element))));
    return;
  }
  const from = box(active);
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const own = active.closest(navigationRow);
  const inBar = active.closest("[data-now-playing]");
  const row = (key === "ArrowRight" && own) || (horizontal && inBar) || null;
  const destinations = row
    ? controls.filter((element) => row.contains(element))
    : !horizontal && content?.contains(active)
      ? controls.filter((element) => !element.closest("[data-nav-rail]"))
      : controls;
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  const cx = from.x + from.width / 2,
    cy = from.y + from.height / 2;
  // How far a box starts past the active's top (Up) or bottom (Down) edge.
  const past = (to: DOMRect) => (sign < 0 ? from.top - to.bottom : to.top - from.bottom);
  // Measure sideways between edges, so a wide row stays in line with a short title. Keep this penalty when
  // comparing row edges too, so a rail beside the rows cannot win on its nearer edge alone.
  const sideways = (to: DOMRect) => {
    const gap = horizontal
      ? Math.max(to.top - from.bottom, from.top - to.bottom)
      : Math.max(to.left - from.right, from.left - to.right);
    return gap < 0 ? 0 : gap * 2 + 1000;
  };
  // The header and the footer (now-playing bar, phone tabs) come after the page's controls, which scroll under them.
  const bar =
    key === "ArrowUp" ? ".app-header-controls" : key === "ArrowDown" ? ".app-footer" : null;
  const later = bar && !active.closest(bar) ? bar : null;
  // A footer inside the page ([data-nav-footer], the update review's actions) sticks to its container's end, so Down
  // reaches it after the container's controls that scroll beneath it.
  const below = (element: HTMLElement) => {
    const to = box(element);
    return to.y + to.height / 2 > cy + 1;
  };
  const last = (element: HTMLElement) => {
    if (later && element.closest(later)) return true;
    // A page's filters stay under the header while its rows scroll beneath them, so Up reaches those above first.
    const strip = key === "ArrowUp" ? element.closest(".strip") : null;
    if (strip && !strip.contains(active)) {
      const page = strip.closest("[data-page]");
      return destinations.some(
        (other) =>
          other !== active &&
          !!page?.contains(other) &&
          // After it, and not one of its own.
          strip.compareDocumentPosition(other) === Node.DOCUMENT_POSITION_FOLLOWING &&
          past(box(other)) >= 0,
      );
    }
    const footer = key === "ArrowDown" ? element.closest<HTMLElement>("[data-nav-footer]") : null;
    return (
      !!footer &&
      !footer.contains(active) &&
      destinations.some(
        (other) => !footer.contains(other) && footer.parentElement!.contains(other) && below(other),
      )
    );
  };
  // The bar's own rows (Couch's line, the timeline, the controls) come before the page that scrolls under them; Left and
  // Right stay in them.
  const wait = (element: HTMLElement) =>
    (last(element) ? 100_000 : 0) + (inBar && !inBar.contains(element) ? 50_000 : 0);
  const ahead = (among: HTMLElement[]) =>
    among
      .filter((element) => element !== active)
      .map((element) => {
        const to = box(element);
        const dx = to.x + to.width / 2 - cx,
          dy = to.y + to.height / 2 - cy;
        const forward = (horizontal ? dx : dy) * sign;
        const penalty = sideways(to);
        // Up and Down reach a control in the active's own row only past its edge and in line with it: a wrapped line,
        // Continue's Details under its tile, a device's Sync line under its row. Never one beside it, though a shorter or
        // taller caption moves that one's centre.
        // Left/Right stay on the same visual line. A sideways distance penalty alone
        // can still choose a completely unrelated shelf when there is no neighbour.
        const beside = horizontal
          ? to.bottom <= from.top || to.top >= from.bottom
          : !!own?.contains(element) && (past(to) < 0 || penalty > 0);
        return { element, forward, beside, score: forward + penalty + wait(element) };
      })
      .filter((candidate) => candidate.forward > 1)
      .sort((a, b) => a.score - b.score);
  const inLine = (all: ReturnType<typeof ahead>) => all.filter((candidate) => !candidate.beside);
  const forwards = ahead(destinations);
  let candidates = inLine(forwards);
  // At the end of its line Right goes on to what stands beside it in the same row, level with it or not (Home's lead), and
  // at the row's end to the row beside it, in a list of two columns.
  if (row && !inBar && !candidates.length)
    candidates = forwards.length
      ? forwards
      : inLine(ahead(controls.filter((element) => row.parentElement?.contains(element))));
  // Up and Down from a row reach the nearest row or control first, so Home's shelves and their headings are walked
  // one by one, never skipped for a farther control that lines up. A row counts by its own box; ties keep the best
  // score. The header and the footer still come last: the page scrolls under the sticky header.
  const reach =
    !horizontal && (own || content?.contains(active))
      ? candidates.map((candidate) => {
          const row = candidate.element.closest<HTMLElement>(navigationRow);
          const unit = row && !row.contains(active) ? row : null,
            to = box(unit ?? candidate.element);
          const sameColumn = content?.contains(active) && content.contains(candidate.element);
          return {
            row: unit,
            edge: Math.max(0, past(to)) + (sameColumn ? 0 : sideways(to)) + wait(candidate.element),
          };
        })
      : [];
  const nearest = reach.reduce<number>(
    (best, unit, index) => (unit.edge < reach[best]!.edge ? index : best),
    0,
  );
  const next = reach[nearest]?.row;
  const best = next
    ? candidates.find((candidate) => next.contains(candidate.element))
    : candidates[nearest];
  const rail =
    key === "ArrowLeft" && content?.contains(active) && !content.contains(best?.element ?? null)
      ? controls.find((element) => element.matches('[data-nav-rail] [aria-current="page"]'))
      : undefined;
  // Up into the header lands on the current tab, as Down out of it lands on the page's first control.
  const tab =
    key === "ArrowUp" && later && best?.element.closest(later)
      ? [...scope.querySelectorAll<HTMLElement>('.app-header-controls [aria-current="page"]')].find(
          visible,
        )
      : undefined;
  // Up with nothing above (the header's tabs, the top of the player's band) reaches the line's button, else its Close.
  const notice =
    key === "ArrowUp" && !best
      ? [...document.querySelectorAll<HTMLElement>("[data-notice] button")].find(
          (element) => visible(element) && (!remoteNavigation || !element.closest(localOnly)),
        )
      : undefined;
  focus(rail ?? tab ?? best?.element ?? notice);
}

/** Opens the menu of the item whose primary target this is (`data-item-menu`), as right-click does (RowMenu.tsx). */
const openItemMenu = (target: HTMLElement) =>
  target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));

function sendKey(target: HTMLElement, key: string) {
  const code = key === " " ? "Space" : key;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }),
  );
  target.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true }));
}

// Home and Info change the TV's screen/overlay state in App. Other keys act on
// its real DOM, including what is portalled, without changing a controller's page.
// A phone's Remote (remote) can't reach what is only the TV's own; a game controller, the TV's own input, can.
export function applyTvNavigation(key: NavigationKey, remote = true) {
  if (key === "home" || key === "info") return false;
  // A nested layer can aria-hide its parent dialog without closing it.
  if (
    remote &&
    key !== "back" &&
    [...document.querySelectorAll<HTMLElement>(portals)].some(
      (element) => element.closest(localOnly) && rendered(element),
    )
  )
    return true;
  // A held OK ("menu") opens a focused item's menu; on anything else it is OK.
  const ok = key === "select" || key === "menu";
  const previous = remoteNavigation;
  remoteNavigation = remote;
  try {
    document.documentElement.setAttribute("data-keyboard", "");
    const scope = navigationScope();
    // On the player's picture the keys are the player's (usePlayerKeys), as the TV's own are.
    const picture = scope.querySelector<HTMLElement>("[data-player-surface]");
    const isOnPicture =
      document.activeElement === picture ||
      (document.activeElement === document.body &&
        !!scope.querySelector("[data-player-band][inert]"));
    if (key !== "back" && picture && isOnPicture) {
      sendKey(
        picture,
        ok
          ? "Enter"
          : { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" }[key],
      );
      return true;
    }
    let target =
      document.activeElement instanceof HTMLElement &&
      scope.contains(document.activeElement) &&
      visible(document.activeElement)
        ? document.activeElement
        : null;
    if (remote && key !== "back" && target?.closest(localOnly)) {
      if (ok) return true;
      const tablist = target.closest('[role="tablist"]');
      if (tablist && target.matches('[role="tab"]') && (key === "left" || key === "right")) {
        const tabs = [...tablist.querySelectorAll<HTMLElement>('[role="tab"]')];
        const index = tabs.indexOf(target),
          direction = key === "left" ? -1 : 1;
        for (let step = 1; step < tabs.length; step++) {
          const candidate = tabs[(index + direction * step + tabs.length) % tabs.length]!;
          if (visible(candidate) && !candidate.closest(localOnly)) {
            focus(candidate);
            return true;
          }
        }
      }
      target = null;
    }
    if (!target || target === scope) {
      target = entry(controlsIn(scope)) ?? scope;
      focus(target);
      // The first directional press establishes focus rather than skipping over it.
      if (!ok && key !== "back") return true;
    }
    if (key === "back") {
      sendKey(target, "Escape");
    } else if (key === "menu" && target.matches("[data-item-menu]")) {
      // As the keyboard's menu key does, so the menu hears a key and lands on its first verb.
      sendKey(target, "ContextMenu");
      openItemMenu(target);
    } else if (ok) {
      // A press opens what a button opens, on its first or its chosen row.
      if (
        target.closest(
          'input[role="combobox"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="slider"], input[type="range"], [aria-roledescription="sortable"]',
        )
      )
        sendKey(target, "Enter");
      else target.click();
    } else {
      const arrow = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" }[
        key
      ];
      const slider = target.closest(sliders);
      const crossSlider =
        slider &&
        (slider.getAttribute("aria-orientation") === "vertical"
          ? key === "left" || key === "right"
          : key === "up" || key === "down");
      if (
        crossSlider ||
        target.closest(
          '[role="combobox"][aria-expanded="false"], input:not([role="combobox"], [type="range"]), textarea, [contenteditable="true"]',
        )
      )
        moveFocus(arrow);
      else sendKey(target, arrow);
    }
    return true;
  } finally {
    remoteNavigation = previous;
  }
}

// The components own navigation within their controls; spatial movement connects the rest.
export function useNavigation(onBack: () => void) {
  const back = useEffectEvent(onBack);
  useEffect(() => {
    const keyboard = () => document.documentElement.setAttribute("data-keyboard", "");
    const pointer = () => document.documentElement.removeAttribute("data-keyboard");
    // TV remotes use either key. Normalize before the components' and page handlers so
    // pickers, menus, dialogs and slider adjustment all receive the same Back.
    const normalizeBack = (event: KeyboardEvent) => {
      if (event.key !== "BrowserBack" || !isTvPresentation() || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      sendKey(event.target instanceof HTMLElement ? event.target : document.body, "Escape");
    };
    // Controls that keep every arrow key trap a remote (#644 ticket 12), so these keys move on instead:
    // the keys past the first or last of a group of choices, and on the TV Up/Down across a
    // horizontal slider or in a one-line field, and every arrow on a closed select, menu button or the header's search
    // (OK opens it).
    // A TV fader (a vertical slider, or a Volume, which shares its row with the player's tools)
    // moves on with every arrow too, until OK hands it the keys along it; OK, Back or leaving it hands
    // them back, as TV equalisers do.
    const leave = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const tv = isTvPresentation();
      const slider = target?.closest<HTMLElement>(sliders);
      const upright = slider?.getAttribute("aria-orientation") === "vertical";
      const fader = tv && (upright || slider?.closest("[data-volume]")) ? slider! : null;
      const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
      const choice = target?.closest<HTMLElement>('[data-slot="toggle-group-item"]');
      const choices = [
        ...(choice
          ?.closest('[data-slot="toggle-group"]')
          ?.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]') ?? []),
      ].filter(visible);
      // The Volume panel opens on its level (PlaybackTransport.tsx), so one Back closes it: the panel hears this Escape.
      if (
        event.key === "Escape" &&
        fader &&
        adjusting === fader &&
        fader.closest("[data-volume]") &&
        fader.closest('[data-slot="popover-content"]')
      ) {
        adjust(null);
        return;
      }
      if (fader && (event.key === "Enter" || (event.key === "Escape" && adjusting === fader)))
        adjust(adjusting === fader ? null : fader);
      else if (
        event.key.startsWith("Arrow") &&
        ((choice &&
          choices.at(event.key === "ArrowDown" || event.key === "ArrowRight" ? -1 : 0) ===
            choice) ||
          (fader && !(vertical === upright && adjusting === fader)) ||
          (tv &&
            vertical &&
            ((slider && !fader) ||
              target?.matches('input:not([role="combobox"], [type="range"])'))) ||
          (tv &&
            target?.matches(
              '[role="combobox"][aria-expanded="false"], button[aria-haspopup="menu"][aria-expanded="false"]',
            )))
      )
        moveFocus(event.key);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const release = (event: FocusEvent) => {
      if (event.target === adjusting) adjust(null);
    };
    // On the TV, OK on an item with a menu acts on release and, held, opens its menu, as on Apple TV and Android TV.
    // Repeats while it is held are dropped, so they never reach the menu that opened under them.
    let press: { target: HTMLElement; hold: ReturnType<typeof startHold> } | null = null;
    const okDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      if (press && event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      press?.hold.release();
      press = null; // Its keyup went missing, as when the window lost focus.
      const target =
        event.target instanceof HTMLElement &&
        event.target.matches("[data-item-menu]:not(:disabled)")
          ? event.target
          : null;
      if (
        !target ||
        !isTvPresentation() ||
        event.repeat ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      event.preventDefault();
      // The timer can fire after Couch lost focus, its keyup never coming.
      press = { target, hold: startHold(() => document.hasFocus() && openItemMenu(target)) };
    };
    const okUp = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !press) return;
      event.preventDefault();
      event.stopPropagation();
      const { target, hold } = press;
      press = null;
      if (hold.release()) target.click();
    };
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.key === "Escape" || (isTvPresentation() && event.key === "BrowserBack")) {
        if (lastVisible(portals)) return;
        event.preventDefault();
        // Back on the line leaves it, which returns the focus to where it came from.
        if (isInNotice(target)) {
          target?.blur();
          return;
        }
        const localBack = [
          ...navigationScope().querySelectorAll<HTMLButtonElement>("[data-back]"),
        ].find(visible);
        // The component restores focus after its own navigation has committed.
        if (localBack) localBack.click();
        else back();
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      if (
        target?.isContentEditable ||
        target?.closest(
          'input, textarea, select, video, audio, [role="combobox"], [role="listbox"], [role="menu"], [role="slider"]',
        )
      )
        return;
      if (!isTvPresentation() && window.getSelection()?.isCollapsed === false) return;
      // Off the TV, the player's picture keeps its arrows for its shortcuts, even where one can't act (live media can't seek).
      if (!isTvPresentation() && target?.matches("[data-player-surface]")) return;
      if (target?.closest('[role="tablist"]') && ["ArrowLeft", "ArrowRight"].includes(event.key))
        return;
      event.preventDefault();
      moveFocus(event.key);
    };
    window.addEventListener("keydown", keyboard, true);
    window.addEventListener("keydown", normalizeBack, true);
    window.addEventListener("keydown", leave, true);
    window.addEventListener("keydown", okDown, true);
    window.addEventListener("keyup", okUp, true);
    window.addEventListener("focusout", release, true);
    window.addEventListener("focusout", returnFocus, true);
    const letGo = isTvPresentation() ? keepFocus() : undefined;
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("keydown", keyboard, true);
      window.removeEventListener("keydown", normalizeBack, true);
      window.removeEventListener("keydown", leave, true);
      window.removeEventListener("keydown", okDown, true);
      window.removeEventListener("keyup", okUp, true);
      press?.hold.release();
      window.removeEventListener("focusout", release, true);
      window.removeEventListener("focusout", returnFocus, true);
      letGo?.();
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keydown);
    };
  }, []);
}
