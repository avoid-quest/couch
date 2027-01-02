import { useContext } from "react";

import { cn } from "@/lib/utils";
import { levelOf } from "@/playback-status";
import { SessionGateContext } from "@/session/gate-context";

export function Level({
  moving,
  className,
}: {
  moving: boolean;
  className?: string;
}) {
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

export function useLevel(
  sources: string | readonly (string | undefined)[] | undefined
) {
  const gate = useContext(SessionGateContext);
  if (!sources || !gate) return null;
  return levelOf(
    gate.state,
    gate.connected,
    typeof sources === "string" ? [sources] : sources
  );
}

export function ArtLevel({ level }: { level: "moving" | "flat" | null }) {
  if (level !== "moving") return null;
  return (
    <span className="text-meta bg-media/65 text-on-media absolute top-1.5 left-1.5 z-10 grid size-6 place-items-center rounded-sm">
      <Level moving />
    </span>
  );
}
