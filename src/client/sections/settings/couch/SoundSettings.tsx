import { DidntLoad, Problem } from "@/components/Problem";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSend, type ApiCredentials } from "@/api/client";
import { soundQuery, soundView, type SoundView } from "@/api/settings";
import { ChoiceRow } from "@/components/ChoiceRow";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { Button } from "@avoid.quest/ui";
import { DelayControl } from "@/components/DelayControl";
import type { SoundState } from "../../../../shared/sound";

type SoundProps = { credentials: ApiCredentials; connected: boolean };

/** The speakers of the computer that runs the Couch, and one change of them at a time. */
function useSound({ credentials, connected }: SoundProps) {
  const queryClient = useQueryClient();
  const sound = useQuery({ ...soundQuery(credentials), enabled: connected });
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiSend<SoundState>(credentials, `/api/sound/${path}`, body),
    onSuccess: (result) =>
      queryClient.setQueryData<SoundView>(soundQuery(credentials).queryKey, (previous) =>
        soundView(previous, result),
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
          () => false,
        )
      : Promise.resolve(false);
  return { sound, state, mutation, pending, problem, change };
}

export function SoundSettings({
  credentials,
  connected,
  hostName,
}: SoundProps & { hostName: string }) {
  const { sound, state, mutation, pending, problem, change } = useSound({ credentials, connected });
  const active = state?.test && ["starting", "playing"].includes(state.test.status);
  const selected = state?.routing?.selectedOutput;
  const selectedChoice = state?.choices.find(
    (choice) => "output" in choice && choice.output.id === selected,
  );
  const selectedOutput = state?.outputs.find((output) => output.id === selected);
  const observedOutput = state?.outputs.find(
    (output) => output.id === state.routing?.observedOutput,
  );
  const unavailableSelected = selected && !selectedChoice;
  const playing =
    observedOutput &&
    `Playing on ${observedOutput.name}${observedOutput.muted ? ", muted" : observedOutput.volume !== null ? `, volume ${observedOutput.volume}%` : ""}`;

  // The one that is chosen, else where the sound goes now.
  const tested = active
    ? state.test?.output
    : (selectedOutput ?? observedOutput ?? state?.outputs[0])?.id;
  const testedOutput = state?.outputs.find((output) => output.id === tested);
  const testHelp = active
    ? state.test?.status === "starting"
      ? "Starting…"
      : "Playing…"
    : !state?.canTest
      ? state?.testUnavailableReason || "Stop what plays to test the sound."
      : state.test?.message || undefined;

  if (sound.error && !state)
    return (
      <DidntLoad
        title={`${hostName}'s speakers didn't load`}
        error={sound.error}
        onRetry={sound.refetch}
      />
    );
  if (!state) return connected && <SettingsRowsSkeleton count={2} />;
  return (
    <SettingsSection>
      <ChoiceRow
        label="Sound output"
        description={
          state.choices.length ? playing || undefined : "No speakers found. Add some in Bluetooth."
        }
        value={selectedChoice?.key ?? null}
        placeholder={
          unavailableSelected ? `${selectedOutput?.name ?? "Output"}, unavailable` : "Choose"
        }
        options={state.choices.map((choice) => ({
          value: choice.key,
          label:
            "output" in choice ? choice.output.name : `${choice.profile.name}, pauses what plays`,
        }))}
        disabled={!connected || pending || !!active || !state.routing || !state.choices.length}
        onValueChange={(key) => {
          const choice = state.choices.find((item) => item.key === key);
          if (choice)
            void ("output" in choice
              ? change("output", { output: choice.output.id })
              : change("profile", {
                  profile: { card: choice.profile.card, profile: choice.profile.id },
                }));
        }}
        problem={
          mutation.error ? (
            problem("output", "profile")
          ) : (
            <Problem
              error={
                state.routing?.error ||
                (unavailableSelected &&
                  "These speakers are gone. Connect them again or choose others.")
              }
            />
          )
        }
      />
      {tested && (
        <SettingsRow
          label="Test sound"
          description={testHelp && <span role="status">{testHelp}</span>}
          problem={problem("test", "stop")}
        >
          {/* It stays mounted and focusable as Play becomes Stop and back. */}
          <Button
            variant="secondary"
            aria-disabled={pending || undefined}
            className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            disabled={
              !connected ||
              (!active &&
                (!state.canTest ||
                  !!testedOutput?.testBlocked ||
                  testedOutput?.availability === "unavailable" ||
                  !!testedOutput?.muted))
            }
            onClick={() =>
              void (active
                ? change("stop", { testId: state.test?.id })
                : change("test", { output: tested }))
            }
          >
            {active ? "Stop" : "Play"}
          </Button>
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

/** Its sound later or earlier than the picture. */
export function SoundDelay({ credentials, connected }: SoundProps) {
  const { state, pending, change, problem } = useSound({ credentials, connected });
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
