import { useEffect, useEffectEvent } from "react";

import type { NavigationKey } from "../shared/protocol";
import { startHold } from "./hold";
import { isTvPresentation } from "./session/presentation";
import { isInNotice } from "./toasts";

const focusable =
  'button, a[href], input, select, textarea, [tabindex="0"], [role="option"], [role^="menuitem"]';
const portals =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"]';
export const isByKeys = () =>
  document.documentElement.hasAttribute("data-keyboard");
export const openLayer =
  ':is([role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="popover-content"], [data-slot="select-content"])[data-open]';
export const sliders = '[role="slider"], input[type="range"]';
const localOnly = "[data-tv-local-only], .tv-local-only";
const lineAtTop = '[data-notice="top"]';
const navigationRow = '[data-nav-row], [data-slot="field"]';
let remoteNavigation = false;
let adjusting: HTMLElement | null = null;
export function adjust(fader: HTMLElement | null) {
  adjusting?.removeAttribute("data-adjusting");
  adjusting = fader;
  fader?.setAttribute("data-adjusting", "");
}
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
const controlsIn = (scope: HTMLElement) =>
  [...scope.querySelectorAll<HTMLElement>(focusable)].filter(
    (element) =>
      visible(element) &&
      !element.closest(lineAtTop) &&
      (!remoteNavigation || !element.closest(localOnly)) &&
      !element.matches('[role="tablist"], [role="tabpanel"]') &&
      (element.tabIndex >= 0 ||
        element.matches('[role="option"], [role^="menuitem"]'))
  );
const entry = (controls: HTMLElement[]) =>
  controls.find((element) => element.matches("[data-page-first]")) ??
  controls.find((element) => element.closest("[data-page]")) ??
  controls[0];

const box = (element: Element) =>
  (
    element.closest(':is([data-slot="slider"], [data-slot="seek-bar"])') ??
    element
  ).getBoundingClientRect();

function focus(element: HTMLElement | undefined) {
  if (!element) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function returnFocus({
  target,
  relatedTarget,
}: Pick<FocusEvent, "target" | "relatedTarget">) {
  if (
    relatedTarget ||
    !(target instanceof HTMLElement) ||
    !target.matches(":disabled")
  )
    return;
  const saved = new MutationObserver(() => {
    if (target.matches(":disabled")) return;
    saved.disconnect();
    if (isByKeys() && document.activeElement === document.body) focus(target);
  });
  saved.observe(target, { attributeFilter: ["disabled"] });
}

export function keepFocus() {
  let last: {
    element: Element;
    page: Element | null;
    path: string;
    place: DOMRect;
  } | null = null;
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
    if (
      !last ||
      last.element.isConnected ||
      document.activeElement !== document.body
    )
      return;
    const { page, path, place } = last;
    last = null;
    const distance = (element: Element) =>
      Math.hypot(box(element).left - place.left, box(element).top - place.top);
    requestAnimationFrame(() => {
      const isElsewhere =
        path !== location.pathname || page?.isConnected === false;
      if (isElsewhere || document.activeElement !== document.body) return;
      const picture = page?.querySelector<HTMLElement>("[data-player-surface]");
      if (picture) return picture.focus({ preventScroll: true });
      focus(
        controlsIn(navigationScope()).toSorted(
          (a, b) => distance(a) - distance(b)
        )[0]
      );
    });
  });
  for (const event of ["focusin", "click"])
    window.addEventListener(event, remember, true);
  removed.observe(document.body, { childList: true, subtree: true });
  return () => {
    for (const event of ["focusin", "click"])
      window.removeEventListener(event, remember, true);
    removed.disconnect();
  };
}

export function focusPageControl(scope: HTMLElement) {
  focus(
    entry(controlsIn(scope)) ??
      scope.querySelector<HTMLElement>('h1[tabindex="-1"]') ??
      undefined
  );
}

