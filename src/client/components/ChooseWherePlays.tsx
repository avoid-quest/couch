import { useEffect, useRef, useState } from "react";
import { Play, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHandle, SheetTitle } from "@/components/ui/sheet";
import { DeviceCell, MixerKey, busyWith, type Channel } from "@/components/MixerKeys";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { useArtworkPicture } from "@/components/AmbientLight";
import { closeChoose, useChooseRequest, type ChooseRequest } from "@/components/choose-view";
import { itemRows, usePlayChoice } from "@/components/PlayOnPlaces";
import { cn } from "@/lib/utils";
import { ChoiceGroups } from "@/sections/shell/MixerGroups";
import { Folds } from "@/sections/shell/DeskRows";
import type { PlayerSide } from "@/sections/shell/player-side";
import { useOptionalSessionGate } from "@/session/session-context";
import {
  choiceSummary,
  firstChoice,
  lackingLabel,
  lacksIt,
  offlineNames,
  type Choice,
  type ChoiceRow,
} from "@/session/where-it-plays";

/**
 * Choose where it plays, in the player's column with the page dimmed (the desk's sheet on a phone), from Play on's last
 * line: the item on one line, the groups, every device with the same keys, the sentence of what makes way, then Play
 * or Resume; its × (Escape, a remote's Back) cancels. Nothing plays until Play.
 */
export function ChooseLayer({ side, phone }: { side: PlayerSide; phone: boolean }) {
  const request = useChooseRequest();
  if (!request) return null;
  if (phone)
    return (
      <Sheet open onOpenChange={(open) => !open && closeChoose()}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          showCloseButton={false}
          className="now-playing lit-panel max-h-[calc(100dvh-2.75rem)] gap-0 overflow-hidden px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <SheetHandle />
          <SheetTitle className="sr-only">Choose where it plays</SheetTitle>
          <Choose key={request.title} request={request} phone />
        </SheetContent>
      </Sheet>
    );
  // A modal in the player's column: focus stays inside, and Escape (a remote's Back) or a press on the dimmed page
  // cancels it. Its keys take the focus as it opens, and `from` takes it back as it closes (closeChoose).
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && closeChoose()}>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[rgb(8_6_10/55%)]" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        className={cn(
          "now-playing fixed top-3 bottom-3 z-40 flex w-(--side-player-width) flex-col justify-end outline-none",
          side === "left" ? "left-3" : "right-3",
        )}
      >
        <DialogPrimitive.Title className="sr-only">Choose where it plays</DialogPrimitive.Title>
        <Choose key={request.title} request={request} />
      </DialogPrimitive.Content>
    </DialogPrimitive.Root>
  );
}

