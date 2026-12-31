import { useMemo, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { PencilIcon } from "lucide-react";
import {
  Button,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
  Switch,
} from "@avoid.quest/ui";
import { NotSaved, Problem } from "@/components/Problem";
import { Level } from "@/components/Level";
import { MediaArtwork } from "@/components/MediaArtwork";
import { othersPlayHere } from "@/copy";
import { cn } from "@/lib/utils";
import { metaLine } from "@/media-caption";
import { useOnAir } from "@/sections/home/on-air";
import { LivePage } from "@/sections/live/LivePage";
import { joinHere } from "@/sections/share/share";
import { listeningWords } from "@/sections/live/useListening";
import {
  deviceId,
  saveLocalDeviceName,
  saveLocalDeviceSharing,
  useLocalDeviceName,
  useLocalDeviceSharing,
} from "@/session/device-id";
import { liveInTheHouse, playsAlong, playsInTheHouse, playStation } from "@/session/first-minute";
import { livePlayback } from "@/session/playback-controls";
import { deviceKind, isTouch, thisDevice } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { useSessionGate } from "@/session/session-context";
import { liveTitle, type LiveSource } from "../../../shared/live-input";
import type { PlaybackSummary } from "../../../shared/protocol";
import type { RadioStation } from "../../../shared/radio";
import { PlayingOn } from "./PlayingOn";
import { StatusLine } from "./StatusLine";
import { useLeave, usePlayHereToo, useShownItem, WelcomeStage } from "./WelcomeStage";
import { useShell } from "./shell-context";

/** The first page of a device that just joined: one press, and what plays in the house plays here too. */
export function WelcomePage() {
  const { state } = useSessionGate();
  const own = state?.playbacks?.find((playback) =>
    playback.outputs.some(
      (output) => output.deviceId === deviceId() && (playback.running || output.error),
    ),
  );
  const leave = useLeave();
  if (!state || !own) return <Joined />;
  // A Live has its own page: a crowd isn't a list of devices, and nobody turns another one down.
  if (own.mode === "live" && livePlayback(state)) return <LivePage state={state} onBack={leave} />;
  return <PlayingOn state={state} playback={own} />;
}

function Joined() {
  const { state } = useSessionGate();
  const live = state && liveInTheHouse(state, deviceId());
  const playback = !live && state && playsInTheHouse(state, deviceId());
  const leave = useLeave();
  return (
    <WelcomeStage playback={playback || undefined} title="You're in" description={<OwnName />}>
      {!state ? (
        <StatusLine busy>Loading…</StatusLine>
      ) : live ? (
        <JoinLive source={live} />
      ) : playback ? (
        <Join state={state} playback={playback} />
      ) : (
        <Stations state={state} />
      )}
      <div className="grid gap-4 max-lg:mt-auto">
        <LetOthersPlay />
        <Button
          variant="ghost"
          data-back
          className="justify-self-center lg:-ml-3.5 lg:justify-self-start"
          onClick={leave}
        >
          Skip
        </Button>
      </div>
    </WelcomeStage>
  );
}

function JoinLive({ source }: { source: LiveSource }) {
  const { state, connected, run } = useSessionGate();
  const join = useMutation({ mutationFn: () => joinHere(run, state, source) });
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-title font-semibold wrap-anywhere">{liveTitle(source)}</p>
        <p className="text-meta text-muted-foreground wrap-anywhere">
          {metaLine("Live", source.metadata?.description)}
        </p>
      </div>
      <Button
        autoFocus={!isTouch()}
        size="lg"
        data-page-first
        className="w-full lg:w-fit"
        disabled={!connected || join.isPending}
        onClick={() => join.mutate()}
      >
        {join.isPending ? listeningWords.joining : "Join"}
      </Button>
    </div>
  );
}

/** "Kitchen speaker + 2": the device that shows it, else the first, and how many more. */
const placeOf = (state: ClientSessionState, { outputs }: PlaybackSummary) => {
  const { deviceId: id } = outputs.find((output) => output.picture) ?? outputs[0]!;
  const name = state.devices?.find((device) => device.id === id)?.name ?? "another device";
  return outputs.length > 1 ? `${name} + ${outputs.length - 1}` : name;
};

function Join({ state, playback }: { state: ClientSessionState; playback: PlaybackSummary }) {
  const { connected } = useSessionGate();
  const { title } = useShownItem(playback);
  const join = useMutation({ mutationFn: usePlayHereToo() });
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-title font-semibold [overflow-wrap:anywhere]">{title}</p>
        <p className="flex items-baseline gap-2 text-meta text-muted-foreground">
          <Level moving={playback.status === "playing"} className="text-xs" />
          Playing on {placeOf(state, playback)}
        </p>
      </div>
      <Button
        autoFocus={!isTouch()}
        size="lg"
        data-page-first
        className="w-full lg:w-fit"
        disabled={!connected || join.isPending}
        onClick={() => join.mutate(playback)}
      >
        Play here too
      </Button>
    </div>
  );
}

