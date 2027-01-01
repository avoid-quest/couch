import { useFullscreen } from "@avoid.quest/ui/video";

import { isTvPresentation } from "@/session/presentation";
import { failed } from "@/toasts";

export const usePlayerFullscreen = () =>
  useFullscreen({
    isOff: isTvPresentation(),
    window: (window.couchApp?.fullScreen && window.couchApp) || undefined,
    onError: (reason) => failed("Couldn't change fullscreen.", reason),
  });
