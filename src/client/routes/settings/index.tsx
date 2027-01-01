import { createFileRoute, redirect } from "@tanstack/react-router";

import { settingsPagePath } from "../../../shared/settings-pages";
import { SettingsIndex } from "../../sections/settings/SettingsNav";

export const Route = createFileRoute("/settings/")({
  beforeLoad: () => {
    if (matchMedia("(width >= 48rem)").matches)
      throw redirect({ href: settingsPagePath("device"), replace: true });
  },
  component: SettingsIndex,
});
