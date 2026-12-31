import type { LiveSelection } from "../../shared/live-input";
import type { PlaybackCommand, PlayerState, ServerMessage } from "../../shared/protocol";
import { localDeviceName } from "./device-id";
import type { createLiveSession } from "./live";
import { loadPlayer } from "./parts";

type LiveSession = ReturnType<typeof createLiveSession>;
type LiveMessage = Parameters<LiveSession["receive"]>[0] & ServerMessage;
const nothing: PlayerState = {
  playbackId: null,
  status: "idle",
  buffering: false,
  position: 0,
  duration: null,
  volume: 100,
  seekable: false,
  error: null,
  speed: 1,
};

/** How long an error waits in Safari, in which a page that is being left goes. */
const LEAVING_MS = 1_000;

/**
 * What Core sends this Device's player and its live session, in Core's order also while one of them loads. Until the
 * player reports itself, Core hears here that an item loads, or why it can't.
 */
export function connectPlayer(options: {
  report: (state: PlayerState) => void;
  live: () => LiveSession | null;
  openLive: () => Promise<LiveSession>;
}) {
  let closed = false;
  let disconnect: (() => void) | undefined;
  let playbackId: string | null = null;
  let last = Promise.resolve();
  const inTurn = (work: () => Promise<void>, failed: (error: unknown) => void) => {
    last = last.then(async () => {
      if (!closed) await work().catch(failed);
    });
  };
  // Safari breaks off whatever loads as soon as its page is reloaded or left, before it tells the page, which can still
  // talk to Core. Core would keep that as an error of the item. A hidden page may sleep before a timer ends. Only Safari
  // has GestureEvent.
  let held: ReturnType<typeof setTimeout> | undefined;
  const report = (state: PlayerState) => {
    clearTimeout(held);
    if (state.status === "error" && "GestureEvent" in globalThis && !document.hidden)
      held = setTimeout(() => options.report(state), LEAVING_MS);
    else options.report(state);
  };
  report(nothing);
  return {
    play(command: PlaybackCommand) {
      if (command.type === "load") {
        ({ playbackId } = command);
        const { startPosition: position = 0 } = command;
        if (!disconnect) report({ ...nothing, playbackId, status: "loading", position });
      }
      // Nothing played here since it connected, so there is nothing to change or stop.
      if (!playbackId) return;
      inTurn(
        async () => {
          const renderer = await loadPlayer();
          const live =
            command.type === "load" && command.livePeerId
              ? await options.openLive()
              : options.live();
          if (closed) return;
          if (!live?.play(command)) renderer.play(command);
          disconnect ??= renderer.connectRenderer(report);
        },
        () => {
          // Another load follows, which Core waits for.
          if (closed || command.type !== "load" || command.playbackId !== playbackId) return;
          report({
            ...nothing,
            playbackId,
            status: "error",
            position: command.startPosition ?? 0,
            error: `${localDeviceName() ?? "This device"} couldn't load the player. Check its connection and try again.`,
          });
        },
      );
    },
    receive(message: LiveMessage) {
      inTurn(
        async () => {
          const live = await options.openLive();
          live.receive(message);
        },
        () => {},
      );
    },
    close() {
      closed = true;
      clearTimeout(held);
      disconnect?.();
    },
  };
}

/** What this Device shares itself. Ending it also ends what still waits for live sharing to load. */
export function connectSharing(options: {
  live: () => LiveSession | null;
  openLive: () => Promise<LiveSession>;
}) {
  let ended = 0;
  const open = async () => {
    const before = ended;
    const live = await options.openLive();
    if (before !== ended) throw new Error("Sharing was canceled.");
    return live;
  };
  return {
    start: async (selection: LiveSelection) => (await open()).start(selection),
    audioInputs: async (native: boolean) => (await open()).audioInputs(native),
    async end() {
      ended++;
      await options.live()?.end();
    },
  };
}
