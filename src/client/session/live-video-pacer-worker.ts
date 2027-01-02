import { createLiveVideoPacerWorker } from "@avoid.quest/media/video";

const handle = createLiveVideoPacerWorker({
  postMessage: (message) => self.postMessage(message),
  requestAnimationFrame: (draw) => self.requestAnimationFrame(draw),
  cancelAnimationFrame: (frame) => self.cancelAnimationFrame(frame),
});
// oxlint-disable-next-line unicorn/prefer-add-event-listener -- A worker has one listener, and this file is all there is in it.
self.onmessage = (event) => handle(event.data);
