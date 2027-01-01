import {
  ButtonLink,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@avoid.quest/ui";
import { Link } from "@tanstack/react-router";

import { useSettingsScope } from "@/sections/settings/settings-scope";

export function NoPlaylists({
  what,
  settings,
}: {
  what: string;
  settings: "/settings/couch/sources/live-tv" | "/settings/couch/sources/radio";
}) {
  const { administrator } = useSettingsScope();
  if (!administrator)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        No {what} yet. An admin can add a playlist.
      </p>
    );
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No {what} yet</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <ButtonLink data-page-first render={<Link to={settings} />}>
          Add a playlist
        </ButtonLink>
      </EmptyContent>
    </Empty>
  );
}
