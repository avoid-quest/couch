import { Button } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiSend, type ApiCredentials } from "@/api/client";
import { soundQuery, soundView, type SoundView } from "@/api/settings";
import { ChoiceRow } from "@/components/ChoiceRow";
import { DelayControl } from "@/components/DelayControl";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, Problem } from "@/components/Problem";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";

import type { SoundOutput, SoundState } from "../../../../shared/sound";

type SoundProps = { credentials: ApiCredentials; connected: boolean };

function useSound({ credentials, connected }: SoundProps) {
  const queryClient = useQueryClient();
  const sound = useQuery({ ...soundQuery(credentials), enabled: connected });
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiSend<SoundState>(credentials, `/api/sound/${path}`, body),
    onSuccess: (result) =>
      queryClient.setQueryData<SoundView>(
        soundQuery(credentials).queryKey,
        (previous) => soundView(previous, result)
      ),
  });
  const state = connected ? (sound.data ?? null) : null;
  const pending = mutation.isPending;
  const problem = (...paths: string[]) =>
    mutation.variables &&
    paths.includes(mutation.variables.path) && (
      <Problem what="Couldn't change this." error={mutation.error} />
    );
  const change = (path: string, body: unknown) =>
    connected && !pending
      ? mutation.mutateAsync({ path, body }).then(
          () => true,
          () => false
        )
      : Promise.resolve(false);
  return { read: sound, state, mutation, pending, problem, change };
}

type Shown = {
  state: SoundView;
  sound: ReturnType<typeof useSound>;
  connected: boolean;
};

const isTesting = ({ test }: SoundView) =>
  !!test && ["starting", "playing"].includes(test.status);
const outputIn = ({ outputs }: SoundView, id?: string | null) =>
  outputs.find((output) => output.id === id);

function playingOn(state: SoundView) {
  const output = outputIn(state, state.routing?.observedOutput);
  if (!output) return undefined;
  const volume = output.volume === null ? "" : `, volume ${output.volume}%`;
  return `Playing on ${output.name}${output.muted ? ", muted" : volume}`;
}

function OutputRow({
  state,
  sound: { mutation, pending, problem, change },
  connected,
}: Shown) {
  const { choices, routing } = state;
  const selected = routing?.selectedOutput;
  const chosen = choices.find(
    (choice) => "output" in choice && choice.output.id === selected
  );
  const isGone = !!selected && !chosen;
  const choose = (key: string) => {
    const choice = choices.find((item) => item.key === key);
    if (!choice) return;
    if ("output" in choice) void change("output", { output: choice.output.id });
    else {
      const { card, id } = choice.profile;
      void change("profile", { profile: { card, profile: id } });
    }
  };
  return (
    <ChoiceRow
      label="Sound output"
      description={
        choices.length
          ? playingOn(state)
          : "No speakers found. Add some in Bluetooth."
      }
      value={chosen?.key ?? null}
      placeholder={
        isGone
          ? `${outputIn(state, selected)?.name ?? "Output"}, unavailable`
          : "Choose"
      }
      options={choices.map((choice) => ({
        value: choice.key,
        label:
          "output" in choice
            ? choice.output.name
            : `${choice.profile.name}, pauses what plays`,
      }))}
      disabled={
        !connected || pending || isTesting(state) || !routing || !choices.length
      }
      onValueChange={choose}
      problem={
        mutation.error ? (
          problem("output", "profile")
        ) : (
          <Problem
            error={
              routing?.error ||
              (isGone &&
                "These speakers are gone. Connect them again or choose others.")
            }
          />
        )
      }
    />
  );
}

function testHelp({ test, canTest, testUnavailableReason }: SoundView) {
  if (test?.status === "starting") return "Starting…";
  if (test?.status === "playing") return "Playing…";
  return canTest
    ? test?.message
    : testUnavailableReason || "Stop what plays to test the sound.";
}
const canSound = (output?: SoundOutput) =>
  !output?.testBlocked &&
  !output?.muted &&
  output?.availability !== "unavailable";

function TestRow({
  state,
  sound: { pending, problem, change },
  connected,
}: Shown) {
  const { test, routing, outputs, canTest } = state;
  const isActive = isTesting(state);
  const next =
    outputIn(state, routing?.selectedOutput) ??
    outputIn(state, routing?.observedOutput) ??
    outputs[0];
  const tested = isActive ? test?.output : next?.id;
  if (!tested) return null;
  const help = testHelp(state);
  const isReady = canTest && canSound(outputIn(state, tested));
  return (
    <SettingsRow
      label="Test sound"
      description={help && <output>{help}</output>}
      problem={problem("test", "stop")}
    >
      <Button
        variant="secondary"
        aria-disabled={pending || undefined}
        // oxlint-disable-next-line shadcn/no-restyle -- While it waits it keeps the focus, and fades like a button that is off; both together fade once.
        className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
        disabled={!connected || (!isActive && !isReady)}
        onClick={() =>
          void (isActive
            ? change("stop", { testId: test?.id })
            : change("test", { output: tested }))
        }
      >
        {isActive ? "Stop" : "Play"}
      </Button>
    </SettingsRow>
  );
}

export function SoundSettings({
  credentials,
  connected,
  hostName,
}: SoundProps & { hostName: string }) {
  const sound = useSound({ credentials, connected });
  const { state } = sound;
  if (sound.read.error && !state)
    return (
      <DidntLoad
        title={`${hostName}'s speakers didn't load`}
        error={sound.read.error}
        onRetry={sound.read.refetch}
      />
    );
  if (!state) return connected && <SettingsRowsSkeleton count={2} />;
  return (
    <SettingsSection>
      <OutputRow state={state} sound={sound} connected={connected} />
      <TestRow state={state} sound={sound} connected={connected} />
    </SettingsSection>
  );
}

export function SoundDelay({ credentials, connected }: SoundProps) {
  const { state, pending, change, problem } = useSound({
    credentials,
    connected,
  });
  if (state?.audioDelay === undefined) return null;
  return (
    <SettingsRow
      label="Audio delay"
      htmlFor="sound-audio-delay"
      description="In seconds. More than 0 plays the sound later."
      problem={problem("delay")}
    >
      <DelayControl
        id="sound-audio-delay"
        value={state.audioDelay}
        disabled={!connected || pending}
        onApply={(delay) => change("delay", { delay })}
      />
    </SettingsRow>
  );
}
