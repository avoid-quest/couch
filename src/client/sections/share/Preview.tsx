import { shareSign } from "@/components/share-sign";
import { cn } from "@/lib/utils";
import type { LiveSharing } from "@/session/live";

/** A silent picture of what goes out, from the capture the page already holds; a sound's sign where there is none. */
export function Preview({ sharing, className }: { sharing: LiveSharing; className?: string }) {
  if (!sharing.stream.getVideoTracks().length) {
    const Icon = shareSign(sharing.source);
    return (
      <span className={cn("grid aspect-square place-items-center rounded-full", className)}>
        <Icon aria-hidden="true" className="size-4.5" />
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
        if (video && video.srcObject !== sharing.stream) video.srcObject = sharing.stream;
      }}
      className={cn("aspect-video bg-muted object-contain", className)}
    />
  );
}
