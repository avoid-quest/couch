import { useMediaQuery } from "@avoid.quest/ui";

/** Wider than a phone held upright. */
export const useRoomForText = () => useMediaQuery("(min-width: 40rem)");
/** A desktop wide enough for a volume beside the bar's other tools. */
export const useWideDesktop = () => useMediaQuery("(min-width: 1280px) and (pointer: fine)");
/** Room for two columns, whatever points at them. */
export const useWide = () => useMediaQuery("(min-width: 1024px)");
