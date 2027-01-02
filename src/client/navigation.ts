import { useEffect, useEffectEvent } from "react";

import type { NavigationKey } from "../shared/protocol";
import {
  allOf,
  asRemote,
  box,
  controlsIn,
  entry,
  focus,
  isLocalOnly,
  lastVisible,
  navigationScope,
  portals,
  rendered,
  sliders,
  visible,
} from "./focus-controls";
import { startHold } from "./hold";
import { moveFocus } from "./move-focus";
import { isTvPresentation } from "./session/presentation";
import { isInNotice } from "./toasts";

export { sliders } from "./focus-controls";
export const isByKeys = () =>
  document.documentElement.hasAttribute("data-keyboard");
export const openLayer =
  ':is([role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="popover-content"], [data-slot="select-content"])[data-open]';
let adjusting: HTMLElement | null = null;
export function adjust(fader: HTMLElement | null) {
  adjusting?.removeAttribute("data-adjusting");
  adjusting = fader;
  fader?.setAttribute("data-adjusting", "");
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

const arrows = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
} as const;
type Arrow = keyof typeof arrows;
type TvKey = Exclude<NavigationKey, "home" | "info" | "back">;
const isArrow = (key: TvKey): key is Arrow => key in arrows;
const takesEnter =
  'input[role="combobox"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="slider"], input[type="range"], [aria-roledescription="sortable"]';
const takesText =
  '[role="combobox"][aria-expanded="false"], input:not([role="combobox"], [type="range"]), textarea, [contenteditable="true"]';
const isUpright = (slider: Element | null | undefined) =>
  slider?.getAttribute("aria-orientation") === "vertical";

function focusedIn(scope: HTMLElement) {
  const active = document.activeElement;
  return active instanceof HTMLElement &&
    scope.contains(active) &&
    visible(active)
    ? active
    : undefined;
}

function pictureWithFocus(scope: HTMLElement) {
  const picture = scope.querySelector<HTMLElement>("[data-player-surface]");
  const active = document.activeElement;
  const isBare =
    active === document.body &&
    !!scope.querySelector("[data-player-band][inert]");
  return active === picture || isBare ? picture : null;
}

function otherTab(target: HTMLElement, step: number) {
  const list = target.closest('[role="tablist"]');
  if (!list || !target.matches('[role="tab"]')) return undefined;
  const tabs = allOf('[role="tab"]', list);
  const index = tabs.indexOf(target);
  return tabs
    .slice(1)
    .map((_, at) => tabs.at((index + step * (at + 1)) % tabs.length))
    .find((tab) => tab && visible(tab) && !isLocalOnly(tab));
}

function pressOk(target: HTMLElement, isMenu: boolean) {
  if (isMenu && target.matches("[data-item-menu]")) {
    sendKey(target, "ContextMenu");
    openItemMenu(target);
  } else if (target.closest(takesEnter)) sendKey(target, "Enter");
  else target.click();
}

function pressArrow(target: HTMLElement, key: Arrow) {
  const slider = target.closest(sliders);
  const isAcross = isUpright(slider) === (key === "left" || key === "right");
  if ((slider && isAcross) || target.closest(takesText)) moveFocus(arrows[key]);
  else sendKey(target, arrows[key]);
}

function land(scope: HTMLElement) {
  const target = entry(controlsIn(scope)) ?? scope;
  focus(target);
  return target;
}

function goTo(key: TvKey, scope: HTMLElement, isRemote: boolean) {
  const picture = pictureWithFocus(scope);
  if (picture) {
    sendKey(picture, isArrow(key) ? arrows[key] : "Enter");
    return;
  }
  const focused = focusedIn(scope);
  const isHidden = isRemote && !!focused && isLocalOnly(focused);
  if (focused && focused !== scope && !isHidden) {
    if (isArrow(key)) pressArrow(focused, key);
    else pressOk(focused, key === "menu");
    return;
  }
  if (isHidden && !isArrow(key)) return;
  const tab =
    isHidden && (key === "left" || key === "right")
      ? otherTab(focused, key === "left" ? -1 : 1)
      : undefined;
  if (tab) {
    focus(tab);
    return;
  }
  const landed = land(scope);
  if (!isArrow(key)) pressOk(landed, key === "menu");
}

export function applyTvNavigation(key: NavigationKey, remote = true) {
  if (key === "home" || key === "info") return false;
  const isLocal =
    remote &&
    key !== "back" &&
    allOf(portals).some((element) => isLocalOnly(element) && rendered(element));
  if (isLocal) return true;
  asRemote(remote, () => {
    document.documentElement.setAttribute("data-keyboard", "");
    const scope = navigationScope();
    if (key !== "back") {
      goTo(key, scope, remote);
      return;
    }
    const focused = focusedIn(scope);
    sendKey(focused && focused !== scope ? focused : land(scope), "Escape");
  });
  return true;
}

const isPlain = (event: KeyboardEvent) =>
  !event.defaultPrevented &&
  !event.isComposing &&
  !event.shiftKey &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey;
const elementAt = ({ target }: Event) =>
  target instanceof HTMLElement ? target : null;
const keep = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
};

function backIsEscape(event: KeyboardEvent) {
  if (
    event.key !== "BrowserBack" ||
    !isTvPresentation() ||
    event.defaultPrevented
  )
    return;
  keep(event);
  sendKey(elementAt(event) ?? document.body, "Escape");
}

