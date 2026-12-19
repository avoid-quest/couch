// Present decoded frames in order at display cadence, at most three waiting (as Moonlight's pacer does).
import { createLiveVideoPacerWorker } from "@avoid.quest/media/video";

// The client's types know `self` as a window; in this worker it is the worker's scope.
const handle = createLiveVideoPacerWorker({
  postMessage: (message) => self.postMessage(message),
  requestAnimationFrame: (callback) => self.requestAnimationFrame(callback),
  cancelAnimationFrame: (frame) => self.cancelAnimationFrame(frame),
});
self.onmessage = (event) => handle(event.data);
