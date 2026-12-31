import { Airplay, AudioLines, Cable, Monitor, Volume2, type LucideIcon } from "lucide-react";
import type { LiveSource } from "../../shared/live-input";

const signs: Record<LiveSource["kind"], LucideIcon> = {
  screen: Monitor,
  "system-audio": Volume2,
  microphone: Cable,
  airplay: Airplay,
};
/** What stands for a share or a Live wherever others have their picture: it has none. */
export const shareSign = ({ intent, kind }: Pick<LiveSource, "intent" | "kind">) =>
  intent === "live" ? AudioLines : signs[kind];
