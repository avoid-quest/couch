import { Button } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";

import { apiSend, unpaired } from "@/api/client";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";

import {
  interfaceSizes,
  type TvAppearance,
} from "../../../../shared/appearance";
import { usePreviewSeconds } from "../../../interface-size";
import type { Credentials } from "../../../session/session";

const sizeChoices = interfaceSizes.map((size) => ({
  value: String(size.value),
  label: size.label,
}));

export function TvInterfaceSize({
  label = "Text size",
  appearance,
  credentials,
  connected,
  native,
  previewOnly = false,
}: {
  label?: string;
  appearance: TvAppearance;
  credentials: Credentials | null;
  connected: boolean;
  native: boolean;
  previewOnly?: boolean;
}) {
  const seconds = usePreviewSeconds(appearance);
  const { preview } = appearance;
  const mutation = useMutation({
    mutationFn: ({ path, input }: { path: string; input: object }) =>
      apiSend(
        credentials ?? unpaired,
        `/api/appearance${path}`,
        input,
        "POST",
        10_000
      ),
  });
  const pending = mutation.isPending;
  const change = (path: string, input: object) => {
    if (credentials && !pending) mutation.mutate({ path, input });
  };
  const canWrite = connected && !pending;
  const shownPreview = seconds > 0 ? preview : null;
  const countdown = `Reverting in ${seconds} s.`;

  return (
    <>
      <SettingsRow
        data-tv-local-only={native ? "" : undefined}
        label={label}
        description={
          previewOnly
            ? undefined
            : "Try a size, then confirm within 20 seconds."
        }
        problem={
          !shownPreview && (
            <Problem
              what="Couldn't change the text size."
              error={mutation.error}
            />
          )
        }
      >
        <ChoiceGroup
          label="TV interface size"
          value={String(
            seconds || !preview ? appearance.size : appearance.confirmedSize
          )}
          options={sizeChoices}
          disabled={!canWrite}
          onValueChange={(size) => change("", { size: Number(size) })}
        />
      </SettingsRow>
      {shownPreview && (
        <SettingsRow
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The tag is the component's own, and all of it is told.
          role="status"
          label={previewOnly ? countdown : "Keep this size?"}
          description={previewOnly ? undefined : countdown}
          problem={
            <Problem what="Couldn't save this size." error={mutation.error} />
          }
          data-tv-local-only={native ? "" : undefined}
        >
          <Button
            disabled={!canWrite}
            onClick={() => change("/confirm", { previewId: shownPreview.id })}
          >
            Keep
          </Button>
          <Button
            variant="secondary"
            disabled={!canWrite}
            onClick={() => change("/cancel", { previewId: shownPreview.id })}
          >
            Revert
          </Button>
        </SettingsRow>
      )}
    </>
  );
}