function isLastChoice(target: HTMLElement | null, key: string) {
  const choice = target?.closest<HTMLElement>(
    '[data-slot="toggle-group-item"]'
  );
  const group = choice?.closest('[data-slot="toggle-group"]');
  if (!choice || !group) return false;
  const choices = allOf('[data-slot="toggle-group-item"]', group).filter(
    visible
  );
  const isOnwards = key === "ArrowDown" || key === "ArrowRight";
  return choices.at(isOnwards ? -1 : 0) === choice;
}

function faderAt(target: HTMLElement | null) {
  const slider = target?.closest<HTMLElement>(sliders);
  return isTvPresentation() &&
    slider &&
    (isUpright(slider) || slider.closest("[data-volume]"))
    ? slider
    : null;
}

function leavesByArrow(
  target: HTMLElement | null,
  fader: HTMLElement | null,
  key: string
) {
  if (!key.startsWith("Arrow")) return false;
  if (isLastChoice(target, key)) return true;
  const isVertical = key === "ArrowUp" || key === "ArrowDown";
  if (fader && (adjusting !== fader || isVertical !== isUpright(fader)))
    return true;
  if (!isTvPresentation() || !target) return false;
  const isCrossed =
    isVertical &&
    ((!fader && !!target.closest(sliders)) ||
      target.matches('input:not([role="combobox"], [type="range"])'));
  return (
    isCrossed ||
    target.matches(
      '[role="combobox"][aria-expanded="false"], button[aria-haspopup="menu"][aria-expanded="false"]'
    )
  );
}

function leaveControl(event: KeyboardEvent) {
  if (!isPlain(event)) return;
  const target = elementAt(event);
  const fader = faderAt(target);
  const isAdjusting = !!fader && adjusting === fader;
  if (
    event.key === "Escape" &&
    isAdjusting &&
    fader.closest("[data-volume]") &&
    fader.closest('[data-slot="popover-content"]')
  ) {
    adjust(null);
    return;
  }
  if (
    fader &&
    (event.key === "Enter" || (event.key === "Escape" && isAdjusting))
  )
    adjust(isAdjusting ? null : fader);
  else if (leavesByArrow(target, fader, event.key)) moveFocus(event.key);
  else return;
  keep(event);
}

function holdOk() {
  let press: {
    target: HTMLElement;
    hold: ReturnType<typeof startHold>;
  } | null = null;
  return {
    down: (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      if (press && event.repeat) {
        keep(event);
        return;
      }
      press?.hold.release();
      press = null;
      const target = elementAt(event);
      if (
        !target?.matches("[data-item-menu]:not(:disabled)") ||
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
    },
    up: (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !press) return;
      keep(event);
      const { target, hold } = press;
      press = null;
      if (hold.release()) target.click();
    },
    end: () => press?.hold.release(),
  };
}

function goBack(event: KeyboardEvent, onBack: () => void) {
  if (lastVisible(portals)) return;
  event.preventDefault();
  const target = elementAt(event);
  if (isInNotice(target)) {
    target?.blur();
    return;
  }
  const own = allOf("[data-back]", navigationScope()).find(visible);
  if (own) own.click();
  else onBack();
}

const ownArrows =
  'input, textarea, select, video, audio, [role="combobox"], [role="listbox"], [role="menu"], [role="slider"]';
function keepsArrow(target: HTMLElement | null, key: string) {
  const isSideways = key === "ArrowLeft" || key === "ArrowRight";
  if (target?.isContentEditable || target?.closest(ownArrows)) return true;
  if (isSideways && target?.closest('[role="tablist"]')) return true;
  return (
    !isTvPresentation() &&
    (window.getSelection()?.isCollapsed === false ||
      !!target?.matches("[data-player-surface]"))
  );
}

function goByKey(event: KeyboardEvent, onBack: () => void) {
  if (!isPlain(event)) return;
  const { key } = event;
  if (key === "Escape" || (isTvPresentation() && key === "BrowserBack"))
    goBack(event, onBack);
  else if (
    Object.values<string>(arrows).includes(key) &&
    !keepsArrow(elementAt(event), key)
  ) {
    event.preventDefault();
    moveFocus(key);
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
    const release = (event: FocusEvent) => {
      if (event.target === adjusting) adjust(null);
    };
    const keydown = (event: KeyboardEvent) => goByKey(event, () => back());
    const ok = holdOk();
    window.addEventListener("keydown", keyboard, true);
    window.addEventListener("keydown", backIsEscape, true);
    window.addEventListener("keydown", leaveControl, true);
    window.addEventListener("keydown", ok.down, true);
    window.addEventListener("keyup", ok.up, true);
    window.addEventListener("focusout", release, true);
    window.addEventListener("focusout", returnFocus, true);
    const letGo = isTvPresentation() ? keepFocus() : undefined;
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("keydown", keyboard, true);
      window.removeEventListener("keydown", backIsEscape, true);
      window.removeEventListener("keydown", leaveControl, true);
      window.removeEventListener("keydown", ok.down, true);
      window.removeEventListener("keyup", ok.up, true);
      ok.end();
      window.removeEventListener("focusout", release, true);
      window.removeEventListener("focusout", returnFocus, true);
      letGo?.();
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keydown);
    };
  }, []);
}
