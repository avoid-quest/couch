import { createLiveVideoPacerWorker } from "@avoid.quest/media/video";

const handle = createLiveVideoPacerWorker({
  postMessage: (message) => self.postMessage(message),
  requestAnimationFrame: (draw) => self.requestAnimationFrame(draw),
  cancelAnimationFrame: (frame) => self.cancelAnimationFrame(frame),
});
self.onmessage = (event) => handle(event.data);
