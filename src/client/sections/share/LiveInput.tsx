import { useState, type ComponentProps } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { failed } from "@/toasts";
import { Problem } from "@/components/Problem";
import { apiSend } from "@/api/client";
import { liveAudioSettingsQuery } from "@/api/settings";
import { useNativeInputBufferPreference, useNativeInputChannelPreference } from "@/audio-settings";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@avoid.quest/ui";
import { SelectList } from "@/components/SelectList";
import type { LiveSharing } from "@/session/live";
import { useSessionGate } from "@/session/session-context";
import {
  isNativeInputBufferPreference,
  nativeInputBufferFrames,
  nativeInputBufferOptions,
  nativeInputChannelMap,
  nativeInputChannelOptions,
  type LiveAudioSettings,
} from "../../../shared/audio-settings";
import { Setting } from "./Fold";

/** The saved Live audio settings: Couch-wide, applied to every Live share and its listeners. */
function useLiveAudioSettings() {
  const { credentials, connected } = useSessionGate();
  const client = useQueryClient();
  const query = useQuery({
    ...liveAudioSettingsQuery(credentials!),
    enabled: !!credentials,
  });
  // Saves carry only the changed field and merge it into the settings current when sent, so Try again can't
  // write back another admin's later change.
  const key = liveAudioSettingsQuery(credentials!).queryKey;
  const save = useMutation({
    mutationFn: (change: Partial<LiveAudioSettings>) =>
      apiSend<LiveAudioSettings>(credentials!, "/api/settings/live-audio", {
        settings: { ...client.getQueryData<LiveAudioSettings>(key)!, ...change },
      }),
    onSuccess: (value) => client.setQueryData(key, value),
  });
  return { settings: query.data, save, query, connected };
}

function LiveSettingsStatus({ live }: { live: ReturnType<typeof useLiveAudioSettings> }) {
  const { query, save, connected } = live;
  if (query.error || save.error)
    return (
      <Problem
        what={query.error ? "These settings didn't load." : "Couldn't save this."}
        error={query.error ?? save.error}
        onRetry={() => {
          if (query.error) return query.refetch();
          if (save.variables && !save.isPending) save.mutate(save.variables);
        }}
      />
    );
  return (
    <p role="status" className="text-meta text-muted-foreground empty:hidden">
      {!connected
        ? "Reconnect to change audio settings."
        : !query.data
          ? "Loading audio settings…"
          : save.isPending
            ? "Saving audio settings…"
            : ""}
    </p>
  );
}

type CaptureSelectProps = Pick<
  ComponentProps<typeof Select<string>>,
  "value" | "disabled" | "open" | "onOpenChange"
> & { id: string; restarting?: boolean; onValueChange: (value: string) => void };

export function CaptureBufferSelect({
  id,
  restarting,
  onValueChange,
  ...props
}: CaptureSelectProps) {
  return (
    <Select {...props} onValueChange={(value) => value && onValueChange(value)}>
      <SelectTrigger
        id={id}
        aria-disabled={restarting || undefined}
        className="ml-auto w-44 max-w-full aria-disabled:opacity-50"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectList data-tv-local-only>
        {nativeInputBufferOptions.map((value) => (
          <SelectItem key={value} value={value}>
            {value} frames
          </SelectItem>
        ))}
      </SelectList>
    </Select>
  );
}

export function CaptureChannelsSelect({
  id,
  channels,
  restarting,
  onValueChange,
  ...props
}: CaptureSelectProps & { channels: number }) {
  return (
    <Select {...props} onValueChange={(value) => value && onValueChange(value)}>
      <SelectTrigger
        id={id}
        aria-disabled={restarting || undefined}
        className="ml-auto w-44 max-w-full aria-disabled:opacity-50"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectList data-tv-local-only>
        {nativeInputChannelOptions(channels).map((value) => (
          <SelectItem key={value} value={value}>
            {value}, {value.includes("/") ? "Stereo" : "Mono"}
          </SelectItem>
        ))}
      </SelectList>
    </Select>
  );
}

