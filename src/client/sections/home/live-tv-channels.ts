import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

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
  const action = useMutation({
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
          retry: wasAnswered(reason) ? () => action.mutate(request) : undefined,
        }
      ),
  });
  const disabled = !available || action.isPending;
  return (
    channel: GuideChannel
  ): { disabled: boolean; play: () => void; menu: MenuAction[] } => ({
    disabled,
    play: () => action.mutate({ channel, how: "play" }),
    menu: [
      {
        label: "Play",
        disabled,
        run: () => action.mutate({ channel, how: "play" }),
      },
      {
        label: "Play on",
        disabled,
        playOn: (on) => action.mutate({ channel, how: "play", on }),
      },
      {
        label: "Play next",
        disabled: !connected || action.isPending,
        run: () => action.mutate({ channel, how: "next" }),
      },
      {
        label: "Queue",
        disabled: !connected || action.isPending,
        run: () => action.mutate({ channel, how: "queue" }),
      },
    ],
  });
}

export function useChannelLogo(channel: GuideChannel) {
  const { credentials } = useShell();
  const logo = useQuery({
    ...iptvLogoQuery(credentials, channel.id),
    enabled: channel.hasLogo,
  });
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (!logo.data) return;
    const url = URL.createObjectURL(logo.data);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [logo.data]);
  return src;
}
