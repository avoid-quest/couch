import { useContext } from "react";
import { cn } from "@/lib/utils";
import { levelOf } from "@/playback-status";
import { SessionGateContext } from "@/session/gate-context";

/** Three bars that say sound is coming out, as high as the text; flat while it doesn't. They stand still. */
export function Level({ moving, className }: { moving: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-level={moving ? "moving" : "flat"}
      className={cn("level", className)}
    >
      <span />
      <span />
      <span />
    </span>
  );
}

/** The level of an item in a list, by its addresses (levelOf): null unless it is what plays. */
export function useLevel(sources: string | readonly (string | undefined)[] | undefined) {
  const gate = useContext(SessionGateContext);
  if (!sources || !gate) return null;
  return levelOf(gate.state, gate.connected, typeof sources === "string" ? [sources] : sources);
}

/** The level on the picture of what plays. Only while sound comes out: flat bars read as a "…". */
export function ArtLevel({ level }: { level: "moving" | "flat" | null }) {
  if (level !== "moving") return null;
  return (
    <span className="absolute top-1.5 left-1.5 z-10 grid size-6 place-items-center rounded-sm bg-black/65 text-meta text-white">
      <Level moving />
    </span>
  );
}
