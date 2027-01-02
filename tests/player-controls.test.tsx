import "./dom.fixture";
import { expect, mock, test } from "bun:test";

import type { SortableList } from "@avoid.quest/ui/sortable";
import type { ComponentProps, ReactNode } from "react";

import { CouchPlayer } from "../src/client/components/CouchPlayer";
import { PlaybackTimeline } from "../src/client/components/PlaybackTransport";
import { ChaptersTool } from "../src/client/sections/now/ChaptersTool";
import { loadDeviceId } from "../src/client/session/device-id";
import {
  emptyPlaybackClock,
  PlaybackClockContext,
} from "../src/client/session/playback-clock";
import type { ClientSessionState } from "../src/client/session/session";
import type { Action } from "../src/shared/protocol";
import {
  all,
  draw,
  find,
  network,
  press,
  strike,
  until,
} from "./drawn.fixture";
import { present, standIn } from "./values.fixture";

let upNext: ComponentProps<typeof SortableList> | undefined;
const sortable = await import("@avoid.quest/ui/sortable");
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- Dragging needs a layout, which this page doesn't have; kit tests its list by itself.
void mock.module("@avoid.quest/ui/sortable", () => ({
  ...sortable,
  SortableList: (props: typeof upNext) => {
    upNext = props;
    return null;
  },
}));
const { QueuePanel } = await import("../src/client/sections/now/QueuePanel");
await loadDeviceId();

const entry = (id: string) => ({
  id,
  title: id,
  source: `https://example.com/${id}`,
  duration: 90,
});
const state = standIn<ClientSessionState>({
  playback: "room",
  queue: ["film", "one", "two", "three"].map(entry),
  currentEntryId: "film",
  activeProfile: { id: "household", name: "Household" },
  controlling: "tv",
  devices: [{ id: "tv", name: "TV", muted: true, online: true }],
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
});
async function open(
  part: (run: (action: Action) => Promise<boolean>) => ReactNode
) {
  const sent: Action[] = [];
  const web = network({ "GET /api/playback-preview": () => undefined });
  const run = (action: Action) => Promise.resolve(sent.push(action) > 0);
  const page = await draw(
    <PlaybackClockContext
      value={{
        ...emptyPlaybackClock,
        playbackId: "film",
        position: 10,
        duration: 90,
      }}
    >
      <CouchPlayer state={state} run={run}>
        {part(run)}
      </CouchPlayer>
    </PlaybackClockContext>,
    { gate: { state, run } }
  );
  return {
    sent,
    async [Symbol.asyncDispose]() {
      await page[Symbol.asyncDispose]();
      web[Symbol.dispose]();
    },
  };
}

test("an item moved in Up next goes before the one it was put in front of, or last", async () => {
  await using page = await open((run) => (
    <QueuePanel
      state={state}
      credentials={{ origin: "http://couch", token: "test" }}
      connected
      available
      run={run}
    />
  ));
  const { items, onMove } = present(upNext);
  expect(items.map(({ id }) => id)).toEqual(["one", "two", "three"]);
  void onMove({
    id: "three",
    beforeId: "one",
    ids: ["three", "one", "two"],
  });
  void onMove({
    id: "one",
    beforeId: null,
    ids: ["two", "three", "one"],
  });
  expect(page.sent).toEqual([
    { type: "move", entryId: "three", beforeEntryId: "one" },
    { type: "move", entryId: "one", beforeEntryId: null },
  ]);
});

test("a chapter goes to its first second", async () => {
  await using page = await open((run) => (
    <ChaptersTool state={state} run={run} open onOpenChange={() => {}} />
  ));
  await find("dialog", "Chapters");
  const chapter = all("button").find(({ textContent }) =>
    textContent.startsWith("Middle0:42")
  );
  await press(present(chapter));
  expect(page.sent).toEqual([
    { type: "seek", playbackId: "film", position: 42 },
  ]);
});

test("arrow keys pressed quickly on the timeline go to Core as the first and the last", async () => {
  await using page = await open(() => (
    <PlaybackTimeline state={state} connected />
  ));
  const timeline = await find("slider", "Playback position");
  for (let times = 0; times < 3; times++) await strike("ArrowRight", timeline);
  await until(() => page.sent.length > 1, "second seek");
  expect(page.sent).toEqual([
    { type: "seek", playbackId: "film", position: 20 },
    { type: "seek", playbackId: "film", position: 40 },
  ]);
});