function Choose({ request, phone = false }: { request: ChooseRequest; phone?: boolean }) {
  const session = useOptionalSessionGate();
  const state = session?.state;
  const rows = state ? itemRows(state, request) : [];
  // What this device can play, as Play would; those rows lead, and keep their places while you choose.
  const [choice, setChoice] = useState<Choice>(() => firstChoice(rows));
  // What the last group asked that can't play now, said beside Play until the choice changes by hand.
  const [left, setLeft] = useState<string[]>([]);
  const play = usePlayChoice(request);
  const box = useRef<HTMLDivElement>(null);
  // It opens on the first key a press can change, never on Close or on Play.
  useEffect(() => {
    box.current
      ?.querySelector<HTMLElement>("button[data-mixer-key]")
      ?.focus({ preventScroll: true });
  }, []);
  if (!state || !session) return null;
  const connected = session.connected;
  const summary = choiceSummary(state, rows, choice);
  const usable = rows.filter(
    (row) => row.device.online && (row.picture.enabled || row.sound.enabled),
  );
  const unusable = rows.filter(
    (row) => row.device.online && !row.picture.enabled && !row.sound.enabled,
  );
  const lacking = unusable.filter(lacksIt),
    privately = unusable.filter((row) => !lacksIt(row));
  const offline = rows.filter((row) => !row.device.online);
  const turn = (id: string, channel: Channel) => {
    setLeft([]);
    setChoice(({ [id]: was = { picture: false, sound: false }, ...others }) => {
      const now = { ...was, [channel]: !was[channel] };
      return now.picture || now.sound ? { ...others, [id]: now } : others;
    });
  };
  const verb = request.verb ?? "Play";
  // Where first, then what it changes for what plays now.
  const [lead, detail] = summary.ready
    ? [
        summary.lines.at(-1)?.replace(/^Plays/, verb === "Resume" ? "Resumes" : "Plays"),
        summary.lines.length > 1 ? summary.lines[0] : "",
      ]
    : [summary.lines[0], `Nothing plays until ${verb}.`];
  const device = (row: ChoiceRow) => {
    const chosen = choice[row.device.id];
    const on = (channel: Channel) => !!chosen?.[channel] && row[channel].enabled;
    const busy = busyWith(state.playbacks, row.device.id);
    const key = (channel: Channel) => (
      <MixerKey
        device={row.device}
        channel={channel}
        on={on(channel)}
        control={row[channel]}
        disabled={!connected}
        onPress={() => turn(row.device.id, channel)}
      />
    );
    return (
      <li
        key={row.device.id}
        data-nav-row
        className="flex min-h-(--desk-row) min-w-0 items-center gap-1"
      >
        <span className="min-w-0 flex-1 py-1">
          <DeviceCell
            device={row.device}
            status={row.status}
            busy={busy && row.status.includes("Playing") ? busy : undefined}
            active={!!chosen}
          />
        </span>
        {!request.pictureOnly && key("sound")}
        {!request.audioOnly && key("picture")}
      </li>
    );
  };
  return (
    <div ref={box} className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3.5 py-1 pr-3.5 pl-1">
        <ItemPicture
          thumbnail={request.thumbnail}
          title={request.title}
          ratio={request.audioOnly ? 1 : 16 / 9}
        />
        <span className="grid min-w-0 gap-0.5">
          <b className="line-clamp-2 font-heading text-[1.0625rem] leading-[1.375rem] font-semibold">
            {request.title}
          </b>
          {request.detail && (
            <span className="truncate text-meta text-muted-foreground">{request.detail}</span>
          )}
        </span>
      </div>
      <section
        aria-label="Choose where it plays"
        className={cn(
          "flex min-h-0 flex-col",
          phone ? "mt-2" : "desk lit-panel mt-3 px-3.5 pt-1.5 pb-2",
        )}
      >
        <div className="flex h-10 shrink-0 items-center justify-between pl-0.5">
          <b className="font-heading text-[1.0625rem] font-semibold">Choose where it plays</b>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close"
            title="Close"
            onClick={closeChoose}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        <div className="-mx-2 min-h-0 shrink overflow-y-auto overscroll-contain px-2 [scrollbar-width:none]">
          <ChoiceGroups
            state={state}
            connected={connected}
            rows={rows}
            choice={choice}
            onChoose={(next, out) => {
              setChoice(next);
              setLeft(out);
            }}
          />
          <ul aria-label="Devices" className="grid">
            {usable.map(device)}
          </ul>
          <Folds
            folds={[
              { label: lackingLabel(!!request.pictureOnly), names: offlineNames(lacking) },
              { label: "Private now", names: offlineNames(privately) },
              { label: "Offline", names: offlineNames(offline) },
            ]}
          />
        </div>
        <div className="shrink-0 border-t pt-1">
          <p
            id="choose-where-it-plays-summary"
            role="status"
            className="grid gap-1 pt-2.5 pb-1 text-meta text-muted-foreground [overflow-wrap:anywhere]"
          >
            <span className="empty:hidden">
              {[detail, left.length > 0 && `Left out: ${left.join(", ")}.`]
                .filter(Boolean)
                .join(" ")}
            </span>
            <b className="font-semibold text-foreground">{lead}</b>
          </p>
          <div data-nav-row className="flex items-center gap-2 py-1.5">
            <Button
              disabled={!connected || !summary.ready}
              aria-describedby="choose-where-it-plays-summary"
              onClick={() => {
                closeChoose();
                play(choice);
              }}
            >
              <Play aria-hidden="true" className="fill-current" />
              {verb}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * The item's picture beside its title, whole at its own shape (`ratio`, its kind's, until it loads): its artwork (a
 * station's logo), else a plate with its letter, never its title.
 */
function ItemPicture({
  thumbnail,
  title,
  ratio: fallback,
}: {
  thumbnail?: string;
  title: string;
  ratio: number;
}) {
  const shown = useArtworkPicture(thumbnail, true);
  const [measure, ratio] = useArtRatio(shown ?? undefined, fallback);
  return (
    <span
      ref={measure}
      style={{ aspectRatio: Math.min(Math.max(ratio, 2 / 3), 16 / 9) }}
      className="block h-18 shrink-0 overflow-hidden rounded-sm shadow-[0_0.75rem_1.5rem_-0.75rem_rgb(0_0_0/80%)]"
    >
      <MediaArtwork
        bare={!!thumbnail && shown === undefined}
        thumbnail={shown ?? undefined}
        title={title}
        named
        className="size-full aspect-auto object-contain"
      />
    </span>
  );
}
