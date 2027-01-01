import { useMemo } from "react";

import { shareSign } from "@/components/share-sign";
import { metaLine } from "@/media-caption";
import { joinHere } from "@/sections/share/share";
import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";

import {
  heldOutOf,
  liveTitle,
  type LiveSource,
} from "../../../shared/live-input";
import type { SearchHit } from "./SearchOnlineResults";

export function useLiveSourceHits(query: string): SearchHit[] {
  const { state, connected, run } = useSessionGate();
  const ownerOf = (source: LiveSource) =>
    source.deviceId === deviceId()
      ? undefined
      : state?.devices?.find((device) => device.id === source.deviceId)?.name;
  const owners = state?.liveSources?.map(ownerOf).join();
  const isMuted = state?.devices?.find(
    (device) => device.id === deviceId()
  )?.muted;
  return useMemo(
    () =>
      (state?.liveSources ?? [])
        .filter((source) =>
          [source.name, liveTitle(source), source.metadata?.description].some(
            (text) =>
              text
                ?.toLocaleLowerCase()
                .includes(query.trim().toLocaleLowerCase())
          )
        )
        .map((source) => {
          const live = source.intent === "live";
          const publisher = live && heldOutOf(source) === deviceId();
          const disabled = !connected || publisher;
          const primary = publisher ? "Sharing" : live ? "Join" : "Play";
          const play = () => {
            void (live
              ? joinHere(run, state, source)
              : run({ type: "playLive", sourceId: source.id }));
          };
          return {
            id: `live:${source.id}`,
            source: "Shared sources",
            title: liveTitle(source),
            meta: metaLine(
              live && "Live",
              source.metadata?.description,
              source.video && !source.audio && "without sound",
              ownerOf(source)
            ),
            sign: shareSign(source),
            kind: "Stream",
            live: true,
            video: source.video,
            primary: { label: primary, disabled, run: play },
            actions: [
              { label: primary, disabled, run: play },
              {
                label: "Play on",
                disabled: !connected,
                sharingDeviceId: heldOutOf(source),
                liveAudio: live,
                oneDevice: true,
                playOn: ([output]) => {
                  void run({
                    type: "playLive",
                    sourceId: source.id,
                    deviceId: output!.deviceId,
                  });
                },
              },
              ...(live
                ? []
                : [
                    {
                      label: "Play next",
                      disabled: !connected,
                      run: () => {
                        void run({
                          type: "playLive",
                          sourceId: source.id,
                          playNow: false,
                          placement: "next",
                        });
                      },
                    },
                    {
                      label: "Queue",
                      disabled: !connected,
                      run: () => {
                        void run({
                          type: "playLive",
                          sourceId: source.id,
                          playNow: false,
                        });
                      },
                    },
                  ]),
            ],
          };
        }),
    [state?.liveSources, owners, isMuted, connected, run, query]
  );
}
