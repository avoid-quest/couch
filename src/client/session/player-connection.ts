import type { LiveSelection } from "../../shared/live-input";
import type {
  PlaybackCommand,
  PlayerState,
  ServerMessage,
} from "../../shared/protocol";
import { ignore } from "../ignore";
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

const LEAVING_MS = 1_000;

export function connectPlayer(options: {
  report: (state: PlayerState) => void;
  live: () => LiveSession | null;
  openLive: () => Promise<LiveSession>;
  openPlayer?: typeof loadPlayer;
}) {
  const { openPlayer = loadPlayer } = options;
  let closed = false;
  let disconnect: (() => void) | undefined;
  let playbackId: string | null = null;
  let last = Promise.resolve();
  const inTurn = (
    work: () => Promise<void>,
    failed: (error: unknown) => void
  ) => {
    last = last.then(async () => {
      if (closed) return;
      try {
        await work();
      } catch (error) {
        failed(error);
      }
    });
  };
  let held: ReturnType<typeof setTimeout> | undefined;
  const report = (state: PlayerState) => {
    clearTimeout(held);
    if (
      state.status === "error" &&
      "GestureEvent" in globalThis &&
      !document.hidden
    )
      held = setTimeout(() => options.report(state), LEAVING_MS);
    else options.report(state);
  };
  report(nothing);
  return {
    play(command: PlaybackCommand) {
      if (command.type === "load") {
        ({ playbackId } = command);
        const { startPosition: position = 0 } = command;
        if (!disconnect)
          report({ ...nothing, playbackId, status: "loading", position });
      }
      if (!playbackId) return;
      inTurn(
        async () => {
          const renderer = await openPlayer();
          const live =
            command.type === "load" && command.livePeerId
              ? await options.openLive()
              : options.live();
          if (closed) return;
          if (!live?.play(command)) renderer.play(command);
          disconnect ??= renderer.connectRenderer(report);
        },
        () => {
          if (
            closed ||
            command.type !== "load" ||
            command.playbackId !== playbackId
          )
            return;
          report({
            ...nothing,
            playbackId,
            status: "error",
            position: command.startPosition ?? 0,
            error: `${localDeviceName() ?? "This device"} couldn't get ready to play. Try again.`,
          });
        }
      );
    },
    receive(message: LiveMessage) {
      inTurn(async () => {
        const live = await options.openLive();
        live.receive(message);
      }, ignore);
    },
    close() {
      closed = true;
      clearTimeout(held);
      disconnect?.();
    },
  };
}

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
    start: (selection: LiveSelection) =>
      open().then((live) => live.start(selection)),
    audioInputs: (native: boolean) =>
      open().then((live) => live.audioInputs(native)),
    async end() {
      ended++;
      await options.live()?.end();
    },
  };
}
