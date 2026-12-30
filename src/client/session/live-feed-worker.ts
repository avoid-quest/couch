import { LiveFeed, type ToFeed } from "./live-feed";
import { loadOpusDecoder } from "./live-opus";

// The feed of Couch's player, off the page's main thread (live-feed.ts).
const scope = self;
let feed: LiveFeed | undefined;
scope.onmessage = ({ data }: MessageEvent<ToFeed>) => {
  if (data.type === "start")
    feed = new LiveFeed(data.config, data.stored, data.pageMs, data.isLive, (message) =>
      scope.postMessage(message),
    );
  // One without its decoder ends (live-player.ts getReady), so that the join tries to load it again.
  else if (data.type === "ready") void loadOpusDecoder().catch(reportError);
  else feed?.handle(data);
  if (data.type === "destroy") scope.close();
};
