import { expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MediaRow, VolumeControl } from "@avoid.quest/ui";
import type { SortableList } from "@avoid.quest/ui/sortable";
import type { SeekBar } from "@avoid.quest/ui/video";
import type { CouchMedia as Media } from "../src/client/session/couch-media";
import type { ClientSessionState } from "../src/client/session/session";
import type { Action } from "../src/shared/protocol";

// What the kit's parts tell Couch's, and what reaches Core of it.
globalThis.matchMedia ??= (() => ({ matches: false })) as unknown as typeof matchMedia;
let seekBar: ComponentProps<typeof SeekBar>,
  volume: ComponentProps<typeof VolumeControl>,
  upNext: ComponentProps<typeof SortableList>,
  rows: ComponentProps<typeof MediaRow>[] = [],
  media: Media;
const kit = await import("@avoid.quest/ui");
void mock.module("@avoid.quest/ui", () => ({
  ...kit,
  VolumeControl: (props: typeof volume) => void (volume = props),
  MediaRow: (props: (typeof rows)[number]) => void rows.push(props),
}));
const sortable = await import("@avoid.quest/ui/sortable");
void mock.module("@avoid.quest/ui/sortable", () => ({
  ...sortable,
  SortableList: (props: typeof upNext) => void (upNext = props),
}));
const video = await import("@avoid.quest/ui/video");
void mock.module("@avoid.quest/ui/video", () => ({
  ...video,
  SeekBar: (props: typeof seekBar) => void (seekBar = props),
}));
const videojs = await import("@videojs/react");
void mock.module("@videojs/react", () => ({ ...videojs, useMedia: () => media }));
void mock.module("../src/client/sections/now/SidePanel", () => ({
  SidePanel: ({ children }: { children: ReactNode }) => children,
}));
const { CouchMedia } = await import("../src/client/session/couch-media");
const { PlaybackTimeline, PlaybackVolume } =
  await import("../src/client/components/PlaybackTransport");
const { ChaptersTool } = await import("../src/client/sections/now/ChaptersTool");
const { QueuePanel } = await import("../src/client/sections/now/QueuePanel");
const { loadDeviceId } = await import("../src/client/session/device-id");
await loadDeviceId();

const entry = (id: string) => ({
  id,
  title: id,
  source: `https://example.com/${id}`,
  duration: 90,
});
const state = {
  playback: "room",
  queue: ["film", "one", "two", "three"].map(entry),
  currentEntryId: "film",
  activeProfile: { id: "household", name: "Household" },
  controlling: "tv",
  devices: [{ id: "tv", muted: true, online: true }],
  player: {
    playbackId: "film",
    status: "playing",
    seekable: true,
    volume: 40,
    chapters: [
      { startSec: 0, title: "Start" },
      { startSec: 42, title: "Middle" },
    ],
  },
} as unknown as ClientSessionState;
let sent: Action[] = [];
const run = async (action: Action) => {
  sent.push(action);
  return true;
};
const draw = async (children: ReactNode) => {
  [sent, rows] = [[], []];
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
  await router.load();
  renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    </RouterContextProvider>,
  );
};

test("an item moved in Up next goes before the one it was put in front of, or last", async () => {
  await draw(
    <QueuePanel
      state={state}
      credentials={{ origin: "http://couch", token: "test" }}
      connected
      available
      nativeHost={false}
      defaultQuality="auto"
      run={run}
    />,
  );
  expect(upNext.items.map(({ id }) => id)).toEqual(["one", "two", "three"]);
  void upNext.onMove({ id: "three", beforeId: "one" });
  void upNext.onMove({ id: "one", beforeId: null });
  expect(sent).toEqual([
    { type: "move", entryId: "three", beforeEntryId: "one" },
    { type: "move", entryId: "one", beforeEntryId: null },
  ]);
});

test("a muted volume that is dragged up is heard again, which Core is told once", async () => {
  await draw(<PlaybackVolume state={state} connected run={run} />);
  // The kit's slider says both with each step, and the last one as it is let go.
  for (const level of [0.1, 0.2]) {
    volume.onVolumeChange(level);
    volume.onMutedChange(false);
  }
  volume.onVolumeCommit?.(0.2);
  await Bun.sleep(5);
  expect(sent).toEqual([
    { type: "volume", volume: 20 },
    { type: "mute", muted: false },
  ]);
  // Its button is another matter.
  await draw(<PlaybackVolume state={state} connected run={run} />);
  volume.onMutedChange(false);
  expect(sent).toEqual([{ type: "mute", muted: false }]);
});

test("a chapter goes to its first second", async () => {
  await draw(<ChaptersTool state={state} run={run} open onOpenChange={() => {}} />);
  const { render } = rows[1]!;
  (render as { props: { onClick: () => void } }).props.onClick();
  expect(sent).toEqual([{ type: "seek", playbackId: "film", position: 42 }]);
});

test("arrow keys pressed quickly on the timeline go to Core as the first and the last", async () => {
  const clock = { playbackId: "film", position: 10, duration: 90, at: Date.now(), rate: 0 };
  media = new CouchMedia(
    {
      playbackId: "film",
      entryId: "film",
      status: "playing",
      buffering: false,
      failed: false,
      clock,
      length: 90,
      seekable: true,
      endless: false,
      speed: 1,
      volume: 40,
      muted: false,
      subtitles: [],
      loaded: null,
      local: null,
    },
    run,
  );
  await draw(<PlaybackTimeline state={state} connected />);
  for (const second of [15, 20, 25]) {
    seekBar.onKeyDownCapture?.({ key: "ArrowRight" } as never);
    media.currentTime = second;
  }
  await Bun.sleep(450);
  expect(sent.map((action) => action.type === "seek" && action.position)).toEqual([15, 25]);
});
