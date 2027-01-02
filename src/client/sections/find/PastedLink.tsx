import { Button, ButtonLink } from "@avoid.quest/ui";
import { useRef } from "react";

import { ChoiceGroup } from "@/components/ChoiceGroup";
import { PlayButton } from "@/components/PlayButton";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { collectionLocation, useDetailNavigation } from "@/detail-navigation";
import {
  linkAction,
  linkPlays,
  linkWays,
  useChannelLive,
  useLinkStation,
  type LinkVerb,
} from "@/pasted-link";
import type { PlayHow } from "@/sections/home/HomePage";
import { useShell } from "@/sections/shell/shell-context";
import { supportsWebVideoQuality, videoQualityOptions } from "@/video-quality";

import { isMediaFileUrl } from "../../../shared/media";
import type { PlayOutput } from "../../../shared/play-on";
import { linkTarget, type VideoQuality } from "../../../shared/providers";
import type { Props } from "./SearchPanel";
import { useFirstVerb } from "./useFirstVerb";
import { usePress } from "./usePress";

export function PastedLink({
  url,
  quality,
  onQualityChange,
  onDone,
  ...props
}: Props & {
  url: string;
  quality: VideoQuality;
  onQualityChange: (quality: VideoQuality) => void;
  onDone: () => void;
}) {
  const { pending, press } = usePress(props, onDone);
  const { hostname, pathname } = new URL(url);
  const target = linkTarget(url);
  const station = useLinkStation(props, url, target);
  const plays = linkPlays(target, useChannelLive(props, url, target));
  const shell = useShell();
  const { onCommand } = props;
  const send = (verb: LinkVerb, on?: PlayOutput[]) => {
    if (onCommand)
      void press(() =>
        onCommand(linkAction(url, target, verb, quality, {}, on))
      );
  };
  const playStation = (
    radio: NonNullable<typeof station>,
    playNow = true,
    how?: PlayHow
  ) => void press(() => shell.enqueueRadio(radio, playNow, how));
  const navigation = useDetailNavigation();
  const disabled = !props.connected || pending;
  const root = useRef<HTMLElement>(null);
  useFirstVerb(root, !!station && !disabled && props.canPlay, url);
  return (
    <section ref={root} className="max-w-3xl space-y-4">
      <h1 className="sr-only">{hostname + pathname}</h1>
      {plays &&
        supportsWebVideoQuality(url) &&
        (!!target || !isMediaFileUrl(url)) && (
          <SettingsSection>
            <SettingsRow label="Quality">
              <ChoiceGroup
                label="Video quality"
                value={quality}
                onValueChange={onQualityChange}
                disabled={disabled}
                options={videoQualityOptions}
              />
            </SettingsRow>
          </SettingsSection>
        )}
      <div className="flex flex-wrap gap-2">
        {station && (
          <PlayButton
            pageFirst
            title={station.name}
            label={`Play ${station.name}`}
            what=""
            disabled={disabled || !props.canPlay}
            onPlay={() => playStation(station)}
            actions={[
              {
                label: "Play on",
                soundOnly: true,
                disabled: disabled || !props.canPlay,
                playOn: (on) => playStation(station, true, { on }),
              },
              {
                label: "Play next",
                disabled,
                run: () => playStation(station, false, { placement: "next" }),
              },
              {
                label: "Queue",
                disabled,
                run: () => playStation(station, false),
              },
            ]}
          />
        )}
        {station === null && (
          <ButtonLink
            variant="secondary"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in browser
          </ButtonLink>
        )}
        {target && target.shape !== "station" && (
          <Button
            variant="secondary"
            onClick={() =>
              navigation.open(
                collectionLocation({ provider: target.provider, url })
              )
            }
          >
            Open page
          </Button>
        )}
        {plays && (
          <PlayButton
            title={hostname + pathname}
            label="Play"
            disabled={disabled || !props.canPlay || !props.onCommand}
            onPlay={() => send("play")}
            actions={linkWays(target, send, {
              disabled: disabled || !props.onCommand,
              canPlay: props.canPlay,
            })}
          />
        )}
        {/^https?:\/\/[^/]*streamingcommunity/iu.test(url) &&
          props.onManageSources && (
            <Button
              variant="ghost"
              onClick={() => props.onManageSources?.("streaming-community")}
            >
              StreamingCommunity settings
            </Button>
          )}
      </div>
    </section>
  );
}
