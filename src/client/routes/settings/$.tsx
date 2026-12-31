import { createFileRoute, redirect } from "@tanstack/react-router";
import { settingsAliases, settingsPagePath } from "../../../shared/settings-pages";

// Earlier Settings addresses open the page that now holds them; anything else opens Settings.
export const Route = createFileRoute("/settings/$")({
  beforeLoad: ({ location }) => {
    const page = settingsAliases[location.pathname.replace(/\/$/, "")] ?? "device";
    throw redirect({ href: settingsPagePath(page), replace: true });
  },
});
