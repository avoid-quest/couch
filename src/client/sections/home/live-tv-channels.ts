import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { apiSend } from "@/api/client";
import { iptvLogoQuery } from "@/api/iptv";
import { usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { formatClock } from "@/time-format";
import { failed } from "@/toasts";

import type { GuideChannel, GuideRow } from "../../../shared/iptv";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";

export const channelMeta = (channel: GuideRow, group = "") =>
  [
    channel.now?.title,
    channel.next && `${formatClock(channel.next.start)} ${channel.next.title}`,
    !group && channel.group,
  ]
    .filter(Boolean)
    .join(", ");

export function useChannelActions() {
  const { credentials, available } = useShell();
  const { connected, queue } = useSessionGate();
  const { play } = usePlayOn();
  const { mutate, isPending } = useMutation({
    mutationFn: ({
      channel,
      how,
      on,
    }: {
      channel: GuideChannel;
      how: "play" | "next" | "queue";
      on?: PlayOutput[];
    }) =>
      how === "play"
        ? play(
            (on) =>
              apiSend(
                credentials,
                `/api/iptv/channels/${channel.id}/play${playOnQuery(on)}`
              ),
            on
          )
        : queue(() =>
            apiSend(credentials, `/api/iptv/channels/${channel.id}/${how}`)
          ),
    onError: (reason, request) =>
      failed(
        request.how === "play" ? "Couldn't play" : "Couldn't queue",
        reason,
        {
          retry: wasAnswered(reason) ? () => mutate(request) : undefined,
        }
      ),
  });
  return useCallback(
    (
      channel: GuideChannel
    ): { disabled: boolean; play: () => void; menu: MenuAction[] } => {
      const disabled = !available || isPending;
      const play = (on?: PlayOutput[]) => mutate({ channel, how: "play", on });
      return {
        disabled,
        play: () => play(),
        menu: [
          { label: "Play", disabled, run: () => play() },
          { label: "Play on", disabled, playOn: play },
          {
            label: "Play next",
            disabled: !connected || isPending,
            run: () => mutate({ channel, how: "next" }),
          },
          {
            label: "Queue",
            disabled: !connected || isPending,
            run: () => mutate({ channel, how: "queue" }),
          },
        ],
      };
    },
    [available, connected, isPending, mutate]
  );
}

export function useChannelLogo(channel: GuideChannel) {
  const { credentials } = useShell();
  const logo = useQuery({
    ...iptvLogoQuery(credentials, channel.id),
    enabled: channel.hasLogo,
  });
  const [src, setSrc] = useState<string>();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser keeps a picture's address until it is given back.
  useEffect(() => {
    if (!logo.data) return;
    const url = URL.createObjectURL(logo.data);
    // oxlint-disable-next-line react/set-state-in-effect -- The address has to be made and given back in one place.
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [logo.data]);
  return src;
}
