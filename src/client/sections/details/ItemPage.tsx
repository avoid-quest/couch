import { Button } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import type { ComponentProps } from "react";

import { ApiError, apiJson, apiSend, type ApiCredentials } from "@/api/client";
import { forLaterQuery, loadForLater } from "@/api/for-later";
import { historyQuery } from "@/api/progress";
import {
  radioFavoritesListQuery,
  radioProgrammesQuery,
  radioSearchQuery,
} from "@/api/radio";
import { hasOnlySound, itemShape } from "@/art-shape";
import { BigPictureSkeleton } from "@/components/BigPicture";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { DetailHeader } from "@/components/DetailHeader";
import { MediaContext, mediaSubtitle } from "@/components/MediaContext";
import { PageHeader } from "@/components/PageHeader";
import { usePlayOn } from "@/components/PlayOn";
import { DidntLoad } from "@/components/Problem";
import { RadioNext, RadioProgress } from "@/components/RadioSchedule";
import { RelatedCollection } from "@/components/RelatedCollection";
import { RelatedRadio } from "@/components/RelatedRadio";
import { SearchNames } from "@/components/SearchNames";
import {
  readItemSearch,
  useDetailNavigation,
  useOwnSearch,
  type ItemKind,
} from "@/detail-navigation";
import { mediaCaption, metaLine } from "@/media-caption";
import { browserActions, queuePageUrl } from "@/original-page";
import { useRadioClock } from "@/radio-clock";
import { savedSourceLabel } from "@/saved-source";
import { useRemovals } from "@/sections/saved/removals";
import { useSave } from "@/sections/saved/save";
import { useSaved } from "@/sections/saved/useKept";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { useShowArchive } from "@/show-archive";
import { sourceLabel } from "@/source-label";
import { failed } from "@/toasts";

import type { ForLaterItem } from "../../../shared/for-later";
import type { PlayOutput } from "../../../shared/play-on";
import type { PlaybackCollection } from "../../../shared/protocol";
import { providerForUrl } from "../../../shared/providers";
import {
  isRadio,
  radioNow,
  radioNext,
  radioShowNames,
  type RadioStation,
} from "../../../shared/radio";
import type { HistoryItem } from "../../../shared/viewing";

type ItemDetails =
  | { kind: "history"; item: HistoryItem }
  | { kind: "saved"; item: ForLaterItem }
  | { kind: "radio"; item: RadioStation };

async function readDetails(
  credentials: ApiCredentials,
  kind: Exclude<ItemKind, "queue">,
  id: string,
  signal: AbortSignal
): Promise<ItemDetails> {
  const read = <T,>(path: string) => apiJson<T>(credentials, path, { signal });
  const encoded = encodeURIComponent(id);
  switch (kind) {
    case "history": {
      const { item } = await read<{ item: HistoryItem }>(
        `/api/progress/${encoded}`
      );
      return { kind, item };
    }
    case "radio": {
      const { station } = await read<{ station: RadioStation }>(
        `/api/radio/stations/${encoded}`
      );
      return { kind, item: station };
    }
    case "saved": {
      const { items } = await read<{ items: ForLaterItem[] }>("/api/for-later");
      const item = items.find((saved) => saved.id === id);
      if (!item) throw new ApiError("It's no longer in Saved.", 404);
      return { kind, item };
    }
  }
}

export function ItemNotFound({
  title = "This isn't here anymore",
}: {
  title?: string;
}) {
  const { focusSearch, section, sectionUrl } = useShell();
  const { history } = useRouter();
  return (
    <>
      <PageHeader
        breadcrumb={<ContentBreadcrumb />}
        title={title}
        className="mb-6"
      />
      <div data-nav-row className="flex flex-wrap gap-2">
        <Button data-page-first onClick={focusSearch}>
          Search
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            history.canGoBack()
              ? history.back()
              : history.push(sectionUrl(section))
          }
        >
          Back
        </Button>
      </div>
    </>
  );
}

function DetailLayout({
  collection,
  radio,
  ...header
}: ComponentProps<typeof DetailHeader> & {
  collection?: PlaybackCollection;
  radio?: boolean;
}) {
  const { title, lead } = mediaCaption({ title: header.title, collection });
  return (
    <DetailHeader
      {...header}
      title={title}
      meta={metaLine(lead, header.meta)}
      trail={
        <ContentBreadcrumb
          title={header.title}
          collection={collection}
          radio={radio}
        />
      }
    />
  );
}

function useDetailAction() {
  const action = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onError: (error: Error, run) =>
      failed("That didn't work", error, {
        retry: wasAnswered(error) ? () => action.mutate(run) : undefined,
      }),
  });
  return action;
}

