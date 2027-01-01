import { Link } from "@tanstack/react-router";
import { useSettingsScope } from "@/sections/settings/settings-scope";
import {
  ButtonLink,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@avoid.quest/ui";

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
      <p role="status" className="text-sm text-muted-foreground">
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
