import {
  Button,
  Spinner,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "@avoid.quest/ui";
import { useNavigate } from "@tanstack/react-router";
import { Check, RefreshCw, ChevronLeft } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  useNativeInputBufferPreference,
  useNativeInputChannelPreference,
} from "@/audio-settings";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { DeviceIcon } from "@/components/DeviceIcon";
import { Problem } from "@/components/Problem";
import { errorText } from "@/error-text";
import { ignore } from "@/ignore";
import { inOrder } from "@/in-order";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { couchApp } from "@/session/native-context";
import { useSessionGate } from "@/session/session-context";
import { playsNow } from "@/session/where-it-plays";
import { failed } from "@/toasts";

import {
  nativeInputChannelMap,
  nativeInputChannelPreference,
} from "../../../shared/audio-settings";
import type { AudioInput, CaptureSource } from "../../../shared/capture";
import {
  defaultLiveFrameRate,
  type LiveMetadata,
  type LiveSource,
  type LiveVideoFrameRate,
  type LiveVideoQuality,
} from "../../../shared/live-input";
import { Fold, Quality, Setting } from "./Fold";
import { CaptureBufferSelect, CaptureChannelsSelect } from "./LiveInput";
import { LiveField } from "./LiveMetadata";
import { Pictures } from "./Pictures";
import {
  firstTargets,
  playsThere,
  playThere,
  selectionOf,
  shareTargets,
  surfaceName,
  takesShare,
  type ShareKind,
} from "./share";

const isRefused = (reason: unknown) =>
  reason instanceof Error && reason.message.includes("wasn't allowed");

const nameElsewhere = ({ intent, kind, metadata }: LiveSource) => {
  if (intent === "live" && metadata?.title) return metadata.title;
  if (kind === "microphone") return "an audio input";
  return kind === "system-audio" ? "its sound" : "a screen or window";
};

function InputChoice({
  inputs,
  hasDefault,
  isListing,
  value,
  disabled,
  onValueChange,
}: {
  inputs: AudioInput[] | null;
  hasDefault: boolean;
  isListing: boolean;
  value: string;
  disabled: boolean;
  onValueChange: (value: string) => void;
}) {
  const named = (inputs ?? [])
    .filter((input) => input.deviceId !== "default")
    .map((input, index) => ({
      value: input.deviceId,
      label: input.label || `Audio input ${index + 1}`,
    }));
  const options = [
    ...(hasDefault ? [{ value: "default", label: "System default" }] : []),
    ...named,
  ];
  if (!options.length)
    return isListing ? (
      <p className="text-body text-muted-foreground flex items-center gap-2 px-1 py-3">
        <Spinner aria-hidden="true" />
        Finding inputs…
      </p>
    ) : null;
  return (
    <div className="max-h-56 overflow-y-auto">
      <ChoiceGroup
        label="Audio input"
        orientation="vertical"
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        options={options}
      />
    </div>
  );
}

