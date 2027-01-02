import { useEffect, useEffectEvent, useState } from "react";

import { CommandGroup, CommandItem } from "@/components/ui/command";
import { collectionLocation } from "@/detail-navigation";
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

export function useStationPress<Station>(
  url: string,
  station: Station | null | undefined,
  onFound: (station: Station | null) => void
) {
  const [pressed, setPressed] = useState<string | null>(null);
  if (pressed !== null && pressed !== url) setPressed(null);
  const isWaiting = pressed === url;
  const open = useEffectEvent((found: Station | null) => {
    setPressed(null);
    onFound(found);
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A station that somebody already pressed plays once its source answers.
  useEffect(() => {
    if (!isWaiting || station === undefined) return;
    // oxlint-disable-next-line react/set-state-in-effect -- One press gets one answer, also when the source is asked again.
    open(station);
  }, [isWaiting, station]);
  return [isWaiting, () => setPressed(url)] as const;
}

const lead = "min-h-11! text-body! font-medium tv:min-h-14! tv:text-heading!";

function LinkItem({
  verb,
  label,
  what,
  note,
  isLead = false,
  disabled,
  onSelect,
}: {
  verb: string;
  label: string;
  what?: string | false;
  note?: string | false;
  isLead?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      value={`link:${verb}`}
      disabled={disabled}
      onSelect={onSelect}
      className={isLead ? lead : undefined}
    >
      <span className="shrink-0">{label}</span>
      {what && (
        <span className="text-muted-foreground min-w-0 truncate font-normal">
          {what}
        </span>
      )}
      {note && (
        <span className="text-muted-foreground ml-auto shrink-0 font-normal">
          {note}
        </span>
      )}
    </CommandItem>
  );
}

function StationItem({
  url,
  where,
  station,
  connected,
  onPlayStation,
}: {
  url: string;
  where: string;
  station: RadioStation | null | undefined;
  connected: boolean;
  onPlayStation: (station: RadioStation) => void;
}) {
  const openInBrowser = () => window.open(url, "_blank", "noopener,noreferrer");
  const [isWaiting, waitForStation] = useStationPress(url, station, (found) => {
    if (found) onPlayStation(found);
    else openInBrowser();
  });
  if (station === null)
    return (
      <LinkItem
        isLead
        verb="play"
        label="Open in browser"
        what={where}
        onSelect={openInBrowser}
      />
    );
  return (
    <LinkItem
      isLead
      verb="play"
      label="Play"
      what={station?.name ?? (isWaiting ? "Finding the station…" : where)}
      disabled={!connected}
      onSelect={station ? () => onPlayStation(station) : waitForStation}
    />
  );
}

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
  const where = url.replace(/^https?:\/\//iu, "");
  const shape = target?.shape ?? "atom";
  const isPage = shape === "page" && !live;
  const choose = plays && (
    <CommandItem value="query" onSelect={onSearch}>
      Choose how to play
    </CommandItem>
  );
  if (shape === "station")
    return (
      <CommandGroup>
        <StationItem
          url={url}
          where={where}
          station={station}
          connected={connected}
          onPlayStation={onPlayStation}
        />
        {choose}
      </CommandGroup>
    );
  const open = target && (
    <LinkItem
      isLead={isPage}
      verb="open"
      label="Open"
      what={isPage && where}
      note={live === false && "Offline"}
      onSelect={() =>
        onOpen(collectionLocation({ provider: target.provider, url }))
      }
    />
  );
  const verb = (value: LinkVerb, label: string) => {
    const queued = value === "play" ? 0 : list.queued;
    return (
      <LinkItem
        isLead={value === "play" && !isPage}
        verb={value}
        label={label}
        what={value === "play" && (list.title ?? where)}
        note={shape === "playlist" && listLimit(list.count, queued)}
        disabled={!connected}
        onSelect={() => onLink(value, list)}
      />
    );
  };
  const isList = shape === "playlist";
  const all = (label: "Play all" | "Queue all") => listLabel(label, list.count);
  return (
    <CommandGroup>
      {isPage && open}
      {(isList || plays) && verb("play", isList ? all("Play all") : "Play")}
      {shape !== "page" && verb("queue", isList ? all("Queue all") : "Queue")}
      {shape !== "page" && verb("next", "Play next")}
      {!isPage && open}
      {shape !== "atom" &&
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
        ))}
      {choose}
    </CommandGroup>
  );
}
