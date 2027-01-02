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

export function ReleaseNotes({ targets }: { targets: UpdateCenterTarget[] }) {
  const { credentials } = useSessionGate();
  const [selected, setSelected] = useState("");
  const [older, setOlder] = useState(false);
  const [all, setAll] = useState(false);
  const choices = targets.filter((target) => target.state);
  const ranges = new Set(
    choices.map(
      ({ state }) => `${state?.channel} ${state?.version} ${state?.available}`
    )
  );
  const target =
    choices.find((target) => target.id === selected) ??
    choices.find((target) => target.state?.available) ??
    choices[0];
  const channel = target?.state?.channel ?? "latest";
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
  const releases = query.data?.pages.flatMap((page) => page.releases) ?? [];
  const installed = target?.state?.version;
  const available = target?.state?.available;
  const changed = releases.filter((release) => {
    if (!available)
      return installed
        ? release.version === installed
        : release === releases[0];
    if (release.version === available) return true;
    if (
      !installed ||
      !isUpdateVersion(installed) ||
      !isUpdateVersion(available)
    )
      return false;
    const after = compareUpdateVersions(release.version, installed),
      before = compareUpdateVersions(release.version, available);
    return after !== null && before !== null && after > 0 && before <= 0;
  });
  const history = releases.filter((release) => !changed.includes(release));
  const since =
    available &&
    installed &&
    isUpdateVersion(installed) &&
    isUpdateVersion(available) &&
    compareUpdateVersions(available, installed) > 0;
  const shown = all ? changed : preview(changed);
  const total = changed.reduce(
    (count, release) => count + release.items.length,
    0
  );
  const more =
    all ||
    shown.length < changed.length ||
    shown.some(
      (release, index) =>
        release.items.join("\n") !== changed[index]?.items.join("\n")
    );
  return (
    <div className="max-w-[72ch] space-y-5">
      {ranges.size > 1 && (
        <Select
          value={target?.id ?? null}
          onValueChange={(id) => id && setSelected(id)}
        >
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
      )}
      {(since || more) && (
        <div className="flex flex-wrap items-center gap-x-2">
          {since && (
            <p className="text-muted-foreground text-sm">
              Changes since {installed}
            </p>
          )}
          {more && (
            <Button
              variant="ghost"
              className={cn(!since && "-ml-3")}
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {all
                ? "Show fewer changes"
                : total
                  ? `Read all ${total} ${total === 1 ? "change" : "changes"}`
                  : "Read all changes"}
            </Button>
          )}
        </div>
      )}
      {query.isPending && credentials && (
        <output className="text-muted-foreground flex items-center gap-2 text-sm">
          <Spinner />
          Loading release notes…
        </output>
      )}
      {(!credentials || query.isError) && (
        <p className="text-muted-foreground text-sm">
          What&apos;s new didn&apos;t load. You can still update.
          {credentials && (
            <>
              {" "}
              <Button variant="ghost" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </>
          )}
        </p>
      )}
      {shown.map((release) => (
        <ReleaseEntry release={release} key={release.version} />
      ))}
      {query.isSuccess && !changed.length && !query.hasNextPage && (
        <p className="text-muted-foreground text-sm">
          {available || installed
            ? `No release notes found for Couch ${available ?? installed}. You can still update.`
            : "No release notes found."}
        </p>
      )}
      {(history.length > 0 || query.hasNextPage) && (
        <Collapsible open={older} onOpenChange={setOlder}>
          <CollapsibleTrigger
            render={<Button variant="ghost" className="-ml-3" />}
          >
            {older ? "Hide release history" : "Release history"}
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-6 pt-3">
            {history.map((release) => (
              <ReleaseEntry release={release} key={release.version} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
      {query.hasNextPage && (older || !changed.length) && (
        <Button
          variant="ghost"
          className="-ml-3"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading…" : "Load older releases"}
        </Button>
      )}
    </div>
  );
}
