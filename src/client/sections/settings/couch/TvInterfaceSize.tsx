import { Button } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";

import { apiSend } from "@/api/client";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";

import {
  interfaceSizes,
  type InterfaceSize,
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
  const mutation = useMutation({
    mutationFn: ({ path, input }: { path: string; input: object }) =>
      apiSend(credentials!, `/api/appearance${path}`, input, "POST", 10_000),
  });
  const pending = mutation.isPending;
  const change = (path: string, input: object) => {
    if (credentials && !pending) mutation.mutate({ path, input });
  };
  const canWrite = connected && !pending;
  const previewing = !!appearance.preview && seconds > 0;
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
          !previewing && (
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
            seconds || !appearance.preview
              ? appearance.size
              : appearance.confirmedSize
          )}
          options={sizeChoices}
          disabled={!canWrite}
          onValueChange={(size) =>
            change("", { size: Number(size) as InterfaceSize })
          }
        />
      </SettingsRow>
      {previewing && (
        <SettingsRow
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
            onClick={() =>
              change("/confirm", { previewId: appearance.preview!.id })
            }
          >
            Keep
          </Button>
          <Button
            variant="secondary"
            disabled={!canWrite}
            onClick={() =>
              change("/cancel", { previewId: appearance.preview!.id })
            }
          >
            Revert
          </Button>
        </SettingsRow>
      )}
    </>
  );
}
