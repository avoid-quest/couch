import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  homeEditorAliases,
  settingsAliases,
  settingsPagePath,
} from "../../../shared/settings-pages";

export const Route = createFileRoute("/settings/$")({
  beforeLoad: ({ location }) => {
    const path = location.pathname.replace(/\/$/u, "");
    if (homeEditorAliases.includes(path))
      redirect({ to: "/", search: { edit: true }, replace: true, throw: true });
    const page = settingsAliases[path] ?? "device";
    redirect({ href: settingsPagePath(page), replace: true, throw: true });
  },
});
