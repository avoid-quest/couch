import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@avoid.quest/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";

import { apiJson, unpaired } from "@/api/client";
import { SelectList } from "@/components/SelectList";
import { cn } from "@/lib/utils";
import { useSessionGate } from "@/session/session-context";
import type { UpdateCenterTarget } from "@/session/update-center";
import { language } from "@/time-format";

import {
  compareUpdateVersions,
  type ReleaseHistory,
  type ReleaseNotes as Release,
} from "../../../shared/releases";
import { isUpdateVersion } from "../../../shared/updates";

function ReleaseEntry({ release }: { release: Release }) {
  return (
    <article className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-base font-medium">Couch {release.version}</h3>
        <p className="text-muted-foreground text-sm">
          {release.version.includes("-preview.") ? "Preview" : "Stable"}
          {release.publishedAt &&
            `, ${new Date(release.publishedAt).toLocaleDateString(language, { dateStyle: "long" })}`}
        </p>
      </div>
      {release.items.length > 0 && (
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
          {release.items.map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- The lines of a release stay where they are, and two can be the same.
            <li className="break-words whitespace-pre-wrap" key={index}>
              {item}
            </li>
          ))}
        </ul>
      )}
      <a
        href={release.url}
        target="_blank"
        rel="noreferrer"
        className="text-muted-foreground inline-block text-sm underline underline-offset-4"
      >
        Full release on GitHub
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </article>
  );
}

function clip(item: string) {
  const characters = Array.from(item);
  return characters.length > 140
    ? `${characters.slice(0, 139).join("").trimEnd()}…`
    : item;
}

function preview(releases: Release[]) {
  let room = 5;
  return releases.slice(0, 3).flatMap((release) => {
    if (room <= 0) return [];
    const items = release.items.slice(0, room).map(clip);
    room -= Math.max(items.length, 1);
    return [{ ...release, items }];
  });
}

const isNewer = (to: string | null | undefined, from: string | undefined) =>
  isUpdateVersion(from) &&
  isUpdateVersion(to) &&
  compareUpdateVersions(to, from) > 0;

function isBetween(version: string, from: string | undefined, to: string) {
  if (version === to) return true;
  if (!isUpdateVersion(from) || !isUpdateVersion(to)) return false;
  return (
    compareUpdateVersions(version, from) > 0 &&
    compareUpdateVersions(version, to) <= 0
  );
}

const changesIn = (
  releases: Release[],
  installed: string | undefined,
  available: string | null | undefined
) =>
  releases.filter((release) => {
    if (available) return isBetween(release.version, installed, available);
    return installed ? release.version === installed : release === releases[0];
  });

