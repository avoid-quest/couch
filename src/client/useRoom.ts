import { useMediaQuery } from "@avoid.quest/ui";

export const useRoomForText = () => useMediaQuery("(min-width: 40rem)");
export const useWideDesktop = () =>
  useMediaQuery("(min-width: 1280px) and (pointer: fine)");
export const useWide = () => useMediaQuery("(min-width: 1024px)");
