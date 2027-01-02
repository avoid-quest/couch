import { createFeedWorker, type ToFeed } from "./live-feed";

const handle = createFeedWorker(
  (message) => self.postMessage(message),
  () => self.close()
);
// oxlint-disable-next-line unicorn/prefer-add-event-listener -- A worker has one listener, and this file is all there is in it.
self.onmessage = ({ data }: MessageEvent<ToFeed>) => handle(data);
