import { useCallback, useEffect, useRef, useState } from "react";
import { isTvPresentation } from "@/session/presentation";
import { failed } from "@/toasts";

// In the app, fullscreen is the window's own, which the system's green button and menu also change, so the button
// always shows what the window is. A browser tab uses the page's Fullscreen API. The TV is always fullscreen.
export function usePlayerFullscreen() {
  const app = window.couchApp?.fullScreen && window.couchApp;
  const supported = !isTvPresentation() && (!!app || document.fullscreenEnabled === true);
  const [fullscreen, setFullscreen] = useState(!app && !!document.fullscreenElement);
  // Whether the player itself made the window full screen: only then does leaving the player leave it, so a full
  // screen chosen with the system's green button or menu stays.
  const entered = useRef(false);
  // A tab's pending request, which leaving the player waits for: until it settles there is no full screen to leave.
  const request = useRef<Promise<void>>(undefined);

  useEffect(() => {
    if (!supported) return;
    const follow = (value: boolean) => {
      if (!value) entered.current = false;
      setFullscreen(value);
    };
    if (app) {
      void app.fullScreen?.().then(follow);
      return app.onFullScreen?.(follow);
    }
    const refresh = () => follow(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", refresh);
    return () => document.removeEventListener("fullscreenchange", refresh);
  }, [app, supported]);

  const change = useCallback(
    async (enter: boolean) => {
      if (!supported) return;
      // Owned from the request on, so leaving the player while it enters still leaves it.
      const owned = entered.current;
      entered.current = enter;
      try {
        if (app) await app.fullScreen?.(enter);
        else if (!enter) {
          await request.current?.catch(() => {});
          if (document.fullscreenElement) await document.exitFullscreen();
        }
        // Fullscreen the document so portaled playback sheets stay available.
        else if (!document.fullscreenElement)
          await (request.current = document.documentElement.requestFullscreen());
      } catch (reason) {
        entered.current = owned;
        failed("Couldn't change fullscreen.", reason);
      }
    },
    [app, supported],
  );
  const exit = useCallback(() => (entered.current ? change(false) : undefined), [change]);

  return {
    supported,
    fullscreen,
    toggle: () => change(!fullscreen),
    exit,
  };
}
