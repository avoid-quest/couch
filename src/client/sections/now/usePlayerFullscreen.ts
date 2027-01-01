import { useFullscreen } from "@avoid.quest/ui/video";
import { isTvPresentation } from "@/session/presentation";
import { failed } from "@/toasts";

// In the app, fullscreen is the window's own. The TV is always fullscreen.
export const usePlayerFullscreen = () =>
  useFullscreen({
    isOff: isTvPresentation(),
    window: (window.couchApp?.fullScreen && window.couchApp) || undefined,
    onError: (reason) => failed("Couldn't change fullscreen.", reason),
  });
