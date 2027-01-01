import { useEffect, useEffectEvent, useState } from "react";

import { CommandGroup, CommandItem } from "@/components/ui/command";
import { collectionLocation } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import {
  linkPlays,
  listLabel,
  useChannelLive,
  listLimit,
  useLinkStation,
  usePastedList,
  type LinkVerb,
} from "@/pasted-link";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useSessionGate } from "@/session/session-context";

import { linkTarget } from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";

export function PaletteLink({
  url,
  connected,
  onOpen,
  onLink,
  onPlayStation,
  onHome,
  onSearch,
}: {
  url: string;
  connected: boolean;
  onOpen: (href: string) => void;
  onLink: (verb: LinkVerb, list: { title?: string; count?: number }) => void;
  onPlayStation: (station: RadioStation) => void;
  onHome: (run: () => void) => void;
  onSearch: () => void;
}) {
  const { credentials } = useSessionGate();
  const homeVerb = useHomeVerb();
  const target = linkTarget(url);
  const list = usePastedList(credentials, url, target);
  const station = useLinkStation(credentials, url, target);
  const live = useChannelLive(credentials, url, target);
  const plays = linkPlays(target, live);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const waiting = waitingFor === url;
  if (waitingFor && waitingFor !== url) setWaitingFor(null);
  const openFound = useEffectEvent((found: RadioStation | null) => {
    setWaitingFor(null);
    if (found) onPlayStation(found);
    else window.open(url, "_blank", "noopener,noreferrer");
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A station that somebody already pressed plays once its source answers.
  useEffect(() => {
    if (!waiting || station === undefined) return;
    // oxlint-disable-next-line react/set-state-in-effect -- One press gets one answer, also when the source is asked again.
    openFound(station);
  }, [waiting, station]);
  const where = url.replace(/^https?:\/\//i, "");
  const shape = target?.shape ?? "atom";
  const lead = "min-h-11! text-body! font-medium tv:min-h-14! tv:text-heading!";
  const open = target && (
    <CommandItem
      value="link:open"
      className={cn(shape === "page" && !live && lead)}
      onSelect={() =>
        onOpen(collectionLocation({ provider: target.provider, url }))
      }
    >
      <span className="shrink-0">Open</span>
      {shape === "page" && !live && (
        <span className="text-muted-foreground min-w-0 truncate font-normal">
          {where}
        </span>
      )}
      {live === false && (
        <span className="text-muted-foreground ml-auto shrink-0 font-normal">
          Offline
        </span>
      )}
    </CommandItem>
  );
  const verb = (value: LinkVerb, label: string, className?: string) => (
    <CommandItem
      value={`link:${value}`}
      disabled={!connected}
      onSelect={() => onLink(value, list)}
      className={className}
    >
      <span className="shrink-0">{label}</span>
      {value === "play" && (
        <span className="text-muted-foreground min-w-0 truncate font-normal">
          {list.title ?? where}
        </span>
      )}
      {shape === "playlist" &&
        listLimit(list.count, value === "play" ? 0 : list.queued) && (
          <span className="text-muted-foreground ml-auto shrink-0 font-normal">
            {listLimit(list.count, value === "play" ? 0 : list.queued)}
          </span>
        )}
    </CommandItem>
  );
  const home =
    shape !== "atom" &&
    list.url &&
    list.title &&
    homeVerb({ url: list.url, title: list.title }).map(({ label, run }) => (
      <CommandItem
        key="home"
        value="link:home"
        onSelect={() => run && onHome(run)}
      >
        {label}
      </CommandItem>
    ));
  const choose = plays && (
    <CommandItem value="query" onSelect={onSearch}>
      Choose how to play
    </CommandItem>
  );
  if (shape === "station")
    return (
      <CommandGroup>
        {station && (
          <CommandItem
            value="link:play"
            disabled={!connected}
            onSelect={() => onPlayStation(station)}
            className={lead}
          >
            <span className="shrink-0">Play</span>
            <span className="text-muted-foreground min-w-0 truncate font-normal">
              {station.name}
            </span>
          </CommandItem>
        )}
        {station === undefined && (
          <CommandItem
            value="link:play"
            disabled={!connected}
            onSelect={() => setWaitingFor(url)}
            className={lead}
          >
            <span className="shrink-0">Play</span>
            <span className="text-muted-foreground min-w-0 truncate font-normal">
              {waiting ? "Finding the station…" : where}
            </span>
          </CommandItem>
        )}
        {station === null && (
          <CommandItem
            value="link:play"
            onSelect={() => window.open(url, "_blank", "noopener,noreferrer")}
            className={lead}
          >
            <span className="shrink-0">Open in browser</span>
            <span className="text-muted-foreground min-w-0 truncate font-normal">
              {where}
            </span>
          </CommandItem>
        )}
        {choose}
      </CommandGroup>
    );
  return (
    <CommandGroup>
      {shape === "page" && !live && open}
      {shape === "playlist" ? (
        <>
          {verb("play", listLabel("Play all", list.count), lead)}
          {verb("queue", listLabel("Queue all", list.count))}
        </>
      ) : (
        <>
          {plays &&
            verb("play", "Play", shape === "page" && !live ? undefined : lead)}
          {shape !== "page" && verb("queue", "Queue")}
        </>
      )}
      {shape !== "page" && verb("next", "Play next")}
      {(shape !== "page" || live) && open}
      {home}
      {choose}
    </CommandGroup>
  );
}
