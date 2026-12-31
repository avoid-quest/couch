import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Check, RefreshCw } from "lucide-react";
import { Button, Spinner, Switch, ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { DeviceIcon } from "@/components/DeviceIcon";
import { Problem } from "@/components/Problem";
import { useNativeInputBufferPreference, useNativeInputChannelPreference } from "@/audio-settings";
import { errorText } from "@/error-text";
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
import { LiveField } from "./LiveMetadata";
import { CaptureBufferSelect, CaptureChannelsSelect } from "./LiveInput";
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

/**
 * Which one, where it plays, and Start sharing, which starts the capture and plays it on the chosen devices
 * (docs/live-inputs.md). `head` is the step's title, beside what looks again for the screens, windows or inputs.
 */
export function ShareForm({
  kind,
  canShareSound,
  head,
  onDone,
}: {
  kind: ShareKind;
  canShareSound: boolean;
  head: (action: ReactNode) => ReactNode;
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
  // On the Couch computer an audio input is always Live, and its own sound is when chosen (docs/live-audio.md).
  const [isSoundLive, setIsSoundLive] = useState(false);
  const isLive = localHost && (!!kind.inputs || (kind.capture === "system-audio" && isSoundLive));
  const [sources, setSources] = useState<CaptureSource[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [inputs, setInputs] = useState<AudioInput[] | null>(null);
  const [inputId, setInputId] = useState(isLive ? "" : "default");
  const nativeBuffer = useNativeInputBufferPreference();
  const nativeChannels = useNativeInputChannelPreference();
  const inputChannels = isLive
    ? inputs?.find((input) => input.deviceId === inputId)?.nativeChannels
    : undefined;
  const channelPreference = nativeInputChannelPreference(nativeChannels.value, inputChannels ?? 2);
  const [sound, setSound] = useState(canShareSound);
  const [quality, setQuality] = useState<LiveVideoQuality>("1080p");
  const [frameRate, setFrameRate] = useState<LiveVideoFrameRate>(defaultLiveFrameRate);
  const [metadata, setMetadata] = useState<LiveMetadata>({});
  const [pending, setPending] = useState(false);
  const [listing, setListing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What to turn on in the system's settings, once capturing failed without it.
  const [blocked, setBlocked] = useState<string | null>(null);
  const lists = !!couchApp?.captureSources && !kind.inputs;
  const pictures = kind.pictures && sources?.filter((source) => source.kind === kind.pictures);
  const source = pictures ? pictures.find((item) => item.id === sourceId) : undefined;
  const devices = shareTargets(state, here);
  // Only what somebody chose stays. Until then it is where it can play as the house is now: a TV that was free as this
  // opened may play a film by the time Start is pressed.
  const [targets, setTargets] = useState<string[] | null>(null);
  const wanted = targets ?? (isLive ? [] : firstTargets(state, kind, here));
  // Where every device is busy, or none is the usual one, nothing starts until somebody chose, also to choose none.
  const waitsForPlace = !isLive && !targets && !wanted.length && devices.length > 0;
  // A chosen device that the sound no longer suits drops out of the choice.
  const takes = (device: (typeof devices)[number]) => takesShare(device, kind, sound);
  const chosen = devices.filter((device) => wanted.includes(device.id) && takes(device));
  // Another window of this device already shares; Core keeps one source per capturing window.
  const elsewhere = state?.liveSources?.find((item) => item.deviceId === here);
  const available = connected && !pending && !listing;
  // This computer's sound comes with the capture of a screen (selectionOf).
  const isChosen = kind.pictures
    ? !lists || !!source
    : kind.inputs
      ? !isLive || !!inputId
      : !lists || !!sources?.some((item) => item.kind === "screen");
  const ready = available && !elsewhere && isChosen && !waitsForPlace;

  // Closing while the capture or the search for inputs starts cancels it. Once it runs, the header shows it instead,
  // and this form goes without ending anything.
  const starting = useRef(false);
  useEffect(
    () => () => {
      if (starting.current && !liveSharing.current()) void endLive().catch(() => {});
    },
    [],
  );

  const checkAccess = async () => {
    setBlocked((await couchApp?.captureAccess?.(kind.capture).catch(() => null)) ?? null);
  };
  const look = async (work: () => Promise<void>) => {
    if (listing || pending) return;
    setListing(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      setError(errorText(reason));
      await checkAccess();
    } finally {
      setListing(false);
    }
  };
  const findPictures = () =>
    look(async () => {
      const next = (await couchApp?.captureSources?.()) ?? [];
      setSources(next);
      // A screen is chosen for you while there is one; a window waits for your choice.
      const first = kind.pictures === "screen" && next.find((item) => item.kind === "screen");
      setSourceId((previous) =>
        next.some((item) => item.id === previous) ? previous : first ? first.id : "",
      );
      if (next.length) setBlocked(null);
      else await checkAccess();
    });
  // Browsers name inputs only once somebody allows the microphone, so this asks for it.
  const findInputs = () =>
    look(async () => {
      starting.current = true;
      const next = await liveAudioInputs(isLive).finally(() => {
        starting.current = false;
      });
      setInputs(next);
      setBlocked(null);
      setInputId((previous) =>
        next.some((input) => input.deviceId === previous) ? previous : isLive ? "" : "default",
      );
      if (!next.length) setError("No microphone or line-in found. Connect one, then try again.");
    });
  const find = lists ? findPictures : kind.inputs ? findInputs : undefined;
  // It looks as it opens, and again on returning from the system's settings.
  useEffect(() => void find?.(), []);
  const findAgain = useEffectEvent(() => void find?.());
  useEffect(() => {
    if (!blocked) return;
    const again = () => findAgain();
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [blocked]);

  // Start the capture, then play it on the chosen devices in order: the first plays it, the rest join it.
  const share = async () => {
    if (!ready) return;
    setPending(true);
    setError(null);
    try {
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
      const title = kind.pictures && sharing && surfaceName(sharing);
      // Core knows only that it is a screen; without this the others read just that.
      if (title)
        await command({
          type: "updateLiveMetadata",
          sourceId: started.id,
          metadata: { title },
        }).catch(() => {});
      onDone();
      // Without a choice it waits in Home's Playing now.
      if (!chosen.length) {
        void navigate({ to: "/" });
        return;
      }
      let playing = false;
      for (const device of chosen) {
        const [play, ...unmute] = playThere(device, started);
        const isThere: boolean = playing
          ? await command(play).then(
              () => true,
              (reason) => {
                failed(`Couldn't play on ${device.name}`, reason);
                return false;
              },
            )
          : await run(play);
        playing ||= isThere;
        if (isThere) for (const action of unmute) await run(action);
      }
    } catch (reason) {
      // Whoever closes the browser's own picker knows that they did.
      if (!couchApp && !kind.inputs && isRefused(reason)) return;
      setError(errorText(reason));
      await checkAccess();
    } finally {
      setPending(false);
    }
  };

  const what = kind.inputs ? "inputs" : kind.pictures === "window" ? "windows" : "screens";
  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void share();
      }}
    >
      {head(
        find && (
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            aria-label={`Look for ${what} again`}
            title={`Look for ${what} again`}
            disabled={!available}
            onClick={() => void find()}
          >
            {listing ? <Spinner aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
          </Button>
        ),
      )}
      {blocked ? (
        <Problem
          className="px-1"
          error={`${kind.pictures ? "Couch can't see your screens and windows. " : ""}${blocked}`}
        >
          {couchApp?.openCaptureSettings && (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-(length:--text-meta) touch:min-h-11"
              onClick={() =>
                void couchApp
                  ?.openCaptureSettings?.(kind.capture)
                  .catch((reason) => setError(errorText(reason)))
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
        <p className="px-1 text-meta text-muted-foreground">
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
            {isLive ? "Also on speakers here" : waitsForPlace ? "Choose where it plays" : "Play on"}
          </h3>
          <ToggleGroup
            multiple
            aria-labelledby="share-play-on"
            loopFocus={false}
            spacing={1.5}
            className="max-h-40 w-full flex-wrap overflow-y-auto rounded-none"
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
                  className={cn(
                    // The chosen one is checked: a filled one would look focused (ChoiceGroup).
                    "h-auto min-h-control max-w-full gap-1.5 rounded-full bg-secondary font-normal whitespace-normal hover:bg-secondary-hover aria-pressed:bg-secondary data-pressed:bg-secondary",
                    playing && "py-1",
                    !chosen.includes(device) && "text-muted-foreground",
                  )}
                  disabled={!takes(device)}
                  title={takes(device) ? undefined : "Private"}
                >
                  {chosen.includes(device) ? (
                    <Check aria-hidden="true" />
                  ) : (
                    <DeviceIcon device={device} />
                  )}
                  <span className="grid min-w-0 text-left wrap-anywhere">
                    {device.name}
                    {playing && (
                      <span className="line-clamp-1 text-meta text-muted-foreground">
                        {playsNow(playing)}
                      </span>
                    )}
                  </span>
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        </div>
      )}
      <div className="grid empty:hidden">
        {kind.pictures && (
          <>
            <Setting
              label={couchApp?.captureSources ? "With this computer's sound" : "With its sound"}
              htmlFor="share-sound"
              help={
                !canShareSound
                  ? "This computer can't share its sound"
                  : couchApp?.captureSources
                    ? kind.pictures === "window" && "Everything it plays, not only this window"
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
            <Problem className="px-1" error={nativeBuffer.error || nativeChannels.error} />
          </Fold>
        )}
      </div>
      {elsewhere && (
        <Problem
          className="px-1"
          error={`This device already shares ${nameElsewhere(elsewhere)} from another window. Stop that first.`}
        />
      )}
      {/* What the system doesn't allow says so already. */}
      <Problem className="px-1" error={!blocked && error} />
      <div className="grid gap-1">
        <Button type="submit" size="lg" className="w-full" disabled={!ready}>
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
          <Button type="button" variant="ghost" className="w-full" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
      <span role="status" className="sr-only">
        {pending ? "Starting sharing…" : listing && kind.inputs ? "Finding inputs…" : ""}
      </span>
    </form>
  );
}

/** A browser says the same when its picker is closed and when it isn't allowed (live.ts, captureError). */
const isRefused = (reason: unknown) =>
  reason instanceof Error && reason.message.includes("wasn't allowed");

/** What another window of this device shares, in this sentence. */
const nameElsewhere = ({ intent, kind, metadata }: LiveSource) => {
  if (intent === "live" && metadata?.title) return metadata.title;
  if (kind === "microphone") return "an audio input";
  return kind === "system-audio" ? "its sound" : "a screen or window";
};

/** A microphone, a line-in or an audio interface, by name. */
function InputChoice({
  inputs,
  hasDefault,
  isListing,
  value,
  disabled,
  onValueChange,
}: {
  inputs: AudioInput[] | null;
  /** Live needs its input chosen: a wrong microphone would go out to everybody. */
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
      <p className="flex items-center gap-2 px-1 py-3 text-body text-muted-foreground">
        <Spinner aria-hidden="true" />
        Finding inputs…
      </p>
    ) : null;
  return (
    <ChoiceGroup
      label="Audio input"
      orientation="vertical"
      value={value}
      disabled={disabled}
      onValueChange={onValueChange}
      options={options}
      className="max-h-56 overflow-y-auto rounded-none"
    />
  );
}