/** Nothing plays: a station that is on air starts here and on the device that is ready for it. */
function Stations({ state }: { state: ClientSessionState }) {
  const { connected, run } = useSessionGate();
  const { enqueueRadio } = useShell();
  const onAir = useOnAir();
  const leave = useLeave();
  // Kept as they came: a show that starts meanwhile would move them under a finger.
  const stations = useMemo(
    () =>
      onAir.pending
        ? []
        : onAir.stations
            .toSorted((a, b) => Number(!onAir.show(a.id)) - Number(!onAir.show(b.id)))
            .slice(0, 3),
    [onAir.pending],
  );
  const other = playsAlong(state, deviceId());
  const play = useMutation({
    mutationFn: (station: RadioStation) => playStation(station, other, { enqueueRadio, run }),
  });
  if (onAir.pending) return <StatusLine busy>Loading…</StatusLine>;
  if (!stations.length)
    return (
      <Button
        autoFocus={!isTouch()}
        size="lg"
        data-page-first
        className="justify-self-start"
        onClick={leave}
      >
        Find something to play
      </Button>
    );
  return (
    <div className="grid gap-3">
      <p className="text-body">
        Play something on this {deviceKind()}
        {other && ` and ${/['’]s /.test(other.name) ? "" : "the "}${other.name}`}:
      </p>
      <ul className="-mx-2.5 grid">
        {stations.map((station, index) => {
          const picture = onAir.show(station.id)?.artworkUrl;
          return (
            <li key={station.id}>
              <Button
                variant="ghost"
                autoFocus={!index && !isTouch()}
                data-page-first={!index || undefined}
                aria-label={`Play ${station.name}`}
                className="h-auto w-full justify-start gap-4 rounded-md px-2.5 py-2 text-left font-normal whitespace-normal text-foreground"
                disabled={!connected || play.isPending}
                onClick={() => play.mutate(station)}
              >
                <span className="size-16 shrink-0 overflow-hidden rounded-md">
                  <MediaArtwork
                    thumbnail={picture ?? station.logoUrl}
                    title={station.name}
                    className={cn(
                      "aspect-square",
                      (!picture || picture === station.logoUrl) && "object-contain",
                    )}
                  />
                </span>
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-body font-medium">{station.name}</span>
                  <span className="line-clamp-2 text-meta text-muted-foreground">
                    {onAir.meta(station)}
                  </span>
                </span>
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "This is Andrea's phone", which a press turns into its field. */
function OwnName() {
  const { state } = useSessionGate();
  const saved = useLocalDeviceName();
  const name = saved ?? state?.devices?.find((device) => device.id === deviceId())?.name ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({ mutationFn: saveLocalDeviceName, onSuccess: () => setDraft(null) });
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (draft === null || save.isPending) return;
    if (!draft.trim() || draft.trim() === name) setDraft(null);
    else save.mutate(draft);
  };
  if (draft === null)
    return (
      <Button
        variant="ghost"
        className="-ml-3.5 h-auto max-w-[calc(100%+0.875rem)] gap-2 py-1.5 text-left text-(length:--text-body) font-normal whitespace-normal text-muted-foreground"
        disabled={!name}
        onClick={() => setDraft(name)}
      >
        This is {name}
        <PencilIcon aria-hidden="true" />
        <span className="sr-only">Change its name</span>
      </Button>
    );
  return (
    <form className="grid gap-2" onSubmit={submit}>
      <Input
        aria-label={`Name of this ${deviceKind()}`}
        autoFocus
        autoComplete="off"
        maxLength={60}
        value={draft}
        aria-invalid={save.isError}
        aria-describedby={save.isError ? "own-name-problem" : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => submit()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
        }}
      />
      <Problem id="own-name-problem" what="Couldn't save the name." error={save.error} />
    </form>
  );
}

/** Speakers and screen at once; Settings has one switch for each. Only this device's own page may change them. */
function LetOthersPlay() {
  const { audio, video } = useLocalDeviceSharing();
  const isOn = audio || video;
  const save = useMutation({
    mutationFn: (on: boolean) => saveLocalDeviceSharing({ audio: on, video: on }),
  });
  return (
    <Field orientation="horizontal" data-tv-local-only className="gap-4">
      <FieldContent>
        <FieldLabel htmlFor="let-others-play" className="text-(length:--text-body)">
          Let others play here
        </FieldLabel>
        <FieldDescription>{othersPlayHere(isOn, thisDevice())}</FieldDescription>
        <NotSaved save={save} />
      </FieldContent>
      <Switch
        id="let-others-play"
        checked={isOn}
        disabled={save.isPending}
        onCheckedChange={(on) => save.mutate(on)}
      />
    </Field>
  );
}