function moveFocus(key: string) {
  const scope = navigationScope();
  const controls = controlsIn(scope);
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest(lineAtTop)) {
    const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    const buttons = [
      ...document.querySelectorAll<HTMLElement>(`${lineAtTop} button`),
    ];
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
    const first = [
      ...scope.querySelectorAll<HTMLElement>("[data-page-first]"),
    ].find(
      (element) =>
        visible(element) && (!remoteNavigation || !element.closest(localOnly))
    );
    if (first) {
      focus(first);
      return;
    }
  }
  if (key === "ArrowDown" && active.closest(`.player-page :is(${sliders})`)) {
    const play = scope.querySelector<HTMLElement>(
      ".player-page [data-play-button]"
    );
    if (play && visible(play)) {
      focus(play);
      return;
    }
  }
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
  const past = (to: DOMRect) =>
    sign < 0 ? from.top - to.bottom : to.top - from.bottom;
  const sideways = (to: DOMRect) => {
    const gap = horizontal
      ? Math.max(to.top - from.bottom, from.top - to.bottom)
      : Math.max(to.left - from.right, from.left - to.right);
    return gap < 0 ? 0 : gap * 2 + 1000;
  };
  const bar =
    key === "ArrowUp"
      ? ".app-header-controls"
      : key === "ArrowDown"
        ? ".app-footer"
        : null;
  const later = bar && !active.closest(bar) ? bar : null;
  const below = (element: HTMLElement) => {
    const to = box(element);
    return to.y + to.height / 2 > cy + 1;
  };
  const last = (element: HTMLElement) => {
    if (later && element.closest(later)) return true;
    const strip = key === "ArrowUp" ? element.closest(".strip") : null;
    if (strip && !strip.contains(active)) {
      const stripPage = strip.closest("[data-page]");
      return destinations.some(
        (other) =>
          other !== active &&
          !!stripPage?.contains(other) &&
          strip.compareDocumentPosition(other) ===
            Node.DOCUMENT_POSITION_FOLLOWING &&
          past(box(other)) >= 0
      );
    }
    const footer =
      key === "ArrowDown"
        ? element.closest<HTMLElement>("[data-nav-footer]")
        : null;
    return (
      !!footer &&
      !footer.contains(active) &&
      destinations.some(
        (other) =>
          !footer.contains(other) &&
          footer.parentElement?.contains(other) &&
          below(other)
      )
    );
  };
  const wait = (element: HTMLElement) =>
    (last(element) ? 100_000 : 0) +
    (inBar && !inBar.contains(element) ? 50_000 : 0);
  const ahead = (among: HTMLElement[]) =>
    among
      .filter((element) => element !== active)
      .map((element) => {
        const to = box(element);
        const dx = to.x + to.width / 2 - cx,
          dy = to.y + to.height / 2 - cy;
        const forward = (horizontal ? dx : dy) * sign;
        const penalty = sideways(to);
        const beside = horizontal
          ? to.bottom <= from.top || to.top >= from.bottom
          : !!own?.contains(element) && (past(to) < 0 || penalty > 0);
        return {
          element,
          forward,
          beside,
          score: forward + penalty + wait(element),
        };
      })
      .filter((candidate) => candidate.forward > 1)
      .toSorted((a, b) => a.score - b.score);
  const inLine = (all: ReturnType<typeof ahead>) =>
    all.filter((candidate) => !candidate.beside);
  const forwards = ahead(destinations);
  let candidates = inLine(forwards);
  if (row && !inBar && !candidates.length)
    candidates = forwards.length
      ? forwards
      : inLine(
          ahead(
            controls.filter((element) => row.parentElement?.contains(element))
          )
        );
  const reach =
    !horizontal && (own || content?.contains(active))
      ? candidates.map((candidate) => {
          const candidateRow =
            candidate.element.closest<HTMLElement>(navigationRow);
          const unit =
              candidateRow && !candidateRow.contains(active)
                ? candidateRow
                : null,
            to = box(unit ?? candidate.element);
          const sameColumn =
            content?.contains(active) && content.contains(candidate.element);
          return {
            row: unit,
            edge:
              Math.max(0, past(to)) +
              (sameColumn ? 0 : sideways(to)) +
              wait(candidate.element),
          };
        })
      : [];
  let nearest = 0;
  for (const [index, unit] of reach.entries())
    if (unit.edge < (reach[nearest]?.edge ?? Infinity)) nearest = index;
  const next = reach[nearest]?.row;
  const best = next
    ? candidates.find((candidate) => next.contains(candidate.element))
    : candidates[nearest];
  const rail =
    key === "ArrowLeft" &&
    content?.contains(active) &&
    !content.contains(best?.element ?? null)
      ? controls.find((element) =>
          element.matches('[data-nav-rail] [aria-current="page"]')
        )
      : undefined;
  const tab =
    key === "ArrowUp" && later && best?.element.closest(later)
      ? [
          ...scope.querySelectorAll<HTMLElement>(
            '.app-header-controls [aria-current="page"]'
          ),
        ].find(visible)
      : undefined;
  const notice =
    key === "ArrowUp" && !best
      ? [
          ...document.querySelectorAll<HTMLElement>("[data-notice] button"),
        ].find(
          (element) =>
            visible(element) &&
            (!remoteNavigation || !element.closest(localOnly))
        )
      : undefined;
  focus(rail ?? tab ?? best?.element ?? notice);
}

const openItemMenu = (target: HTMLElement) =>
  target.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  );

function sendKey(target: HTMLElement, key: string) {
  const code = key === " " ? "Space" : key;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true })
  );
  target.dispatchEvent(
    new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true })
  );
}

