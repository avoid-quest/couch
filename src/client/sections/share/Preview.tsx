import { createElement } from "react";

import { shareSign } from "@/components/share-sign";
import { cn } from "@/lib/utils";
import type { LiveSharing } from "@/session/live";

export function Preview({
  sharing,
  className,
}: {
  sharing: LiveSharing;
  className?: string;
}) {
  if (!sharing.stream.getVideoTracks().length) {
    return (
      <span
        className={cn(
          "grid aspect-square place-items-center rounded-md",
          className
        )}
      >
        {createElement(shareSign(sharing.source), {
          "aria-hidden": "true",
          className: "size-4.5",
        })}
      </span>
    );
  }
  return (
    <video
      muted
      autoPlay
      playsInline
      aria-hidden="true"
      ref={(video) => {
        if (video && video.srcObject !== sharing.stream)
          video.srcObject = sharing.stream;
      }}
      className={cn("bg-muted aspect-video object-contain", className)}
    />
  );
}