function HistoryDetails({ item }: { item: HistoryItem }) {
  const shell = useShell();
  const removals = useRemovals(shell.credentials);
  const session = useSessionGate();
  const action = useDetailAction();
  const { play } = usePlayOn();
  const blocked = !session.connected || action.isPending;
  const playable = shell.available && !!(item.playable || item.queueEntryId);
  const save = useSave(shell.credentials);
  const start = (on?: PlayOutput[]) =>
    shell.playHistory(item, { fromStart: item.position === 0, on });
  const queue = (placement?: "next") =>
    action.mutate(() =>
      session.queue(() =>
        apiSend(
          shell.credentials,
          `/api/progress/${encodeURIComponent(item.mediaId)}/queue`,
          {
            profileId: session.state?.activeProfile.id,
            placement,
          }
        )
      )
    );
  return (
    <>
      <DetailLayout
        context={<MediaContext creator={item.creator} />}
        title={item.title}
        collection={item.collection}
        thumbnail={item.thumbnail}
        images={item.images}
        shape={itemShape(item.sourceLabel, !!item.collection)}
        duration={item.duration}
        position={item.position}
        meta={[mediaSubtitle(item), item.sourceLabel]
          .filter(Boolean)
          .join(" · ")}
        description={item.description}
        play={{
          label: item.position > 0 ? "Continue" : "Play",
          disabled: blocked || !playable,
          run: () => action.mutate(() => play(() => start())),
        }}
        fromStart={
          item.position
            ? {
                disabled: blocked || !playable,
                run: () =>
                  action.mutate(() =>
                    play(() => shell.playHistory(item, { fromStart: true }))
                  ),
              }
            : undefined
        }
        next={{ disabled: blocked, run: () => queue("next") }}
        queue={{ label: "Queue", disabled: blocked, run: () => queue() }}
        save={item.url ? save({ kind: "played", item }) : undefined}
        playOn={{
          disabled: blocked || !playable || !item.playable,
          soundOnly: hasOnlySound(item.sourceLabel),
          run: (on) => action.mutate(() => play(start, on)),
        }}
        more={[
          ...browserActions(item.url),
          ...(item.position && !item.watched
            ? [
                {
                  label: "Remove from Continue",
                  disabled: blocked,
                  run: () => action.mutate(() => removals.fromContinue(item)),
                },
              ]
            : []),
        ]}
      />
      <RelatedCollection
        collection={item.collection}
        creator={item.creator}
        currentTitle={item.title}
      />
    </>
  );
}

function SavedDetails({ item }: { item: ForLaterItem }) {
  const shell = useShell();
  const { connected, queue } = useSessionGate();
  const removals = useRemovals(shell.credentials);
  const navigation = useDetailNavigation();
  const client = useQueryClient();
  const action = useDetailAction();
  const { play } = usePlayOn();
  const { saved, move } = useSaved();
  const kept = saved.find(
    (other) => other.kind === "later" && other.item.id === item.id
  );
  const [up, down] = ([-1, 1] as const).map((by) => kept && move(kept, by));
  const remove = async () => {
    if (await removals.fromSaved([{ kind: "later", item }]))
      navigation.back("/saved");
  };
  const load = async (mode: "play" | "append" | "next", on?: PlayOutput[]) => {
    const send = () => loadForLater(shell.credentials, item.id, mode, on);
    await (mode === "play" ? send() : queue(send));
    await client.invalidateQueries({
      queryKey: forLaterQuery(shell.credentials).queryKey,
    });
  };
  return (
    <>
      <DetailLayout
        context={<MediaContext creator={item.creator} />}
        title={item.title}
        collection={item.collection}
        thumbnail={item.thumbnail}
        images={item.images}
        shape={itemShape(savedSourceLabel(item), !!item.collection)}
        duration={item.endless ? undefined : item.duration}
        meta={[mediaSubtitle(item), savedSourceLabel(item)]
          .filter(Boolean)
          .join(" · ")}
        description={item.description}
        play={{
          label: "Play",
          disabled: !connected || !shell.available || action.isPending,
          run: () => action.mutate(() => play(() => load("play"))),
        }}
        next={{
          disabled: !connected || action.isPending,
          run: () => action.mutate(() => load("next")),
        }}
        queue={{
          label: "Queue",
          disabled: !connected || action.isPending,
          run: () => action.mutate(() => load("append")),
        }}
        playOn={{
          disabled: !connected || !shell.available || action.isPending,
          soundOnly: hasOnlySound(savedSourceLabel(item)),
          run: (on) =>
            action.mutate(() => play((where) => load("play", where), on)),
        }}
        more={[
          ...browserActions(item.url),
          {
            label: "Move up",
            disabled: !up || action.isPending,
            run: () => up && action.mutate(up),
          },
          {
            label: "Move down",
            disabled: !down || action.isPending,
            run: () => down && action.mutate(down),
          },
          {
            label: "Remove from Saved",
            disabled: !connected || action.isPending,
            run: () => action.mutate(remove),
          },
        ]}
      ></DetailLayout>
      <RelatedCollection
        collection={item.collection}
        creator={item.creator}
        currentUrl={item.url}
      />
    </>
  );
}

