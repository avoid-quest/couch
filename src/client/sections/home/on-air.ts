import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  radioFavoritesListQuery,
  radioProgrammesQuery,
  radioSearchQuery,
} from "@/api/radio";
import { usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { metaLine } from "@/media-caption";
import { browserActions } from "@/original-page";
import { playbackStatus } from "@/playback-status";
import { useRadioBoundaryClock, useWakeAt } from "@/radio-clock";
import { useSave } from "@/sections/saved/save";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { useStateFor } from "@/state-for";

import {
  isRadio,
  radioNow,
  radioShows,
  freshRadioProgramme,
  radioShowLabels,
  type RadioProgrammeDetails,
  type RadioStation,
} from "../../../shared/radio";

const uniqueStations = (stations: RadioStation[]) =>
  stations.filter(
    (station, index, all) =>
      all.findIndex((other) => other.id === station.id) === index
  );

export function useOnAir(enabled = true, recent: RadioStation[] = []) {
  const { credentials, current } = useShell();
  const { connected, state } = useSessionGate();
  const favorites = useQuery({
    ...radioFavoritesListQuery(credentials),
    enabled: connected && enabled,
  });
  const builtIn = useQuery({
    ...radioSearchQuery(credentials, "avoid radio", ""),
    enabled: connected && enabled,
  });
  const stations = uniqueStations([
    ...(favorites.data?.favorites ?? []),
    ...recent,
    ...(builtIn.data?.stations ?? []),
  ]);
  const shownIds = new Set(stations.map(({ id }) => id));
  const programmesShown = connected && enabled;
  const [now, setNow] = useState(() => Date.now());
  const programmes = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: programmesShown,
    refetchInterval: 60_000,
    select: (guides) =>
      radioShows(
        Object.fromEntries(
          Object.entries(guides).filter(([id]) => shownIds.has(id))
        ),
        now
      ),
  });
  useWakeAt(programmes.data?.next ?? Infinity, now, setNow);
  const show = (id: string) => programmes.data?.shows[id] ?? null;
  const playing = (station: RadioStation) =>
    current?.kind === "radio" &&
    (current.source === `radio:${station.id}` ||
      current.source === station.url);
  return {
    stations,
    show,
    playing,
    favorites,
    builtIn,
    pending:
      enabled &&
      (favorites.isPending ||
        builtIn.isPending ||
        (programmesShown && programmes.isPending)),
    loading: enabled && (favorites.isPending || builtIn.isPending),
    meta: (station: RadioStation) => {
      const on = show(station.id);
      const rest = metaLine(
        ...(on
          ? [on.title, ...radioShowLabels(on).slice(0, 2)]
          : (station.tags?.slice(0, 2) ?? []))
      );
      if (!playing(station)) return rest;
      const status = playbackStatus(state, connected).label;
      return rest ? `${status} · ${rest}` : status;
    },
  };
}

export function useFirstStations<Station extends Pick<RadioStation, "id">>({
  pending,
  stations,
  show,
}: {
  pending: boolean;
  stations: Station[];
  show: (id: string) => unknown;
}) {
  const answered = pending ? undefined : stations.length > 0;
  const [first] = useStateFor(answered, () =>
    pending
      ? undefined
      : stations
          .toSorted((a, b) => Number(!show(a.id)) - Number(!show(b.id)))
          .slice(0, 3)
  );
  return first;
}

export function useStationMenu() {
  const { credentials, available, enqueueRadio } = useShell();
  const { connected } = useSessionGate();
  const details = useDetailNavigation();
  const { play } = usePlayOn();
  const save = useSave(credentials);
  return (station: RadioStation): MenuAction[] => {
    return [
      {
        label: "Play",
        disabled: !available,
        run: () => void enqueueRadio(station, true),
      },
      {
        label: "Details",
        run: () => details.open(itemLocation("radio", station.id)),
      },
      {
        label: "Play next",
        disabled: !connected,
        run: () => void enqueueRadio(station, false, { placement: "next" }),
      },
      {
        label: "Queue",
        disabled: !connected,
        run: () => void enqueueRadio(station, false),
      },
      save({ kind: "station", item: station }),
      ...browserActions(station.homepage),
      {
        label: "Play on",
        disabled: !available,
        soundOnly: true,
        playOn: (on) =>
          void play((where) => enqueueRadio(station, true, { on: where }), on),
      },
    ];
  };
}

export function useStationShow(): RadioProgrammeDetails | null {
  const { credentials, current, programme } = useShell();
  const { connected, state } = useSessionGate();
  const station =
    isRadio(current) && current?.source.startsWith("radio:")
      ? current.source.slice(6)
      : null;
  const programmes = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: connected && !!station,
    refetchInterval: 60_000,
    select: (guides) => (station ? guides[station] : undefined),
  });
  const now = useRadioBoundaryClock(
    programmes.data && [programmes.data],
    programme
  );
  if (
    programme &&
    programme.playbackId === state?.player.playbackId &&
    freshRadioProgramme(programme, now)
  )
    return programme;
  return station ? radioNow(programmes.data, station, now) : null;
}