export function applyTvNavigation(key: NavigationKey, remote = true) {
  if (key === "home" || key === "info") return false;
  if (
    remote &&
    key !== "back" &&
    [...document.querySelectorAll<HTMLElement>(portals)].some(
      (element) => element.closest(localOnly) && rendered(element)
    )
  )
    return true;
  const ok = key === "select" || key === "menu";
  const previous = remoteNavigation;
  remoteNavigation = remote;
  try {
    document.documentElement.setAttribute("data-keyboard", "");
    const scope = navigationScope();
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
          : {
              up: "ArrowUp",
              down: "ArrowDown",
              left: "ArrowLeft",
              right: "ArrowRight",
            }[key]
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
      if (
        tablist &&
        target.matches('[role="tab"]') &&
        (key === "left" || key === "right")
      ) {
        const tabs = [...tablist.querySelectorAll<HTMLElement>('[role="tab"]')];
        const index = tabs.indexOf(target),
          direction = key === "left" ? -1 : 1;
        for (let step = 1; step < tabs.length; step++) {
          const candidate =
            tabs[(index + direction * step + tabs.length) % tabs.length];
          if (
            candidate &&
            visible(candidate) &&
            !candidate.closest(localOnly)
          ) {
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
      if (!ok && key !== "back") return true;
    }
    if (key === "back") {
      sendKey(target, "Escape");
    } else if (key === "menu" && target.matches("[data-item-menu]")) {
      sendKey(target, "ContextMenu");
      openItemMenu(target);
    } else if (ok) {
      if (
        target.closest(
          'input[role="combobox"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="slider"], input[type="range"], [aria-roledescription="sortable"]'
        )
      )
        sendKey(target, "Enter");
      else target.click();
    } else {
      const arrow = {
        up: "ArrowUp",
        down: "ArrowDown",
        left: "ArrowLeft",
        right: "ArrowRight",
      }[key];
      const slider = target.closest(sliders);
      const crossSlider =
        slider &&
        (slider.getAttribute("aria-orientation") === "vertical"
          ? key === "left" || key === "right"
          : key === "up" || key === "down");
      if (
        crossSlider ||
        target.closest(
          '[role="combobox"][aria-expanded="false"], input:not([role="combobox"], [type="range"]), textarea, [contenteditable="true"]'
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

export function useNavigation(onBack: () => void) {
  const back = useEffectEvent(onBack);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Keys, pointers and the remote reach the page as events on the window.
  useEffect(() => {
    const keyboard = () =>
      document.documentElement.setAttribute("data-keyboard", "");
    const pointer = () =>
      document.documentElement.removeAttribute("data-keyboard");
    const normalizeBack = (event: KeyboardEvent) => {
      if (
        event.key !== "BrowserBack" ||
        !isTvPresentation() ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      sendKey(
        event.target instanceof HTMLElement ? event.target : document.body,
        "Escape"
      );
    };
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
      const fader =
        tv && slider && (upright || slider.closest("[data-volume]"))
          ? slider
          : null;
      const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
      const choice = target?.closest<HTMLElement>(
        '[data-slot="toggle-group-item"]'
      );
      const choices = [
        ...(choice
          ?.closest('[data-slot="toggle-group"]')
          ?.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]') ??
          []),
      ].filter(visible);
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
      if (
        fader &&
        (event.key === "Enter" ||
          (event.key === "Escape" && adjusting === fader))
      )
        adjust(adjusting === fader ? null : fader);
      else if (
        event.key.startsWith("Arrow") &&
        ((choice &&
          choices.at(
            event.key === "ArrowDown" || event.key === "ArrowRight" ? -1 : 0
          ) === choice) ||
          (fader && !(vertical === upright && adjusting === fader)) ||
          (tv &&
            vertical &&
            ((slider && !fader) ||
              target?.matches(
                'input:not([role="combobox"], [type="range"])'
              ))) ||
          (tv &&
            target?.matches(
              '[role="combobox"][aria-expanded="false"], button[aria-haspopup="menu"][aria-expanded="false"]'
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
    let press: {
      target: HTMLElement;
      hold: ReturnType<typeof startHold>;
    } | null = null;
    const okDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      if (press && event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      press?.hold.release();
      press = null;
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
      press = {
        target,
        hold: startHold(() => document.hasFocus() && openItemMenu(target)),
      };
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
      if (
        event.key === "Escape" ||
        (isTvPresentation() && event.key === "BrowserBack")
      ) {
        if (lastVisible(portals)) return;
        event.preventDefault();
        if (isInNotice(target)) {
          target?.blur();
          return;
        }
        const localBack = [
          ...navigationScope().querySelectorAll<HTMLButtonElement>(
            "[data-back]"
          ),
        ].find(visible);
        if (localBack) localBack.click();
        else back();
        return;
      }
      if (
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      if (
        target?.isContentEditable ||
        target?.closest(
          'input, textarea, select, video, audio, [role="combobox"], [role="listbox"], [role="menu"], [role="slider"]'
        )
      )
        return;
      if (!isTvPresentation() && window.getSelection()?.isCollapsed === false)
        return;
      if (!isTvPresentation() && target?.matches("[data-player-surface]"))
        return;
      if (
        target?.closest('[role="tablist"]') &&
        ["ArrowLeft", "ArrowRight"].includes(event.key)
      )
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