function RadioProgrammeContext({
  item,
  programme,
}: {
  item: RadioStation;
  programme: NonNullable<ReturnType<typeof radioNow>>;
}) {
  const names = radioShowNames(programme);
  const details = metaLine(
    programme.album,
    !!programme.bitrate && `${programme.bitrate} kbps`
  );
  return (
    <span className="gap-caption grid">
      {(names.length > 0 || details) && (
        <span>
          <SearchNames names={names} />
          {names.length > 0 && details && ", "}
          {details}
        </span>
      )}
      <span>{metaLine(item.name, ...(item.tags ?? []))}</span>
    </span>
  );
}

const radioPresentation = (
  item: RadioStation,
  programme: ReturnType<typeof radioNow>,
  archive: ReturnType<typeof useShowArchive>
) => ({
  title: programme?.title || item.name,
  titleHref: archive?.href,
  thumbnail: programme?.artworkUrl ?? item.logoUrl,
  images: programme?.images,
  logo: !programme?.artworkUrl,
  meta: programme
    ? undefined
    : metaLine(...(item.tags ?? []), item.groupTitle || item.countryCode),
  description: programme?.description ?? archive?.description,
  more: browserActions(programme?.programmeUrl ?? item.homepage),
});

function RadioDetails({ item }: { item: RadioStation }) {
  const shell = useShell();
  const { connected } = useSessionGate();
  const action = useDetailAction();
  const { play } = usePlayOn();
  const programmes = useQuery({
    ...radioProgrammesQuery(shell.credentials),
    enabled: connected && !!item.sourceId,
    refetchInterval: 60_000,
  });
  const save = useSave(shell.credentials);
  const now = useRadioClock(Object.values(programmes.data ?? {}));
  const guide = programmes.data?.[item.id];
  const programme = connected ? radioNow(guide, item.id, now) : null;
  const next = connected ? radioNext(guide, now) : undefined;
  const archive = useShowArchive(programme);
  const blocked = !connected || action.isPending;
  const playBlocked = blocked || !shell.available;
  const view = radioPresentation(item, programme, archive);
  return (
    <>
      <DetailLayout
        radio
        {...view}
        shape="square"
        context={
          programme && (
            <RadioProgrammeContext item={item} programme={programme} />
          )
        }
        progress={<RadioProgress show={programme} />}
        play={{
          label: "Play",
          aria: item.name,
          disabled: playBlocked,
          run: () => action.mutate(() => shell.enqueueRadio(item, true)),
        }}
        next={{
          disabled: blocked,
          run: () =>
            action.mutate(() =>
              shell.enqueueRadio(item, false, { placement: "next" })
            ),
        }}
        queue={{
          label: "Queue",
          disabled: blocked,
          run: () => action.mutate(() => shell.enqueueRadio(item, false)),
        }}
        save={save({ kind: "station", item })}
        playOn={{
          disabled: playBlocked,
          soundOnly: true,
          run: (on) =>
            action.mutate(() =>
              play((where) => shell.enqueueRadio(item, true, { on: where }), on)
            ),
        }}
      >
        <RadioNext show={next} className="mt-2" />
      </DetailLayout>
      {archive?.collection && (
        <RelatedCollection
          collection={archive.collection}
          currentUrl={programme?.programmeUrl}
        />
      )}
      <RelatedRadio station={item} />
    </>
  );
}

