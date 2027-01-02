import type { LiveRelay } from "../../shared/live-relay";

export async function checkLiveRelay(
  relay: LiveRelay,
  signal?: AbortSignal
): Promise<void> {
  const connection = new RTCPeerConnection({ iceServers: [relay] });
  const { promise: isReached, resolve, reject } = Promise.withResolvers<void>();
  const abort = () => reject(new Error("Relay check canceled."));
  const unavailable = () =>
    reject(
      new Error(
        "Couldn't reach the relay with these credentials. Check its address, username, password and network access."
      )
    );
  const timeout = setTimeout(unavailable, 10_000);
  signal?.addEventListener("abort", abort, { once: true });
  connection.onicecandidate = ({ candidate }) => {
    if (candidate?.type === "relay") resolve();
  };
  connection.onicegatheringstatechange = () => {
    if (connection.iceGatheringState === "complete") unavailable();
  };
  try {
    if (signal?.aborted) abort();
    else {
      connection.createDataChannel("relay-check");
      void connection
        .createOffer()
        .then((offer) => connection.setLocalDescription(offer))
        .catch(unavailable);
    }
    await isReached;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    connection.onicecandidate = connection.onicegatheringstatechange = null;
    connection.close();
  }
}
