const focusable =
  'button, a[href], input, select, textarea, [tabindex="0"], [role="option"], [role^="menuitem"]';
export const portals =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"]';
export const sliders = '[role="slider"], input[type="range"]';
export const lineAtTop = '[data-notice="top"]';
export const navigationRow = '[data-nav-row], [data-slot="field"]';
const localOnly = "[data-tv-local-only], .tv-local-only";

let isRemote = false;
export function asRemote<Result>(remote: boolean, work: () => Result) {
  const before = isRemote;
  isRemote = remote;
  try {
    return work();
  } finally {
    isRemote = before;
  }
}

export const isLocalOnly = (element: Element) => !!element.closest(localOnly);
export const isOpenToAll = (element: Element) =>
  !isRemote || !isLocalOnly(element);

export const rendered = (element: HTMLElement) =>
  !element.closest('[hidden], [data-closed]:not([data-slot="collapsible"])') &&
  element.getClientRects().length > 0 &&
  getComputedStyle(element).visibility !== "hidden";
export const visible = (element: HTMLElement) =>
  rendered(element) &&
  !element.closest('[inert], [aria-hidden="true"]') &&
  !element.matches(':disabled, [aria-disabled="true"]');

export const allOf = (selector: string, within: ParentNode = document) => [
  ...within.querySelectorAll<HTMLElement>(selector),
];
export const lastVisible = (selector: string) =>
  allOf(selector).filter(visible).at(-1);
export const navigationScope = () =>
  lastVisible(portals) ??
  lastVisible("[data-tv-navigation-scope]") ??
  document.querySelector<HTMLElement>(".watch-mode") ??
  document.body;

export const controlsIn = (scope: HTMLElement) =>
  allOf(focusable, scope).filter(
    (element) =>
      visible(element) &&
      !element.closest(lineAtTop) &&
      isOpenToAll(element) &&
      !element.matches('[role="tablist"], [role="tabpanel"]') &&
      (element.tabIndex >= 0 ||
        element.matches('[role="option"], [role^="menuitem"]'))
  );
export const entry = (controls: HTMLElement[]) =>
  controls.find((element) => element.matches("[data-page-first]")) ??
  controls.find((element) => element.closest("[data-page]")) ??
  controls[0];

export const box = (element: Element) =>
  (
    element.closest(':is([data-slot="slider"], [data-slot="seek-bar"])') ??
    element
  ).getBoundingClientRect();

export function focus(element: HTMLElement | undefined) {
  if (!element) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}
