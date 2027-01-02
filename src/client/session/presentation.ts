import { couchApp } from "./native-context";

declare const COUCH_TV_OVERRIDE: boolean;

const optedIn = () => {
  const choice = new URLSearchParams(location.search).get("tv");
  try {
    if (choice) sessionStorage.setItem("couch.tv-presentation", choice);
    return sessionStorage.getItem("couch.tv-presentation") === "1";
  } catch {
    return choice === "1";
  }
};

const tv =
  couchApp?.tvPresentation === true ||
  (typeof COUCH_TV_OVERRIDE !== "undefined" && COUCH_TV_OVERRIDE && optedIn());
export const isTvPresentation = () => tv;
export const isAndroid = () =>
  /Android/iu.test(navigator.userAgent) ||
  navigator.platform === "Linux armv81";
export const isTouch = () => matchMedia("(pointer: coarse)").matches;
export const deviceKind = () =>
  tv
    ? "TV"
    : !isTouch()
      ? "computer"
      : Math.min(screen.width, screen.height) < 600
        ? "phone"
        : "tablet";
export const thisDevice = () => `this ${deviceKind()}`;
