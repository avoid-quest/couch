import { LiveFeed, type ToFeed } from "./live-feed";
import { loadOpusDecoder } from "./live-opus";

const scope = self;
let feed: LiveFeed | undefined;
// oxlint-disable-next-line unicorn/prefer-add-event-listener -- A worker has one listener, and this file is all there is in it.
scope.onmessage = ({ data }: MessageEvent<ToFeed>) => {
  if (data.type === "start")
    feed = new LiveFeed(
      data.config,
      data.stored,
      data.pageMs,
      data.isLive,
      (message) => scope.postMessage(message)
    );
  else if (data.type === "ready") void loadOpusDecoder().catch(reportError);
  else feed?.handle(data);
  if (data.type === "destroy") scope.close();
};
