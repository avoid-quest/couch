import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@avoid.quest/ui";
import type { RefObject } from "react";

import { LayerHeader } from "@/components/Layer";

const help = [
  ["K / Space", "Play or pause"],
  ["Hold Space", "Play at 2× while held in the player"],
  ["< / >", "Slower / faster in the player"],
  ["J / L", "Back / forward 10 seconds"],
  ["← / →", "Back / forward 5 seconds in the player"],
  ["↑ / ↓", "Raise / lower volume in the player"],
  ["0–9", "Jump to 0–90%"],
  ["M", "Mute or unmute"],
  ["C", "Toggle subtitles"],
  ["F", "Toggle fullscreen in the player"],
  ["I", "Show or hide info in the player"],
  ["Shift + N", "Next"],
  ["H / S", "Home / Saved"],
  ["/", "Search"],
  [",", "Settings"],
  ["P / Q", "Player / Up next"],
  ["Esc", "Close panel or go back"],
  ["?", "Keyboard shortcuts"],
];

export default function KeyboardShortcutsDialog({
  open,
  onOpenChange,
  openerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openerRef: RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- A long list leaves the page around it in sight.
        className="max-h-[calc(85dvh/var(--interface-scale))]"
        finalFocus={() =>
          openerRef.current !== document.body && openerRef.current
        }
      >
        <LayerHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts work in the player, and while browsing. Typing and open
            panels keep their own keys, and Space and the arrows leave a focused
            control alone.
          </DialogDescription>
        </LayerHeader>
        <dl className="divide-y text-sm">
          {help.map(([keys, label]) => (
            <div
              key={keys}
              className="flex items-center justify-between gap-6 py-2"
            >
              <dt>{label}</dt>
              <dd className="shrink-0">
                <kbd className="text-muted-foreground font-sans">{keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
