import { useNavigate, useRouteContext } from "@tanstack/react-router";

import { useShell } from "@/sections/shell/AppShell";
import { useSessionGate } from "@/session/session-context";

import { SearchPanel } from "./SearchPanel";

export function SearchPage() {
  const shell = useShell();
  const { credentials, available, section, changeSearch } = shell;
  const { connected, run, videoQualityPreference } = useSessionGate();
  const navigate = useNavigate();
  const { searchState } = useRouteContext({ from: "/search" });
  return (
    <section data-page="Search">
      <SearchPanel
        onOpenCollection={shell.openProvider}
        onManageSources={() => void navigate({ to: "/settings/couch/sources" })}
        searchState={searchState}
        onSearchChange={changeSearch}
        onCommand={run}
        defaultQuality={videoQualityPreference.quality}
        origin={credentials.origin}
        token={credentials.token}
        connected={connected}
        canPlay={available}
        active={section === "Search"}
      />
    </section>
  );
}
