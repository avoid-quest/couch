import { memo } from "react";
import { useQuery } from "@tanstack/react-query";
import { newestQuery } from "@/api/providers";
import { providerItemShape } from "@/art-shape";
import { MediaTile } from "@/components/MediaTile";
import { usePlayOn } from "@/components/PlayOn";
import { Shelf } from "@/components/Shelf";
import { metaLine } from "@/media-caption";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { formatSeen } from "@/time-format";
import { providerNames } from "../../../shared/providers";
import { homeRowLabels, useKeptOrder } from "./home-rows";
import { DidntLoadShelf, shelfLength } from "./HomeSources";
import { useFoundActions } from "./item-menus";
import { RowPlace } from "./RowPlace";

/**
 * The newest from the channels, artists and shows people saved, latest first; a press plays it. It says when something
 * came out only where its source does.
 */
export const NewRow = memo(function NewRow() {
  const { credentials, available } = useShell();
  const { connected } = useSessionGate();
  const { on } = usePlayOn();
  const { isHidden, play, menu } = useFoundActions();
  const newest = useQuery({ ...newestQuery(credentials), enabled: connected });
  const isReading = newest.data?.isReading ?? true;
  const items = useKeptOrder(
    newest.data?.items.filter((item) => !isHidden(item)) ?? [],
    (item) => item.id,
    !isReading,
  ).slice(0, shelfLength);
  const title = homeRowLabels.new;
  if (newest.error && !newest.data)
    return <DidntLoadShelf title={title} error={newest.error} onRetry={newest.refetch} />;
  return (
    <RowPlace
      id="new"
      title={title}
      shape="video"
      loading={isReading && !items.length}
      error={newest.error}
      onRetry={newest.refetch}
    >
      {!!items.length && (
        <Shelf title={title}>
          {items.map((item, index) => (
            <li key={item.id} className="flex shrink-0">
              <MediaTile
                natural
                data-page-first={index === 0 || undefined}
                related={{ creator: item.creator, collection: item.collection }}
                shape="square"
                own={providerItemShape(providerNames[item.provider], item)}
                title={item.title}
                meta={metaLine(
                  item.creator?.title,
                  !!item.publishedAt && formatSeen(Date.parse(item.publishedAt)),
                )}
                thumbnail={item.thumbnail}
                images={item.images}
                source={item.url}
                aria-label={on(`Play ${item.title}`)}
                disabled={!available}
                onClick={() => play(item)}
                menu={menu(item)}
              />
            </li>
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});
