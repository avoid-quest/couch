import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@avoid.quest/ui";

import { LayerHeader } from "@/components/Layer";
import { usePreviewSeconds } from "@/interface-size";
import type { Credentials } from "@/session/session";

import type { TvAppearance } from "../../../shared/appearance";
import { TvInterfaceSize } from "../settings/couch/TvInterfaceSize";

export function TvAppearancePreview({
  appearance,
  credentials,
  connected,
}: {
  appearance: TvAppearance;
  credentials: Credentials | null;
  connected: boolean;
}) {
  const seconds = usePreviewSeconds(appearance);
  return (
    <Dialog open={!!appearance.preview && seconds > 0}>
      <DialogContent size="lg" showCloseButton={false} data-tv-local-only>
        <LayerHeader>
          <DialogTitle>Keep this size?</DialogTitle>
          <DialogDescription>Can you read everything?</DialogDescription>
        </LayerHeader>
        <TvInterfaceSize
          appearance={appearance}
          credentials={credentials}
          connected={connected}
          native
          previewOnly
        />
      </DialogContent>
    </Dialog>
  );
}
