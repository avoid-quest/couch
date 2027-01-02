import {
  Button,
  Spinner,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "@avoid.quest/ui";
import { useNavigate } from "@tanstack/react-router";
import { Check, RefreshCw, ChevronLeft } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";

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

const isSourceChosen = ({
  kind,
  lists,
  isLive,
  source,
  sources,
  inputId,
}: {
  kind: ShareKind;
  lists: boolean;
  isLive: boolean;
  source?: CaptureSource;
  sources: CaptureSource[] | null;
  inputId: string;
}) => {
  if (kind.pictures) return !lists || !!source;
  if (kind.inputs) return !isLive || !!inputId;
  return !lists || !!sources?.some((item) => item.kind === "screen");
};

const shareSubject = (kind: ShareKind) =>
  kind.inputs ? "inputs" : kind.pictures === "window" ? "windows" : "screens";

const soundHelpText = (kind: ShareKind, canShareSound: boolean) => {
  if (!canShareSound) return "This computer can't share its sound";
  if (!couchApp?.captureSources) return "Turn it on where your browser asks";
  return (
    kind.pictures === "window" && "Everything it plays, not only this window"
  );
};

function ShareHead({
  title,
  what,
  canFind,
  available,
  listing,
  onBack,
  onFind,
}: {
  title: string;
  what: string;
  canFind: boolean;
  available: boolean;
  listing: boolean;
  onBack: () => void;
  onFind: () => void;
}) {
  return (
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
          onClick={onFind}
        >
          {listing ? (
            <Spinner aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
        </Button>
      )}
    </div>
  );
}

function ShareTargets({
  state,
  devices,
  chosen,
  takes,
  isLive,
  waitsForPlace,
  pending,
  onTargets,
}: {
  state: ReturnType<typeof useSessionGate>["state"];
  devices: ReturnType<typeof shareTargets>;
  chosen: ReturnType<typeof shareTargets>;
  takes: (device: ReturnType<typeof shareTargets>[number]) => boolean;
  isLive: boolean;
  waitsForPlace: boolean;
  pending: boolean;
  onTargets: (targets: string[]) => void;
}) {
  if (!devices.length) return null;
  const heading = isLive
    ? "Also on speakers here"
    : waitsForPlace
      ? "Choose where it plays"
      : "Play on";
  return (
    <div className="grid gap-1.5 px-1">
      <h3 id="share-play-on" className="text-meta text-muted-foreground">
        {heading}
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
          onValueChange={onTargets}
        >
          {devices.map((device) => {
            const playing = playsThere(state, device.id);
            const isChosen = chosen.includes(device);
            return (
              <ToggleGroupItem
                key={device.id}
                value={device.id}
                tone={isChosen ? "default" : "muted"}
                // oxlint-disable-next-line shadcn/no-restyle -- Filled whether chosen or not, as its check says it; kit fills only what is chosen.
                className="min-h-control bg-secondary hover:bg-secondary-hover aria-pressed:bg-secondary data-pressed:bg-secondary h-auto max-w-full whitespace-normal"
                disabled={!takes(device)}
                title={takes(device) ? undefined : "Private"}
              >
                {isChosen ? (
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
  );
}

function ShareCaptureSettings({
  kind,
  canShareSound,
  sound,
  quality,
  frameRate,
  pending,
  available,
  inputChannels,
  channelPreference,
  nativeBuffer,
  nativeChannels,
  onSound,
  onQuality,
  onFrameRate,
}: {
  kind: ShareKind;
  canShareSound: boolean;
  sound: boolean;
  quality: LiveVideoQuality;
  frameRate: LiveVideoFrameRate;
  pending: boolean;
  available: boolean;
  inputChannels?: number;
  channelPreference: ReturnType<typeof nativeInputChannelPreference>;
  nativeBuffer: ReturnType<typeof useNativeInputBufferPreference>;
  nativeChannels: ReturnType<typeof useNativeInputChannelPreference>;
  onSound: (value: boolean) => void;
  onQuality: (value: LiveVideoQuality) => void;
  onFrameRate: (value: LiveVideoFrameRate) => void;
}) {
  return (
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
            help={soundHelpText(kind, canShareSound)}
          >
            <Switch
              id="share-sound"
              checked={sound}
              disabled={pending || !canShareSound}
              onCheckedChange={onSound}
            />
          </Setting>
          <Quality
            quality={quality}
            frameRate={frameRate}
            disabled={pending}
            onQuality={onQuality}
            onFrameRate={onFrameRate}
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
  );
}

function ShareSourceArea({
  kind,
  blocked,
  lists,
  pictures,
  inputs,
  isLive,
  listing,
  sourceId,
  inputId,
  available,
  onSourceId,
  onInputId,
  onError,
}: {
  kind: ShareKind;
  blocked: string | null;
  lists: boolean;
  pictures?: CaptureSource[];
  inputs: AudioInput[] | null;
  isLive: boolean;
  listing: boolean;
  sourceId: string;
  inputId: string;
  available: boolean;
  onSourceId: (value: string) => void;
  onInputId: (value: string) => void;
  onError: (value: string) => void;
}) {
  return (
    <>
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
                  .catch((reason: unknown) => onError(errorText(reason)))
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
            onValueChange={onSourceId}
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
          onValueChange={onInputId}
        />
      )}
    </>
  );
}

function ShareLiveSection({
  isSystemAudio,
  localHost,
  isLive,
  isSoundLive,
  metadata,
  connected,
  pending,
  onSoundLive,
  onMetadata,
}: {
  isSystemAudio: boolean;
  localHost: boolean;
  isLive: boolean;
  isSoundLive: boolean;
  metadata: LiveMetadata;
  connected: boolean;
  pending: boolean;
  onSoundLive: (value: boolean) => void;
  onMetadata: (value: LiveMetadata) => void;
}) {
  return (
    <>
      {isSystemAudio && localHost && (
        <Setting
          label="Live"
          htmlFor="share-live"
          help="Everybody joins on their own device, and sets their own volume"
        >
          <Switch
            id="share-live"
            checked={isSoundLive}
            disabled={pending}
            onCheckedChange={onSoundLive}
          />
        </Setting>
      )}
      {isLive && (
        <div className="grid gap-2">
          <LiveField
            of="title"
            value={metadata}
            onChange={onMetadata}
            disabled={!connected || pending}
          />
          <LiveField
            of="description"
            value={metadata}
            onChange={onMetadata}
            disabled={!connected || pending}
          />
        </div>
      )}
    </>
  );
}

function ShareSubmitSection({
  elsewhere,
  blocked,
  error,
  ready,
  pending,
  listing,
  hasInputs,
  onDone,
}: {
  elsewhere?: LiveSource;
  blocked: string | null;
  error: string | null;
  ready: boolean;
  pending: boolean;
  listing: boolean;
  hasInputs: boolean;
  onDone: () => void;
}) {
  const status = pending
    ? "Starting sharing…"
    : listing && hasInputs
      ? "Finding inputs…"
      : "";
  return (
    <>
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
      <output className="sr-only">{status}</output>
    </>
  );
}

function useShareDiscovery({
  kind,
  lists,
  isLive,
  pending,
  starting,
  liveAudioInputs,
  setError,
}: {
  kind: ShareKind;
  lists: boolean;
  isLive: boolean;
  pending: boolean;
  starting: RefObject<boolean>;
  liveAudioInputs: ReturnType<typeof useSessionGate>["liveAudioInputs"];
  setError: (error: string | null) => void;
}) {
  const [sources, setSources] = useState<CaptureSource[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [inputs, setInputs] = useState<AudioInput[] | null>(null);
  const [inputId, setInputId] = useState(isLive ? "" : "default");
  const [listing, setListing] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);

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

  return {
    sources,
    sourceId,
    setSourceId,
    inputs,
    inputId,
    setInputId,
    listing,
    blocked,
    canFind,
    find,
    checkAccess,
  };
}

async function beginLiveShare({
  kind,
  source,
  sources,
  inputId,
  quality,
  frameRate,
  sound,
  isLive,
  metadata,
  inputChannels,
  channelPreference,
  chosen,
  starting,
  startLive,
  liveSharing,
  command,
  run,
  onDone,
  onNavigateHome,
}: {
  kind: ShareKind;
  source?: CaptureSource;
  sources: CaptureSource[] | null;
  inputId: string;
  quality: LiveVideoQuality;
  frameRate: LiveVideoFrameRate;
  sound: boolean;
  isLive: boolean;
  metadata: LiveMetadata;
  inputChannels?: number;
  channelPreference: ReturnType<typeof nativeInputChannelPreference>;
  chosen: ReturnType<typeof shareTargets>;
  starting: RefObject<boolean>;
  startLive: ReturnType<typeof useSessionGate>["startLive"];
  liveSharing: ReturnType<typeof useSessionGate>["liveSharing"];
  command: ReturnType<typeof useSessionGate>["command"];
  run: ReturnType<typeof useSessionGate>["run"];
  onDone: () => void;
  onNavigateHome: () => void;
}) {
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
    onNavigateHome();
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
}

function useShareTargetSelection(
  state: ReturnType<typeof useSessionGate>["state"],
  kind: ShareKind,
  here: string,
  isLive: boolean,
  sound: boolean
) {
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
  return { devices, setTargets, waitsForPlace, takes, chosen };
}

const liveInputChannels = (
  isLive: boolean,
  inputs: AudioInput[] | null,
  inputId: string
) =>
  isLive
    ? inputs?.find((input) => input.deviceId === inputId)?.nativeChannels
    : undefined;

const pictureSourcesFor = (
  kind: ShareKind,
  sources: CaptureSource[] | null,
  sourceId: string
) => {
  const pictures =
    kind.pictures && sources?.filter((item) => item.kind === kind.pictures);
  return {
    pictures: pictures || undefined,
    source: pictures?.find((item) => item.id === sourceId),
  };
};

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
  const nativeBuffer = useNativeInputBufferPreference();
  const nativeChannels = useNativeInputChannelPreference();
  const [sound, setSound] = useState(canShareSound);
  const [quality, setQuality] = useState<LiveVideoQuality>("1080p");
  const [frameRate, setFrameRate] =
    useState<LiveVideoFrameRate>(defaultLiveFrameRate);
  const [metadata, setMetadata] = useState<LiveMetadata>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lists = !!couchApp?.captureSources && !kind.inputs;
  const starting = useRef(false);
  const {
    sources,
    sourceId,
    setSourceId,
    inputs,
    inputId,
    setInputId,
    listing,
    blocked,
    canFind,
    find,
    checkAccess,
  } = useShareDiscovery({
    kind,
    lists,
    isLive,
    pending,
    starting,
    liveAudioInputs,
    setError,
  });
  const inputChannels = liveInputChannels(isLive, inputs, inputId);
  const channelPreference = nativeInputChannelPreference(
    nativeChannels.value,
    inputChannels ?? 2
  );
  const { pictures, source } = pictureSourcesFor(kind, sources, sourceId);
  const { devices, setTargets, waitsForPlace, takes, chosen } =
    useShareTargetSelection(state, kind, here, isLive, sound);
  const elsewhere = state?.liveSources?.find((item) => item.deviceId === here);
  const available = connected && !pending && !listing;
  const isChosen = isSourceChosen({
    kind,
    lists,
    isLive,
    source,
    sources,
    inputId,
  });
  const ready = available && !elsewhere && isChosen && !waitsForPlace;

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A share that hasn't begun when somebody leaves is given up.
  useEffect(
    () => () => {
      if (starting.current && !liveSharing.current())
        void endLive().catch(ignore);
    },
    [endLive, liveSharing]
  );

  const share = async () => {
    if (!ready) return;
    setPending(true);
    setError(null);
    await beginLiveShare({
      kind,
      source,
      sources,
      inputId,
      quality,
      frameRate,
      sound,
      isLive,
      metadata,
      inputChannels,
      channelPreference,
      chosen,
      starting,
      startLive,
      liveSharing,
      command,
      run,
      onDone,
      onNavigateHome: () => void navigate({ to: "/" }),
    }).catch(async (reason: unknown) => {
      if (!couchApp && !kind.inputs && isRefused(reason)) return;
      setError(errorText(reason));
      await checkAccess();
    });
    setPending(false);
  };

  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void share();
      }}
    >
      <ShareHead
        title={title}
        what={shareSubject(kind)}
        canFind={canFind}
        available={available}
        listing={listing}
        onBack={onBack}
        onFind={find}
      />
      <ShareSourceArea
        kind={kind}
        blocked={blocked}
        lists={lists}
        pictures={pictures || undefined}
        inputs={inputs}
        isLive={isLive}
        listing={listing}
        sourceId={sourceId}
        inputId={inputId}
        available={available}
        onSourceId={setSourceId}
        onInputId={setInputId}
        onError={setError}
      />
      <ShareLiveSection
        isSystemAudio={kind.capture === "system-audio"}
        localHost={localHost}
        isLive={isLive}
        isSoundLive={isSoundLive}
        metadata={metadata}
        connected={connected}
        pending={pending}
        onSoundLive={setIsSoundLive}
        onMetadata={setMetadata}
      />
      <ShareTargets
        state={state}
        devices={devices}
        chosen={chosen}
        takes={takes}
        isLive={isLive}
        waitsForPlace={waitsForPlace}
        pending={pending}
        onTargets={setTargets}
      />
      <ShareCaptureSettings
        kind={kind}
        canShareSound={canShareSound}
        sound={sound}
        quality={quality}
        frameRate={frameRate}
        pending={pending}
        available={available}
        inputChannels={inputChannels}
        channelPreference={channelPreference}
        nativeBuffer={nativeBuffer}
        nativeChannels={nativeChannels}
        onSound={setSound}
        onQuality={setQuality}
        onFrameRate={setFrameRate}
      />
      <ShareSubmitSection
        elsewhere={elsewhere}
        blocked={blocked}
        error={error}
        ready={ready}
        pending={pending}
        listing={listing}
        hasInputs={Boolean(kind.inputs)}
        onDone={onDone}
      />
    </form>
  );
}