/** Public Sendspin options for the running share; playback timing/recovery stays upstream. */
export function LiveSettings({
  sharing,
  onCaptureChange,
}: {
  sharing: LiveSharing;
  onCaptureChange?: () => void;
}) {
  const { liveSharing } = useSessionGate();
  const live = useLiveAudioSettings();
  const { settings, save } = live;
  const nativeBuffer = useNativeInputBufferPreference();
  const nativeChannels = useNativeInputChannelPreference();
  const [restarting, setRestarting] = useState(false);
  const [opened, setOpened] = useState<"capture" | "channels" | "codec" | null>(null);
  const native = sharing.captureFormat?.native;
  const restart = (action: Parameters<typeof liveSharing.setCaptureInput>[0]) => {
    setRestarting(true);
    void liveSharing
      .setCaptureInput(action)
      .then(onCaptureChange)
      .catch((reason) => failed("Couldn't change the sound", reason))
      .finally(() => setRestarting(false));
  };
  return (
    <>
      {native && (native.inputChannels ?? 0) > 2 && (
        <Setting label="Channels" htmlFor="live-capture-channels">
          <CaptureChannelsSelect
            id="live-capture-channels"
            open={opened === "channels"}
            onOpenChange={(open) => setOpened(open && !restarting ? "channels" : null)}
            channels={native.inputChannels ?? 2}
            value={native.channelMap?.map((channel) => channel + 1).join("/") ?? "1/2"}
            disabled={!live.connected}
            restarting={restarting}
            onValueChange={(value) => {
              if (restarting) return;
              nativeChannels.save(value);
              restart({ op: "channels", channelMap: nativeInputChannelMap(value) });
            }}
          />
        </Setting>
      )}
      {native && (
        <Setting
          label="Buffer"
          htmlFor="live-capture-buffer"
          // The device's own size, when it isn't the one asked for.
          help={
            native.reportedFrames !== native.requestedFrames &&
            `The device uses ${native.reportedFrames} frames`
          }
        >
          <CaptureBufferSelect
            id="live-capture-buffer"
            open={opened === "capture"}
            onOpenChange={(open) => setOpened(open && !restarting ? "capture" : null)}
            value={String(native.requestedFrames)}
            disabled={!live.connected}
            restarting={restarting}
            onValueChange={(value) => {
              if (restarting || !isNativeInputBufferPreference(value)) return;
              nativeBuffer.save(value);
              restart({ op: "buffer", bufferFrames: nativeInputBufferFrames(value) });
            }}
          />
        </Setting>
      )}
      <Setting label="Codec" htmlFor="live-codec">
        <Select
          open={opened === "codec"}
          onOpenChange={(open) => setOpened(open && !save.isPending ? "codec" : null)}
          value={settings?.codec ?? null}
          disabled={!live.connected || !settings}
          onValueChange={(codec) => {
            if (codec && settings && !save.isPending) save.mutate({ codec });
          }}
        >
          <SelectTrigger
            id="live-codec"
            aria-disabled={save.isPending || undefined}
            className="ml-auto w-44 aria-disabled:opacity-50"
          >
            <SelectValue placeholder="Loading…" />
          </SelectTrigger>
          <SelectList data-tv-local-only>
            <SelectItem value="auto">Automatic</SelectItem>
            <SelectItem value="pcm">PCM</SelectItem>
            <SelectItem value="opus">Opus</SelectItem>
          </SelectList>
        </Select>
      </Setting>
      <p role="status" className="px-1 text-meta text-muted-foreground empty:hidden">
        {restarting ? "Restarting the input…" : ""}
      </p>
      <Problem className="px-1" error={nativeBuffer.error || nativeChannels.error} />
      <LiveSettingsStatus live={live} />
    </>
  );
}