function readCachedItem(
  client: ReturnType<typeof useQueryClient>,
  credentials: ApiCredentials,
  kind: Exclude<ItemKind, "queue">,
  id: string
): { data?: ItemDetails; updatedAt: number } {
  if (kind === "saved") {
    const key = forLaterQuery(credentials).queryKey;
    const item = client
      .getQueryData(key)
      ?.items.find((other) => other.id === id);
    return {
      data: item && { kind, item },
      updatedAt: client.getQueryState(key)?.dataUpdatedAt ?? 0,
    };
  }
  if (kind === "history") {
    const key = historyQuery(credentials).queryKey;
    const item = client
      .getQueryData(key)
      ?.items.find((other) => other.mediaId === id);
    return {
      data: item && { kind, item },
      updatedAt: client.getQueryState(key)?.dataUpdatedAt ?? 0,
    };
  }
  const item =
    client
      .getQueryData(radioFavoritesListQuery(credentials).queryKey)
      ?.favorites.find((other) => other.id === id) ??
    client
      .getQueryData(radioSearchQuery(credentials, "avoid radio", "").queryKey)
      ?.stations.find((other) => other.id === id);
  return { data: item && { kind, item }, updatedAt: 0 };
}

function LoadedItem({
  kind,
  id,
}: {
  kind: Exclude<ItemKind, "queue">;
  id: string;
}) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const client = useQueryClient();
  const cached = readCachedItem(client, credentials, kind, id);
  const query = useQuery({
    initialData: cached.data,
    initialDataUpdatedAt: cached.updatedAt,
    queryKey: [
      kind === "saved" ? "for-later" : kind === "history" ? "progress" : kind,
      "details",
      id,
    ],
    queryFn: ({ signal }) => readDetails(credentials, kind, id, signal),
    enabled: connected,
    staleTime: 30_000,
    retry: false,
  });
  const gone =
    query.error instanceof ApiError &&
    (query.error.status === 404 || query.error.status === 400);
  if (!query.data || gone)
    return (
      <>
        {gone ? (
          <ItemNotFound />
        ) : query.error ? (
          <ContentBreadcrumb />
        ) : connected ? (
          <BigPictureSkeleton
            low
            above={<ContentBreadcrumb radio={kind === "radio"} />}
          />
        ) : (
          <PageHeader breadcrumb={<ContentBreadcrumb />} title="Details" />
        )}
        {query.error && !gone ? (
          <DidntLoad
            page
            title="This didn't load"
            error={query.error}
            onRetry={query.refetch}
          />
        ) : (
          !connected && (
            <output className="text-muted-foreground block text-sm">
              Connect to Couch to load this item.
            </output>
          )
        )}
      </>
    );
  const detail = query.data;
  switch (detail.kind) {
    case "history":
      return <HistoryDetails item={detail.item} />;
    case "saved":
      return <SavedDetails item={detail.item} />;
    case "radio":
      return <RadioDetails item={detail.item} />;
  }
}

function QueueDetails({ id }: { id: string }) {
  const shell = useShell();
  const { state, run } = useSessionGate();
  const action = useDetailAction();
  const item = state?.queue.find((entry) => entry.id === id);
  const save = useSave(shell.credentials);
  if (!item)
    return state ? (
      <ItemNotFound />
    ) : (
      <>
        <PageHeader breadcrumb={<ContentBreadcrumb />} title="Details" />
        <p className="text-muted-foreground text-sm">
          Connect to Couch to load this item.
        </p>
      </>
    );
  const radio = isRadio(item);
  return (
    <>
      <DetailLayout
        context={<MediaContext creator={item.creator} />}
        title={item.title}
        collection={item.collection}
        radio={radio}
        thumbnail={item.thumbnail}
        images={item.images}
        shape={
          radio
            ? "square"
            : itemShape(sourceLabel(item.source), !!item.collection)
        }
        duration={item.endless ? undefined : item.duration}
        meta={[mediaSubtitle(item), sourceLabel(item.source)]
          .filter(Boolean)
          .join(" · ")}
        description={item.description}
        play={{
          label: "Play",
          disabled: !shell.available || action.isPending,
          run: () =>
            action.mutate(() => run({ type: "play", entryId: item.id })),
        }}
        save={save({ kind: "queued", item })}
        more={browserActions(queuePageUrl(item))}
      />
      {radio ? (
        <RelatedRadio
          stationId={
            item.source.startsWith("radio:") ? item.source.slice(6) : undefined
          }
        />
      ) : (
        <RelatedCollection
          collection={item.collection}
          creator={item.creator}
          provider={providerForUrl(item.source.replace(/^web:/u, ""))}
          currentUrl={item.source.replace(/^web:/u, "")}
        />
      )}
    </>
  );
}

export function ItemPage() {
  const { kind, id } = useOwnSearch(readItemSearch);
  return (
    <section data-page="Item" className="min-w-0 space-y-6">
      {kind && id ? (
        kind === "queue" ? (
          <QueueDetails id={id} />
        ) : (
          <LoadedItem key={`${kind}:${id}`} kind={kind} id={id} />
        )
      ) : (
        <ItemNotFound />
      )}
    </section>
  );
}
