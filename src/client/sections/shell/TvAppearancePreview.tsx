import type { TvAppearance } from "../../../shared/appearance";
import type { Credentials } from "@/session/session";
import { usePreviewSeconds } from "@/interface-size";
import { TvInterfaceSize } from "../settings/couch/TvInterfaceSize";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@avoid.quest/ui";
import { LayerHeader } from "@/components/Layer";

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
    // Only an answer or the time closes it: neither Back nor a press beside it does.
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
          administrator
          native
          previewOnly
        />
      </DialogContent>
    </Dialog>
  );
}