export function ShareForm({
  kind,
  canShareSound,
  title,
  onBack,
  onDone,
}: {
  kind: ShareKind;
  canShareSound: boolean;
  title: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const {
    state,
    connected,
    localHost,
    startLive,
    endLive,
    liveAudioInputs,
    liveSharing,
    run,
    command,
  } = useSessionGate();
  const navigate = useNavigate();
  const here = deviceId();
  const [isSoundLive, setIsSoundLive] = useState(false);
  const isLive =
    localHost &&
    (!!kind.inputs || (kind.capture === "system-audio" && isSoundLive));
  const [sources, setSources] = useState<CaptureSource[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [inputs, setInputs] = useState<AudioInput[] | null>(null);
  const [inputId, setInputId] = useState(isLive ? "" : "default");
  const nativeBuffer = useNativeInputBufferPreference();
  const nativeChannels = useNativeInputChannelPreference();
  const inputChannels = isLive
    ? inputs?.find((input) => input.deviceId === inputId)?.nativeChannels
    : undefined;
  const channelPreference = nativeInputChannelPreference(
    nativeChannels.value,
    inputChannels ?? 2
  );
  const [sound, setSound] = useState(canShareSound);
  const [quality, setQuality] = useState<LiveVideoQuality>("1080p");
  const [frameRate, setFrameRate] =
    useState<LiveVideoFrameRate>(defaultLiveFrameRate);
  const [metadata, setMetadata] = useState<LiveMetadata>({});
  const [pending, setPending] = useState(false);
  const [listing, setListing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const lists = !!couchApp?.captureSources && !kind.inputs;
  const pictures =
    kind.pictures && sources?.filter((source) => source.kind === kind.pictures);
  const source = pictures
    ? pictures.find((item) => item.id === sourceId)
    : undefined;
  const devices = shareTargets(state, here);
  const [targets, setTargets] = useState<string[] | null>(null);
  const wanted = targets ?? (isLive ? [] : firstTargets(state, kind, here));
  const waitsForPlace =
    !isLive && !targets && !wanted.length && devices.length > 0;
  const takes = (device: (typeof devices)[number]) =>
    takesShare(device, kind, sound);
  const chosen = devices.filter(
    (device) => wanted.includes(device.id) && takes(device)
  );
  const elsewhere = state?.liveSources?.find((item) => item.deviceId === here);
  const available = connected && !pending && !listing;
  const isChosen = kind.pictures
    ? !lists || !!source
    : kind.inputs
      ? !isLive || !!inputId
      : !lists || !!sources?.some((item) => item.kind === "screen");
  const ready = available && !elsewhere && isChosen && !waitsForPlace;

  const starting = useRef(false);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A share that hasn't begun when somebody leaves is given up.
  useEffect(
    () => () => {
      if (starting.current && !liveSharing.current())
        void endLive().catch(ignore);
    },
    [endLive, liveSharing]
  );

  const checkAccess = async () => {
    setBlocked(
      (await couchApp?.captureAccess?.(kind.capture).catch(() => null)) ?? null
    );
  };
  const look = async (work: () => Promise<void>) => {
    if (listing || pending) return;
    setListing(true);
    setError(null);
    await work().catch(async (reason: unknown) => {
      setError(errorText(reason));
      await checkAccess();
    });
    setListing(false);
  };
  const findPictures = () =>
    look(async () => {
      const next = (await couchApp?.captureSources?.()) ?? [];
      setSources(next);
      const first =
        kind.pictures === "screen" &&
        next.find((item) => item.kind === "screen");
      setSourceId((previous) =>
        next.some((item) => item.id === previous)
          ? previous
          : first
            ? first.id
            : ""
      );
      if (next.length) setBlocked(null);
      else await checkAccess();
    });
  const findInputs = () =>
    look(async () => {
      starting.current = true;
      const next = await liveAudioInputs(isLive).finally(() => {
        starting.current = false;
      });
      setInputs(next);
      setBlocked(null);
      setInputId((previous) =>
        next.some((input) => input.deviceId === previous)
          ? previous
          : isLive
            ? ""
            : "default"
      );
      if (!next.length)
        setError(
          "No microphone or line-in found. Connect one, then try again."
        );
    });
  const canFind = lists || !!kind.inputs;
  const find = () => void (lists ? findPictures() : findInputs());
  const findAgain = useEffectEvent(() => {
    if (canFind) find();
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system lists its screens, windows and inputs once somebody wants to share one.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- The form says that it looks from the moment it opens.
    findAgain();
  }, []);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Who comes back from the system's settings may have allowed it.
  useEffect(() => {
    if (!blocked) return;
    const again = () => findAgain();
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [blocked]);

  const start = async () => {
    starting.current = true;
    const started = await startLive({
      ...selectionOf(kind, {
        source,
        sources: sources ?? undefined,
        audioDeviceId: inputId,
        quality,
        frameRate,
        sound,
      }),
      ...(isLive ? { intent: "live", metadata } : {}),
      ...(inputChannels && inputChannels > 2
        ? { nativeChannelMap: nativeInputChannelMap(channelPreference) }
        : {}),
    }).finally(() => {
      starting.current = false;
    });
    const sharing = liveSharing.current();
    const surface = kind.pictures && sharing && surfaceName(sharing);
    if (surface)
      await command({
        type: "updateLiveMetadata",
        sourceId: started.id,
        metadata: { title: surface },
      }).catch(ignore);
    onDone();
    if (!chosen.length) {
      void navigate({ to: "/" });
      return;
    }
    let playing = false;
    await inOrder(chosen, async (device) => {
      const [play, ...unmute] = playThere(device, started);
      const isThere: boolean = playing
        ? await command(play).then(
            () => true,
            (reason: unknown) => {
              failed(`Couldn't play on ${device.name}`, reason);
              return false;
            }
          )
        : await run(play);
      playing ||= isThere;
      if (isThere) await inOrder(unmute, run);
    });
  };
  const share = async () => {
    if (!ready) return;
    setPending(true);
    setError(null);
    await start().catch(async (reason: unknown) => {
      if (!couchApp && !kind.inputs && isRefused(reason)) return;
      setError(errorText(reason));
      await checkAccess();
    });
    setPending(false);
  };

  const what = kind.inputs
    ? "inputs"
    : kind.pictures === "window"
      ? "windows"
      : "screens";
  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void share();
      }}
    >
      <div
        data-share-head
        data-nav-row
        className="flex items-center justify-between"
      >
        <button
          data-share-back
          type="button"
          aria-label={`Back from ${title}`}
          className="text-body flex min-h-11 cursor-pointer items-center gap-1 rounded-md pr-4 text-left font-semibold"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" className="size-5 shrink-0" />
          {title}
        </button>
        {canFind && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Look for ${what} again`}
            title={`Look for ${what} again`}
            disabled={!available}
            onClick={find}
          >
            {listing ? (
              <Spinner aria-hidden="true" />
            ) : (
              <RefreshCw aria-hidden="true" />
            )}
          </Button>
        )}
      </div>
      {blocked ? (
        <Problem
          className="px-1"
          error={`${kind.pictures ? "Couch can't see your screens and windows. " : ""}${blocked}`}
        >
          {couchApp?.openCaptureSettings && (
            <Button
              type="button"
              variant="link"
              size="inline"
              className="touch:my-0 touch:min-h-11"
              onClick={() =>
                void couchApp
                  ?.openCaptureSettings?.(kind.capture)
                  .catch((reason: unknown) => setError(errorText(reason)))
              }
            >
              Open System Settings
            </Button>
          )}
        </Problem>
      ) : (
        lists &&
        kind.pictures && (
          <Pictures
            label={kind.pictures === "window" ? "Windows" : "Screens"}
            sources={pictures || undefined}
            isListing={listing}
            value={sourceId}
            onValueChange={setSourceId}
            disabled={!available}
          />
        )
      )}
      {!lists && !kind.inputs && (
        <p className="text-meta text-muted-foreground px-1">
          {kind.pictures
            ? "Your browser asks which one."
            : "Your browser asks for a tab or a screen. Turn on its sound there: only the sound is shared."}
        </p>
      )}
      {kind.inputs && (
        <InputChoice
          inputs={inputs}
          hasDefault={!isLive}
          isListing={listing}
          value={inputId}
          disabled={!available}
          onValueChange={setInputId}
        />
      )}
      {kind.capture === "system-audio" && localHost && (
        <Setting
          label="Live"
          htmlFor="share-live"
          help="Everybody joins on their own device, and sets their own volume"
        >
          <Switch
            id="share-live"
            checked={isSoundLive}
            disabled={pending}
            onCheckedChange={setIsSoundLive}
          />
        </Setting>
      )}
      {isLive && (
        <div className="grid gap-2">
          <LiveField
            of="title"
            value={metadata}
            onChange={setMetadata}
            disabled={!connected || pending}
          />
          <LiveField
            of="description"
            value={metadata}
            onChange={setMetadata}
            disabled={!connected || pending}
          />
        </div>
      )}
      {devices.length > 0 && (
        <div className="grid gap-1.5 px-1">
          <h3 id="share-play-on" className="text-meta text-muted-foreground">
            {isLive
              ? "Also on speakers here"
              : waitsForPlace
                ? "Choose where it plays"
                : "Play on"}
          </h3>
          <div className="max-h-40 overflow-y-auto">
            <ToggleGroup
              multiple
              aria-labelledby="share-play-on"
              loopFocus={false}
              spacing={1.5}
              className="w-full flex-wrap"
              value={chosen.map((device) => device.id)}
              disabled={pending}
              onValueChange={setTargets}
            >
              {devices.map((device) => {
                const playing = playsThere(state, device.id);
                return (
                  <ToggleGroupItem
                    key={device.id}
                    value={device.id}
                    tone={chosen.includes(device) ? "default" : "muted"}
                    // oxlint-disable-next-line shadcn/no-restyle -- Filled whether chosen or not, as its check says it; kit fills only what is chosen.
                    className="min-h-control bg-secondary hover:bg-secondary-hover aria-pressed:bg-secondary data-pressed:bg-secondary h-auto max-w-full whitespace-normal"
                    disabled={!takes(device)}
                    title={takes(device) ? undefined : "Private"}
                  >
                    {chosen.includes(device) ? (
                      <Check aria-hidden="true" className="mr-0.5" />
                    ) : (
                      <DeviceIcon device={device} className="mr-0.5" />
                    )}
                    <span
                      className={cn(
                        "grid min-w-0 text-left wrap-anywhere",
                        playing && "py-1"
                      )}
                    >
                      {device.name}
                      {playing && (
                        <span className="text-meta text-muted-foreground line-clamp-1">
                          {playsNow(playing)}
                        </span>
                      )}
                    </span>
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </div>
        </div>
      )}
      <div className="grid empty:hidden">
        {kind.pictures && (
          <>
            <Setting
              label={
                couchApp?.captureSources
                  ? "With this computer's sound"
                  : "With its sound"
              }
              htmlFor="share-sound"
              help={
                !canShareSound
                  ? "This computer can't share its sound"
                  : couchApp?.captureSources
                    ? kind.pictures === "window" &&
                      "Everything it plays, not only this window"
                    : "Turn it on where your browser asks"
              }
            >
              <Switch
                id="share-sound"
                checked={sound}
                disabled={pending || !canShareSound}
                onCheckedChange={setSound}
              />
            </Setting>
            <Quality
              quality={quality}
              frameRate={frameRate}
              disabled={pending}
              onQuality={setQuality}
              onFrameRate={setFrameRate}
            />
          </>
        )}
        {!!inputChannels && (
          <Fold
            label="Input"
            value={`${inputChannels > 2 ? `Channels ${channelPreference}, ` : ""}${nativeBuffer.value} frames`}
          >
            {inputChannels > 2 && (
              <Setting label="Channels" htmlFor="share-capture-channels">
                <CaptureChannelsSelect
                  id="share-capture-channels"
                  channels={inputChannels}
                  value={channelPreference}
                  disabled={!available}
                  onValueChange={nativeChannels.save}
                />
              </Setting>
            )}
            <Setting label="Buffer" htmlFor="share-capture-buffer">
              <CaptureBufferSelect
                id="share-capture-buffer"
                value={nativeBuffer.value}
                disabled={!available}
                onValueChange={nativeBuffer.save}
              />
            </Setting>
            <Problem
              className="px-1"
              error={nativeBuffer.error || nativeChannels.error}
            />
          </Fold>
        )}
      </div>
      {elsewhere && (
        <Problem
          className="px-1"
          error={`This device already shares ${nameElsewhere(elsewhere)} from another window. Stop that first.`}
        />
      )}
      <Problem className="px-1" error={!blocked && error} />
      <div className="grid gap-1">
        <Button type="submit" className="w-full" disabled={!ready}>
          {pending ? (
            <>
              <Spinner />
              Starting…
            </>
          ) : (
            "Start sharing"
          )}
        </Button>
        {pending && (
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={onDone}
          >
            Cancel
          </Button>
        )}
      </div>
      <output className="sr-only">
        {pending
          ? "Starting sharing…"
          : listing && kind.inputs
            ? "Finding inputs…"
            : ""}
      </output>
    </form>
  );
}