function useReleases(channel: string) {
  const { credentials } = useSessionGate();
  const query = useInfiniteQuery({
    queryKey: ["updates", "releases", channel],
    enabled: !!credentials,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      apiJson<ReleaseHistory>(
        credentials ?? unpaired,
        `/api/updates/releases?channel=${channel}&page=${pageParam}`,
        { signal }
      ),
    getNextPageParam: (page, pages) =>
      page.more ? pages.length + 1 : undefined,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return { query, isPaired: !!credentials };
}
type Releases = ReturnType<typeof useReleases>;

function DeviceChoice({
  choices,
  chosen,
  onChoose,
}: {
  choices: UpdateCenterTarget[];
  chosen: string | null;
  onChoose: (id: string) => void;
}) {
  return (
    <Select value={chosen} onValueChange={(id) => id && onChoose(id)}>
      <SelectTrigger
        aria-label="Release notes for device"
        className="w-full sm:w-72"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectList>
        {choices.map((item) => (
          <SelectItem value={item.id} key={item.id}>
            {item.name}
          </SelectItem>
        ))}
      </SelectList>
    </Select>
  );
}

function allText(changed: Release[]) {
  const total = changed.reduce(
    (count, release) => count + release.items.length,
    0
  );
  return total
    ? `Read all ${total} ${total === 1 ? "change" : "changes"}`
    : "Read all changes";
}

function ChangesHead({
  since,
  hasMore,
  all,
  onAll,
  changed,
}: {
  since: string | undefined;
  hasMore: boolean;
  all: boolean;
  onAll: (all: boolean) => void;
  changed: Release[];
}) {
  if (!since && !hasMore) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2">
      {since && (
        <p className="text-muted-foreground text-sm">Changes since {since}</p>
      )}
      {hasMore && (
        <Button
          variant="ghost"
          className={cn(!since && "-ml-3")}
          aria-expanded={all}
          onClick={() => onAll(!all)}
        >
          {all ? "Show fewer changes" : allText(changed)}
        </Button>
      )}
    </div>
  );
}

function NotesMissing({
  releases: { query, isPaired },
  isEmpty,
  version,
}: {
  releases: Releases;
  isEmpty: boolean;
  version: string | undefined;
}) {
  if (!isPaired || query.isError)
    return (
      <p className="text-muted-foreground text-sm">
        What&apos;s new didn&apos;t load. You can still update.
        {isPaired && (
          <>
            {" "}
            <Button variant="ghost" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </>
        )}
      </p>
    );
  if (query.isPending)
    return (
      <output className="text-muted-foreground flex items-center gap-2 text-sm">
        <Spinner />
        Loading release notes…
      </output>
    );
  if (!isEmpty || query.hasNextPage) return null;
  return (
    <p className="text-muted-foreground text-sm">
      {version
        ? `No release notes found for Couch ${version}. You can still update.`
        : "No release notes found."}
    </p>
  );
}

function OlderReleases({
  query,
  history,
  isEmpty,
}: {
  query: Releases["query"];
  history: Release[];
  isEmpty: boolean;
}) {
  const [older, setOlder] = useState(false);
  return (
    <>
      {(history.length > 0 || query.hasNextPage) && (
        <Collapsible open={older} onOpenChange={setOlder}>
          <CollapsibleTrigger
            render={<Button variant="ghost" className="-ml-3" />}
          >
            {older ? "Hide release history" : "Release history"}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="space-y-6 pt-3">
              {history.map((release) => (
                <ReleaseEntry release={release} key={release.version} />
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
      {query.hasNextPage && (older || isEmpty) && (
        <Button
          variant="ghost"
          className="-ml-3"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading…" : "Load older releases"}
        </Button>
      )}
    </>
  );
}

export function ReleaseNotes({ targets }: { targets: UpdateCenterTarget[] }) {
  const [selected, setSelected] = useState("");
  const [all, setAll] = useState(false);
  const choices = targets.filter((target) => target.state);
  const ranges = new Set(
    choices.map(
      ({ state }) => `${state?.channel} ${state?.version} ${state?.available}`
    )
  );
  const target =
    choices.find((choice) => choice.id === selected) ??
    choices.find((choice) => choice.state?.available) ??
    choices[0];
  const releases = useReleases(target?.state?.channel ?? "latest");
  const found =
    releases.query.data?.pages.flatMap((page) => page.releases) ?? [];
  const installed = target?.state?.version;
  const available = target?.state?.available;
  const changed = changesIn(found, installed, available);
  const shown = all ? changed : preview(changed);
  const isCut =
    shown.length < changed.length ||
    shown.some(
      (release, index) =>
        release.items.join("\n") !== changed[index]?.items.join("\n")
    );
  return (
    // oxlint-disable-next-line shadcn/no-arbitrary-values -- A line of up to 72 letters is easy to read.
    <div className="max-w-[72ch] space-y-5">
      {ranges.size > 1 && (
        <DeviceChoice
          choices={choices}
          chosen={target?.id ?? null}
          onChoose={setSelected}
        />
      )}
      <ChangesHead
        since={isNewer(available, installed) ? installed : undefined}
        hasMore={all || isCut}
        all={all}
        onAll={setAll}
        changed={changed}
      />
      <NotesMissing
        releases={releases}
        isEmpty={!changed.length}
        version={available ?? installed}
      />
      {shown.map((release) => (
        <ReleaseEntry release={release} key={release.version} />
      ))}
      <OlderReleases
        query={releases.query}
        history={found.filter((release) => !changed.includes(release))}
        isEmpty={!changed.length}
      />
    </div>
  );
}
