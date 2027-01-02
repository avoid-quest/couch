import {
  Button,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
  Switch,
} from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";
import { PencilIcon } from "lucide-react";
import { useState, type SubmitEvent } from "react";

import { Level } from "@/components/Level";
import { MediaArtwork } from "@/components/MediaArtwork";
import { NotSaved, Problem } from "@/components/Problem";
import { othersPlayHere } from "@/copy";
import { metaLine } from "@/media-caption";
import { useFirstStations, useOnAir } from "@/sections/home/on-air";
import { LivePage } from "@/sections/live/LivePage";
import { listeningWords } from "@/sections/live/useListening";
import { joinHere } from "@/sections/share/share";
import {
  deviceId,
  saveLocalDeviceName,
  saveLocalDeviceSharing,
  useLocalDeviceName,
  useLocalDeviceSharing,
} from "@/session/device-id";
import {
  liveInTheHouse,
  playsAlong,
  playsInTheHouse,
  playStation,
} from "@/session/first-minute";
import { livePlayback } from "@/session/playback-controls";
import { deviceKind, isTouch, thisDevice } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { useSessionGate } from "@/session/session-context";

import { liveTitle, type LiveSource } from "../../../shared/live-input";
import type { PlaybackSummary } from "../../../shared/protocol";
import type { RadioStation } from "../../../shared/radio";
import { PlayingOn } from "./PlayingOn";
import { useShell } from "./shell-context";
import { StatusLine } from "./StatusLine";
import {
  useLeave,
  usePlayHereToo,
  useShownItem,
  WelcomeStage,
} from "./WelcomeStage";

function JoinLive({ source }: { source: LiveSource }) {
  const { state, connected, run } = useSessionGate();
  const join = useMutation({ mutationFn: () => joinHere(run, state, source) });
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-body font-semibold wrap-anywhere">
          {liveTitle(source)}
        </p>
        <p className="text-meta text-muted-foreground wrap-anywhere">
          {metaLine("Live", source.metadata?.description)}
        </p>
      </div>
      <Button
        autoFocus={!isTouch()}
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

const placeOf = (state: ClientSessionState, { outputs }: PlaybackSummary) => {
  const id = (outputs.find((output) => output.picture) ?? outputs[0])?.deviceId;
  const name =
    state.devices?.find((device) => device.id === id)?.name ?? "another device";
  return outputs.length > 1 ? `${name} + ${outputs.length - 1}` : name;
};

function Join({
  state,
  playback,
}: {
  state: ClientSessionState;
  playback: PlaybackSummary;
}) {
  const { connected } = useSessionGate();
  const { title } = useShownItem(playback);
  const join = useMutation({ mutationFn: usePlayHereToo() });
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-body font-semibold wrap-anywhere">{title}</p>
        <p className="text-meta text-muted-foreground flex items-baseline gap-2">
          <Level moving={playback.status === "playing"} className="text-xs" />
          Playing on {placeOf(state, playback)}
        </p>
      </div>
      <Button
        autoFocus={!isTouch()}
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

function Stations({ state }: { state: ClientSessionState }) {
  const { connected, run } = useSessionGate();
  const { enqueueRadio } = useShell();
  const onAir = useOnAir();
  const leave = useLeave();
  const stations = useFirstStations(onAir);
  const other = playsAlong(state, deviceId());
  const play = useMutation({
    mutationFn: (station: RadioStation) =>
      playStation(station, other, { enqueueRadio, run }),
  });
  if (!stations) return <StatusLine busy>Loading…</StatusLine>;
  if (!stations.length)
    return (
      <Button
        autoFocus={!isTouch()}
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
        {other &&
          ` and ${/['’]s /u.test(other.name) ? "" : "the "}${other.name}`}
        :
      </p>
      <ul className="-mx-2.5 grid">
        {stations.map((station, index) => {
          const picture = onAir.show(station.id)?.artworkUrl;
          return (
            <li key={station.id}>
              <Button
                variant="ghost"
                tone="strong"
                autoFocus={!index && !isTouch()}
                data-page-first={!index || undefined}
                aria-label={`Play ${station.name}`}
                // oxlint-disable-next-line shadcn/no-restyle -- Its picture starts where the words above it do.
                className="h-auto w-full justify-start px-2.5 text-left whitespace-normal"
                disabled={!connected || play.isPending}
                onClick={() => play.mutate(station)}
              >
                <span className="my-2 size-16 shrink-0 overflow-hidden rounded-md">
                  <MediaArtwork
                    thumbnail={picture ?? station.logoUrl}
                    title={station.name}
                    whole
                    className="aspect-square"
                  />
                </span>
                <span className="my-2 grid min-w-0 gap-0.5">
                  <span className="text-body font-medium">{station.name}</span>
                  <span className="text-meta text-muted-foreground line-clamp-2">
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

function OwnName() {
  const { state } = useSessionGate();
  const saved = useLocalDeviceName();
  const name =
    saved ??
    state?.devices?.find((device) => device.id === deviceId())?.name ??
    "";
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: saveLocalDeviceName,
    onSuccess: () => setDraft(null),
  });
  const submit = (event?: SubmitEvent) => {
    event?.preventDefault();
    if (draft === null || save.isPending) return;
    if (!draft.trim() || draft.trim() === name) setDraft(null);
    else save.mutate(draft);
  };
  if (draft === null)
    return (
      <Button
        variant="ghost"
        tone="muted"
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- As wide as its line, with what it reaches to the left of it.
        className="-ml-4.5 h-auto max-w-[calc(100%+1.125rem)] text-left whitespace-normal"
        disabled={!name}
        onClick={() => setDraft(name)}
      >
        <span className="my-1.5">This is {name}</span>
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
      <Problem
        id="own-name-problem"
        what="Couldn't save the name."
        error={save.error}
      />
    </form>
  );
}

function LetOthersPlay() {
  const { audio, video } = useLocalDeviceSharing();
  const isOn = audio || video;
  const save = useMutation({
    mutationFn: (on: boolean) =>
      saveLocalDeviceSharing({ audio: on, video: on }),
  });
  return (
    <Field orientation="horizontal" data-tv-local-only>
      <FieldContent>
        <FieldLabel htmlFor="let-others-play">Let others play here</FieldLabel>
        <FieldDescription>
          {othersPlayHere(isOn, thisDevice())}
        </FieldDescription>
        <NotSaved save={save} />
      </FieldContent>
      <Switch
        id="let-others-play"
        className="ml-2"
        checked={isOn}
        disabled={save.isPending}
        onCheckedChange={(on) => save.mutate(on)}
      />
    </Field>
  );
}

function Joined() {
  const { state } = useSessionGate();
  const live = state && liveInTheHouse(state, deviceId());
  const playback = !live && state && playsInTheHouse(state, deviceId());
  const leave = useLeave();
  return (
    <WelcomeStage
      playback={playback || undefined}
      title="You're in"
      description={<OwnName />}
    >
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

export function WelcomePage() {
  const { state } = useSessionGate();
  const own = state?.playbacks?.find((playback) =>
    playback.outputs.some(
      (output) =>
        output.deviceId === deviceId() && (playback.running || output.error)
    )
  );
  const leave = useLeave();
  if (!state || !own) return <Joined />;
  if (own.mode === "live" && livePlayback(state))
    return <LivePage state={state} onBack={leave} />;
  return <PlayingOn state={state} playback={own} />;
}
