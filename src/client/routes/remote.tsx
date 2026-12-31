import { createFileRoute } from "@tanstack/react-router";
import { RemotePage } from "../sections/remote/RemotePage";
export const Route = createFileRoute("/remote")({
  // The TV the mixer's Remote names.
  validateSearch: ({ tv }: Record<string, unknown>): { tv?: string } =>
    typeof tv === "string" ? { tv } : {},
  component: RemotePage,
});
