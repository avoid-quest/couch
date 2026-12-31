import { useEffect, useRef, useState } from "react";
import { Button } from "@avoid.quest/ui";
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
import { useShell } from "@/sections/shell/shell-context";
import { supportsWebVideoQuality, videoQualityOptions } from "@/video-quality";
import { isMediaFileUrl } from "../../../shared/media";
import { linkTarget, type VideoQuality } from "../../../shared/providers";
import type { Props } from "./SearchPanel";
import { useFirstVerb } from "./useFirstVerb";
import { ButtonLink } from "@/components/ButtonLink";
import type { PlayOutput } from "../../../shared/play-on";
import type { PlayHow } from "@/sections/home/HomePage";

/**
 * A pasted link that isn't a list, on the results page: where it plays, at a quality, Play, Queue or Play next (a file
 * of media plays as itself, linkAction); Open page where Couch's provider opens it. A station's page plays its station
 * (focused first on the TV), else opens in the browser.
 */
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
  const [pending, setPending] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setPending(false);
    return () => controller.abort();
  }, [props.origin, props.token, props.connected]);
  const { hostname, pathname } = new URL(url);
  const target = linkTarget(url);
  const station = useLinkStation(props, url, target);
  // An offline Twitch channel only opens.
  const plays = linkPlays(target, useChannelLive(props, url, target));
  const shell = useShell();
  async function send(verb: LinkVerb, on?: PlayOutput[]) {
    if (!props.onCommand || pending || !lifetime.current) return;
    const signal = lifetime.current.signal;
    setPending(true);
    // The command reports its own failure on the page.
    try {
      if (
        (await props.onCommand(linkAction(url, target, verb, quality, {}, on))) &&
        !signal.aborted
      )
        onDone();
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  // One press plays the station once, as one press sends the link once.
  async function playStation(radio: NonNullable<typeof station>, playNow = true, how?: PlayHow) {
    if (pending || !lifetime.current) return;
    const signal = lifetime.current.signal;
    setPending(true);
    try {
      if ((await shell.enqueueRadio(radio, playNow, how)) && !signal.aborted) onDone();
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  const navigation = useDetailNavigation();
  const disabled = !props.connected || pending;
  const root = useRef<HTMLElement>(null);
  useFirstVerb(root, !!station && !disabled && props.canPlay, url);
  return (
    <section ref={root} className="max-w-3xl space-y-4">
      <h1 className="sr-only">{hostname + pathname}</h1>
      {/* A file of media plays as itself, at its own quality. */}
      {plays && supportsWebVideoQuality(url) && (!!target || !isMediaFileUrl(url)) && (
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
        {/* Open shows only where Couch's provider opens the link; a Twitch VOD still plays as a webpage. */}
        {station && (
          <PlayButton
            pageFirst
            size="default"
            title={station.name}
            label={`Play ${station.name}`}
            what=""
            disabled={disabled || !props.canPlay}
            onPlay={() => void playStation(station)}
            actions={[
              {
                label: "Play on",
                soundOnly: true,
                disabled: disabled || !props.canPlay,
                playOn: (on) => void playStation(station, true, { on }),
              },
              {
                label: "Play next",
                disabled,
                run: () => void playStation(station, false, { placement: "next" }),
              },
              { label: "Queue", disabled, run: () => void playStation(station, false) },
            ]}
          />
        )}
        {station === null && (
          <ButtonLink variant="outline" href={url} target="_blank" rel="noopener noreferrer">
            Open in browser
          </ButtonLink>
        )}
        {target && target.shape !== "station" && (
          <Button
            variant="outline"
            onClick={() => navigation.open(collectionLocation({ provider: target.provider, url }))}
          >
            Open page
          </Button>
        )}
        {plays && (
          <PlayButton
            size="default"
            title={hostname + pathname}
            label="Play"
            disabled={disabled || !props.canPlay || !props.onCommand}
            onPlay={() => void send("play")}
            actions={linkWays(target, send, {
              disabled: disabled || !props.onCommand,
              canPlay: props.canPlay,
            })}
          />
        )}
        {/^https?:\/\/[^/]*streamingcommunity/i.test(url) && props.onManageSources && (
          <Button variant="ghost" onClick={() => props.onManageSources?.("streaming-community")}>
            StreamingCommunity settings
          </Button>
        )}
      </div>
    </section>
  );
}
