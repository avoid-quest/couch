import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import {
  applyUndo,
  emptied,
  leftStands,
  justQueued,
  queuedStands,
  undoPlan,
  undoStands,
} from "../src/client/session/undo";
import { hadHappened, sameItem } from "../src/client/session/what-failed";
import { stopsHere } from "../src/client/session/where-it-plays";
import { createHub } from "../src/server/hub";
import { playbackMediaId } from "../src/server/progress";
import { catalogueTransport } from "../src/server/providers/http";
import { openStore } from "../src/server/store";
import { playOnQuery, type PlayOutput } from "../src/shared/play-on";
import type { SavedPlaylist } from "../src/shared/playlists";
import type {
  Action,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { present, closed, listening, never, bodyOf } from "./values.fixture";
import { onMessage } from "./whole-state.fixture";

const hostId = "h".repeat(43),
  phoneId = "p".repeat(43),
  speakerId = "s".repeat(43),
  hostToken = "h".repeat(64);

async function until(predicate: () => boolean, ms = 3_000) {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected server selection was not published.");
    await sleep(10);
  }
}

const outputsOf = (state: SessionState) =>
  state.outputs?.map(({ deviceId, picture, sound }) => [
    deviceId,
    picture,
    sound,
  ]);

async function fixture(
  seed?: (store: ReturnType<typeof openStore>, media: string) => void
) {
  const directory = mkdtempSync(join(tmpdir(), "couch-server-selection-")),
    databasePath = join(directory, "couch.sqlite");
  const source = createServer(() => {});
  await listening(source);
  const address = source.address();
  assert.ok(address && typeof address === "object");
  const media = `http://127.0.0.1:${address.port}/media`;
  const store = openStore(databasePath, true);
  const phoneToken = store.pair(phoneId, "Phone"),
    speakerToken = store.pair(speakerId, "Speaker");
  seed?.(store, media);
  store.close();
  const start = () =>
    createHub({ databasePath, hostToken, hostname: "127.0.0.1", port: 0 });
  let hub = await start();
  const sockets: WebSocket[] = [];
  async function connect(token: string, id: string, sharing = "") {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${id}${sharing}`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const pending = new Map<
      string,
      (message: Extract<ServerMessage, { type: "result" }>) => void
    >();
    let state: SessionState | undefined,
      sequence = 0;
    const ready = Promise.withResolvers<void>();
    socket.once("error", ready.reject);
    onMessage(socket, (message) => {
      if (message.type === "state") {
        state = message.state;
        ready.resolve();
      }
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    });
    await ready.promise;
    return {
      socket,
      get state() {
        return present(state);
      },
      command: (action: Action, targetDeviceId?: string) => {
        const { promise, resolve, reject } =
          Promise.withResolvers<SessionState["queueRemoval"]>();
        const requestId = String(++sequence);
        pending.set(requestId, (message) =>
          message.ok
            ? resolve(message.removal)
            : reject(new Error(message.error))
        );
        socket.send(
          JSON.stringify({
            type: "command",
            requestId,
            action,
            targetDeviceId,
          })
        );
        return promise;
      },
    };
  }
  const host = await connect(hostToken, hostId, "&tv=1"),
    phone = await connect(phoneToken, phoneId),
    speaker = await connect(speakerToken, speakerId, "&audio=1&video=1");
  const entry = (id: string) => ({
    id,
    title: id,
    source: media,
  });
  return {
    connect,
    tab: (name: string) => connect(phoneToken, phoneId, `&tab=${name}`),
    host,
    phone,
    speaker,
    speakerToken,
    rest: async (path: string, body?: unknown, token = phoneToken) => {
      const response = await fetch(`${hub.origin}${path}`, {
        method: body === undefined ? "DELETE" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await bodyOf<{
        error?: string;
        playlist?: SavedPlaylist;
      }>(response);
      if (!response.ok) throw new Error(result.error);
      return result;
    },
    entry,
    play: (controller: typeof phone, id: string, deviceId: string) =>
      controller.command({
        type: "enqueue",
        entry: entry(id),
        playNow: true,
        deviceId,
      }),
    reconnect: async () => {
      phone.socket.close();
      await until(() => phone.socket.readyState === WebSocket.CLOSED);
      return connect(phoneToken, phoneId);
    },
    restart: async () => {
      for (const socket of sockets.splice(0)) socket.terminate();
      await hub.close();
      hub = await start();
      return {
        phone: await connect(phoneToken, phoneId),
        speaker: (sharing = "&audio=1&video=1") =>
          connect(speakerToken, speakerId, sharing),
      };
    },
    close: async () => {
      for (const socket of sockets) socket.terminate();
      await hub.close();
      source.closeAllConnections();
      await closed(source);
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

void test("a controller picks a running Playback and keeps its selection when a private pick is refused", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "film", phoneId);
    await until(() => f.phone.state.currentEntryId === "film");
    const film = present(f.phone.state.playback);
    await f.play(f.speaker, "radio", speakerId);
    await until(() => f.speaker.state.currentEntryId === "radio");
    const radio = present(f.speaker.state.playback);

    await f.phone.command({ type: "control", deviceId: hostId });
    await f.phone.command(
      { type: "selectPlayback", playbackId: radio },
      hostId
    );
    await f.phone.command({ type: "control", deviceId: null });
    await until(() => f.phone.state.playback === radio);
    assert.equal(f.phone.state.controlling, speakerId);

    await assert.rejects(
      f.speaker.command({ type: "selectPlayback", playbackId: film }),
      /can't control|let others play/u
    );
    await f.speaker.command({ type: "enqueue", entry: f.entry("next") });
    await until(() => f.phone.state.queue.some((entry) => entry.id === "next"));
    assert.equal(f.speaker.state.playback, radio);
    assert.equal(f.speaker.state.controlling, speakerId);

    await f.phone.command({ type: "stop" });
    await until(
      () =>
        f.phone.state.currentEntryId === "film" &&
        !f.speaker.state.currentEntryId
    );
    await assert.rejects(
      f.phone.command({ type: "selectPlayback", playbackId: radio }),
      /isn't playing anymore/u
    );
    assert.equal(f.phone.state.controlling, phoneId);
  } finally {
    await f.close();
  }
});

void test("Stop returns to this Device's film and Undo returns to the stopped Playback", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "film", phoneId);
    await until(() => f.phone.state.currentEntryId === "film");
    const film = f.phone.state.playback;
    await f.play(f.phone, "radio", speakerId);
    await until(() => f.phone.state.currentEntryId === "radio");
    const radio = f.phone.state;
    const stoppedId = present(radio.player.playbackId);
    await f.play(f.host, "newer", hostId);
    await f.phone.command({ type: "stop" });
    await until(() => f.phone.state.playback === film);
    assert.equal(f.phone.state.controlling, phoneId);
    assert.equal(f.phone.state.currentEntryId, "film");
    const undo = undoPlan(
      { type: "stop", playbackId: stoppedId },
      radio,
      f.phone.state
    );
    assert.ok(undo);
    const stands = undoStands(undo, radio.playback);
    assert.equal(stands(f.phone.state), true);
    await applyUndo(undo, f.phone.command, () => f.phone.state);
    await until(
      () =>
        f.phone.state.playback === radio.playback &&
        f.phone.state.currentEntryId === "radio"
    );
    assert.equal(f.phone.state.controlling, speakerId);
    assert.notEqual(f.phone.state.player.playbackId, stoppedId);
    assert.equal(stands(f.phone.state), false);
    await assert.rejects(f.phone.command({ type: "undoStop", stoppedId }));
  } finally {
    await f.close();
  }
});

void test("while nothing plays, what was cleared or removed from Up next comes back with Undo", async () => {
  const f = await fixture();
  try {
    const queue = async (id: string) => {
      await f.phone.command({
        type: "enqueue",
        entry: { id, title: id, source: `https://example.com/${id}` },
      });
      await until(() => f.phone.state.queue.some((entry) => entry.id === id));
    };
    await queue("one");
    await queue("two");
    for (const action of [
      { type: "clearUpNext" },
      { type: "remove", entryId: "two" },
    ] satisfies Action[]) {
      if (action.type === "remove") {
        await f.phone.command({ type: "remove", entryId: "one" });
        await until(() => f.phone.state.queue.length === 1);
      }
      const before = f.phone.state;
      await f.phone.command(action);
      await until(() => !f.phone.state.queue.length);
      const undo = undoPlan(action, before, f.phone.state);
      assert.ok(undo, action.type);
      assert.equal(undoStands(undo, before.playback)(f.phone.state), true);
      await applyUndo(undo, f.phone.command, () => f.phone.state);
      await until(() => f.phone.state.queue.length === before.queue.length);
    }
  } finally {
    await f.close();
  }
});

void test("Clear Up next has its Undo while something plays elsewhere, which the page doesn't go on to", async () => {
  const f = await fixture();
  try {
    for (const id of ["one", "two"]) {
      await f.phone.command({
        type: "enqueue",
        entry: { id, title: id, source: `https://example.com/${id}` },
      });
      await until(() => f.phone.state.queue.some((entry) => entry.id === id));
    }
    await f.play(f.speaker, "elsewhere", speakerId);
    await until(() => f.phone.state.playbacks?.length === 2);
    const before = f.phone.state;
    assert.equal(before.queue.length, 2);
    const removal = await f.phone.command({ type: "clearUpNext" });
    await until(() => !f.phone.state.queue.length);
    assert.equal(f.phone.state.playback, before.playback);
    const after = emptied(before, f.phone.state, removal);
    const undo = undoPlan({ type: "clearUpNext" }, before, after);
    assert.ok(undo);
    assert.equal(undoStands(undo, before.playback)(f.phone.state), true);
    await applyUndo(undo, f.phone.command, () => f.phone.state);
    await until(() => f.phone.state.playback === before.playback);
    assert.deepEqual(
      f.phone.state.queue.map((entry) => entry.id),
      ["one", "two"]
    );
  } finally {
    await f.close();
  }
});

void test("Try again on another device's Pause never pauses the song that follows", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "song", speakerId);
    await until(() => !!f.phone.state.playbacks?.[0]?.playing);
    const pause: Action = {
      type: "pause",
      playbackId: present(present(f.phone.state.playbacks)[0]).id,
      paused: true,
    };
    const again = sameItem(pause, f.phone.state);
    await f.play(f.speaker, "following", speakerId);
    await until(() => f.phone.state.playbacks?.[0]?.title === "following");
    await assert.rejects(f.phone.command(again), /isn't playing anymore/u);
  } finally {
    await f.close();
  }
});

void test("what each of a Device's tabs queues is told apart", async () => {
  const f = await fixture();
  try {
    const tabs = [await f.tab("first"), await f.tab("second")];
    await Promise.all(
      tabs.map((tab, index) =>
        tab.command({
          type: "enqueue",
          entry: {
            id: `${index}`,
            title: "Song",
            source: `https://example.com/${index}`,
          },
        })
      )
    );
    await until(() => present(tabs[0]).state.queue.length === 2);
    assert.deepEqual(
      present(tabs[0])
        .state.queue.map(
          ({ id, addedBy }) => `${id} ${addedBy?.deviceId} ${addedBy?.tab}`
        )
        .toSorted(),
      [`0 ${phoneId} first`, `1 ${phoneId} second`]
    );
  } finally {
    await f.close();
  }
});

void test("Undo of a Stop goes once somebody else changed Up next", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "film", phoneId);
    await until(() => f.phone.state.currentEntryId === "film");
    const film = f.phone.state;
    await f.phone.command({ type: "stop" });
    await until(() => f.phone.state.currentEntryId === null);
    const undo = undoPlan({ type: "stop" }, film, f.phone.state);
    assert.ok(undo);
    const stands = undoStands(undo, film.playback);
    assert.equal(stands(f.phone.state), true);
    await f.phone.command({
      type: "enqueue",
      entry: { id: "song", title: "song", source: "https://example.com/song" },
    });
    await until(() => f.phone.state.queue.length === 2);
    assert.equal(stands(f.phone.state), false);
    await assert.rejects(
      applyUndo(undo, f.phone.command, () => f.phone.state),
      /too late to undo/u
    );
  } finally {
    await f.close();
  }
});

void test("what was removed or queued can be undone while this page looks at another Playback", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "film", phoneId);
    await until(() => f.phone.state.currentEntryId === "film");
    const film = present(f.phone.state.playback);
    const queue = (id: string) =>
      f.phone.command({
        type: "enqueue",
        entry: { id, title: id, source: "https://example.com/" + id },
      });
    for (const id of ["one", "two", "three"]) await queue(id);
    await until(() => f.phone.state.queue.length === 4);
    const waiting = queuedStands(["two", "three"], film);
    assert.equal(waiting(f.phone.state), true);

    const before = f.phone.state;
    await f.phone.command({ type: "remove", entryId: "one" });
    await until(() => !!f.phone.state.queueRemoval);
    const removal = undoPlan(
      { type: "remove", entryId: "one" },
      before,
      f.phone.state
    );
    assert.ok(removal);
    await f.play(f.phone, "radio", speakerId);
    await until(() => f.phone.state.currentEntryId === "radio");
    assert.equal(undoStands(removal, film)(f.phone.state), true);
    await applyUndo(removal, f.phone.command, () => f.phone.state);
    assert.equal(waiting(f.phone.state), true);
    await f.phone.command({ type: "unqueue", entryIds: ["two", "three"] });
    assert.deepEqual(
      f.phone.state.queue.map((entry) => entry.id),
      ["radio"]
    );

    await f.phone.command({ type: "selectPlayback", playbackId: film });
    await until(() => f.phone.state.playback === film);
    assert.deepEqual(
      f.phone.state.queue.map((entry) => entry.id),
      ["film", "one"]
    );
    assert.equal(waiting(f.phone.state), false);
    await assert.rejects(
      f.phone.command({ type: "unqueue", entryIds: ["film", "two"] }),
      /too late to undo/u
    );
  } finally {
    await f.close();
  }
});

for (const isTv of [true, false])
  for (const by of ["itself", "a phone"])
    void test(`${isTv ? "a TV" : "a laptop"} that ${by} stops shows nothing of what plays elsewhere, and then what a phone plays there`, async () => {
      const f = await fixture();
      try {
        const [own, other] = isTv ? [f.host, f.speaker] : [f.speaker, f.host],
          [ownId, otherId] = isTv ? [hostId, speakerId] : [speakerId, hostId];
        await f.play(own, "film", ownId);
        await until(() => own.state.currentEntryId === "film");
        const film = present(own.state.playback);
        await f.play(other, "elsewhere", otherId);
        await f.phone.command({ type: "selectPlayback", playbackId: film });
        await until(() => f.phone.state.playback === film);
        const stopper = by === "itself" ? own : f.phone;
        await stopper.command({ type: "stop" });
        await until(() => own.state.currentEntryId !== "film");
        for (const page of [own, stopper]) {
          await until(() => page.state.currentEntryId === null);
          const elsewhere = page.state.playbacks?.find(
            (item) => item.title === "elsewhere"
          );
          assert.equal(elsewhere?.running, true);
          assert.notEqual(page.state.playback, elsewhere.id);
        }
        await f.play(f.phone, "new", ownId);
        await until(() => own.state.currentEntryId === "new");
        assert.deepEqual(outputsOf(own.state), [[ownId, true, true]]);
        assert.equal(other.state.currentEntryId, "elsewhere");
      } finally {
        await f.close();
      }
    });

const visitorId = "v".repeat(43),
  guestId = "g".repeat(43);
async function party() {
  const tokens: string[] = [];
  const f = await fixture((store) => {
    tokens.push(store.pair(guestId, "Guest"), store.pair(visitorId, "Visitor"));
  });
  const [guest, visitor] = [
    await f.connect(present(tokens[0]), guestId, "&audio=1&video=1"),
    await f.connect(present(tokens[1]), visitorId),
  ];
  return { ...f, guest, visitor };
}
const staysOn = async (
  page: { state: SessionState },
  id: string | null,
  heard: string
) => {
  await until(
    () => !!page.state.playbacks?.some((item) => item.title === heard)
  );
  await sleep(100);
  assert.equal(page.state.currentEntryId, id);
};

for (const over of ["is stopped", "goes offline for a moment"])
  void test(`a pick that ${over} is over for good: what plays there next isn't shown again`, async () => {
    const f = await fixture();
    try {
      await f.play(f.speaker, "film", speakerId);
      await f.play(f.phone, "own", phoneId);
      await f.phone.command({
        type: "selectPlayback",
        playbackId: present(f.speaker.state.playback),
      });
      await until(() => f.phone.state.currentEntryId === "film");
      let speaker = f.speaker;
      if (over === "is stopped") await f.speaker.command({ type: "stop" });
      else speaker.socket.close();
      await until(() => f.phone.state.currentEntryId === "own");
      if (over !== "is stopped")
        speaker = await f.connect(
          f.speakerToken,
          speakerId,
          "&audio=1&video=1"
        );
      await f.play(speaker, "next", speakerId);
      await staysOn(f.phone, "own", "next");
    } finally {
      await f.close();
    }
  });

void test("a page that had just opened and stops what the house hears doesn't go back to it later", async () => {
  const f = await party();
  try {
    await f.play(f.host, "film", hostId);
    await until(() => f.guest.state.currentEntryId === "film");
    await f.guest.command({ type: "stop" });
    await f.play(f.phone, "sent", guestId);
    await until(() => f.guest.state.currentEntryId === "sent");
    await f.play(f.host, "next", hostId);
    await staysOn(f.guest, "sent", "next");
  } finally {
    await f.close();
  }
});

for (const [how, go] of [
  [
    "joins the party",
    (f: Awaited<ReturnType<typeof party>>, playbackId: string) =>
      f.guest.command({
        type: "output",
        playbackId,
        deviceId: guestId,
        level: 40,
      }),
  ],
  [
    "is unpaired",
    (f: Awaited<ReturnType<typeof party>>) =>
      f.rest(`/api/devices/${guestId}`, undefined, hostToken),
  ],
] as const)
  void test(`nobody's Queue goes to a stopped list whose last Device ${how}`, async () => {
    const f = await party();
    try {
      await f.play(f.guest, "stopped", guestId);
      await f.guest.command({ type: "enqueue", entry: f.entry("left") });
      await f.guest.command({ type: "stop" });
      await f.play(f.phone, "music", speakerId);
      await until(() => f.speaker.state.currentEntryId === "music");
      await go(f, present(f.speaker.state.playback));
      await f.visitor.command({ type: "enqueue", entry: f.entry("mine") });
      await until(
        () =>
          f.speaker.state.queue.map((entry) => entry.id).join() === "music,mine"
      );
    } finally {
      await f.close();
    }
  });

void test("a phone that comes back after its Stop is the same phone: nothing of what others play, in any window", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "own", phoneId);
    await until(() => f.phone.state.currentEntryId === "own");
    const own = f.phone.state.playback;
    await f.phone.command({ type: "stop" });
    await f.play(f.host, "film", hostId);
    const second = await f.tab("second");
    assert.equal(second.state.currentEntryId, null);
    second.socket.close();
    f.phone.socket.close();
    await until(
      () => !f.host.state.playbacks?.some((item) => item.id === own),
      12_000
    );
    for (const back of [
      await f.reconnect(),
      await f.reconnect(),
      await f.tab("third"),
    ])
      await staysOn(back, null, "film");
  } finally {
    await f.close();
  }
});

void test("who only queues stays with the list they added to, whatever starts meanwhile", async () => {
  const f = await party();
  try {
    await f.play(f.phone, "music", speakerId);
    await until(() => f.visitor.state.currentEntryId === "music");
    await f.visitor.command({ type: "enqueue", entry: f.entry("one") });
    await f.play(f.host, "couch", hostId);
    await staysOn(f.visitor, "music", "couch");
    await f.visitor.command({ type: "enqueue", entry: f.entry("two") });
    await until(
      () =>
        f.speaker.state.queue.map((entry) => entry.id).join() ===
        "music,one,two"
    );
  } finally {
    await f.close();
  }
});

void test("who queued on the house's list goes on with it once it's stopped, not with their own stopped one", async () => {
  const f = await party();
  try {
    await f.play(f.host, "house", hostId);
    await f.play(f.guest, "own", guestId);
    await f.guest.command({ type: "stop" });
    await f.guest.command({ type: "enqueue", entry: f.entry("one") });
    await until(() => f.guest.state.currentEntryId === "house");
    await f.host.command({ type: "stop" });
    await until(() => f.guest.state.currentEntryId === null);
    await f.guest.command({ type: "enqueue", entry: f.entry("two") });
    await until(
      () =>
        f.host.state.queue.map((entry) => entry.id).join() === "house,one,two"
    );
  } finally {
    await f.close();
  }
});

const songs = (page: { state: SessionState }) =>
  page.state.queue.map((entry) => entry.id).join();
void test("after Play on and a Stop, the next song goes to what the house hears, not to a new list on that Device", async () => {
  const f = await party();
  try {
    await f.play(f.phone, "film", hostId);
    await f.phone.command({ type: "stop" });
    await f.play(f.guest, "party", speakerId);
    await f.phone.command({ type: "enqueue", entry: f.entry("song") });
    await until(() => songs(f.speaker) === "party,song");
    assert.equal(f.phone.state.playback, f.speaker.state.playback);
  } finally {
    await f.close();
  }
});

void test("a Device that has only chosen where its Play goes queues on what plays there", async () => {
  const f = await party();
  try {
    await f.play(f.guest, "party", speakerId);
    await f.play(f.host, "couch", hostId);
    await f.visitor.command({ type: "playsOn", deviceId: speakerId });
    await f.visitor.command({ type: "enqueue", entry: f.entry("song") });
    await until(() => songs(f.speaker) === "party,song");
  } finally {
    await f.close();
  }
});

for (const how of ["waits for a Device", "is on a Device that's offline"])
  void test(`a song goes to what the house hears, not to what the window shows while that ${how}`, async () => {
    const f = await fixture();
    try {
      await f.play(f.speaker, "film", speakerId);
      const film = present(f.speaker.state.playback);
      await f.phone.command({ type: "selectPlayback", playbackId: film });
      if (how === "waits for a Device")
        await f.speaker.command({
          type: "output",
          deviceId: speakerId,
          level: 0,
          picture: false,
        });
      else f.speaker.socket.close();
      await until(
        () =>
          !f.phone.state.devices?.some(
            (it) => it.id === speakerId && it.online
          ) || !f.phone.state.outputs?.length
      );
      await f.play(f.host, "party", hostId);
      assert.equal(f.phone.state.playback, film);
      await f.phone.command({ type: "enqueue", entry: f.entry("song") });
      await until(() => songs(f.host) === "party,song");
      assert.equal(f.phone.state.playback, f.host.state.playback);
    } finally {
      await f.close();
    }
  });

void test("while the Couch computer is offline, a song goes to the party that plays, not to its Up next", async () => {
  const f = await party();
  try {
    await f.play(f.host, "couch", hostId);
    await f.play(f.guest, "party", speakerId);
    f.host.socket.close();
    await until(
      () =>
        !f.visitor.state.devices?.some((it) => it.id === hostId && it.online)
    );
    await f.visitor.command({ type: "enqueue", entry: f.entry("song") });
    await until(() => songs(f.speaker) === "party,song");
  } finally {
    await f.close();
  }
});

for (const undone of [false, true])
  void test(`after a Stop, who had looked at the film ${undone ? "sees it again with Undo" : "doesn't go on to what is played there next"}`, async () => {
    const f = await party();
    try {
      await f.play(f.host, "film", hostId);
      await f.host.command({ type: "enqueue", entry: f.entry("later") });
      await f.phone.command({
        type: "selectPlayback",
        playbackId: present(f.host.state.playback),
      });
      const stoppedId = present(f.host.state.player.playbackId);
      await f.guest.command({ type: "stop" });
      const looking = [f.phone, f.guest];
      await until(() =>
        looking.every((page) => page.state.currentEntryId === null)
      );
      if (undone) {
        await f.host.command({ type: "undoStop", stoppedId });
        await until(() =>
          looking.every((page) => page.state.currentEntryId === "film")
        );
        return;
      }
      await f.play(f.visitor, "next", hostId);
      await until(() => f.host.state.currentEntryId === "next");
      for (const page of looking) await staysOn(page, null, "next");
    } finally {
      await f.close();
    }
  });

void test("what a Device picked stays its pick while it waits for a Device, also once its own is stopped", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "own", phoneId);
    await f.play(f.speaker, "list", speakerId);
    const list = present(f.speaker.state.playback);
    await f.phone.command({ type: "selectPlayback", playbackId: list });
    await f.speaker.command({
      type: "output",
      deviceId: speakerId,
      level: 0,
      picture: false,
    });
    await until(() => !f.phone.state.outputs?.length);
    assert.equal(f.phone.state.playback, list);
    await f.phone.command({
      type: "stop",
      playbackId: present(
        present(f.phone.state.playbacks).find((item) => item.title === "own")
      ).id,
    });
    await staysOn(f.phone, "list", "list");
  } finally {
    await f.close();
  }
});

void test("a Device goes back to its own film that waits, once what it had picked is stopped", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "film", speakerId);
    const film = present(f.speaker.state.playback);
    await f.play(f.host, "other", hostId);
    await f.speaker.command({
      type: "selectPlayback",
      playbackId: present(f.host.state.playback),
    });
    const off = { deviceId: speakerId, level: 0, picture: false };
    await f.phone.command({ type: "output", playbackId: film, ...off });
    assert.equal(f.speaker.state.currentEntryId, "other");
    await f.host.command({ type: "stop" });
    await until(() => f.speaker.state.playback === film);
  } finally {
    await f.close();
  }
});

void test("a pick stays with what was picked when one of its Devices starts something else", async () => {
  const f = await fixture();
  try {
    await f.play(f.host, "music", hostId);
    await f.host.command({
      type: "output",
      deviceId: speakerId,
      picture: false,
      level: 40,
    });
    await until(() => f.host.state.outputs?.length === 2);
    await f.phone.command({
      type: "selectPlayback",
      playbackId: present(f.host.state.playback),
    });
    const music = f.host.state.playback;
    await until(() => f.phone.state.playback === music);
    const [page, id] =
      f.phone.state.controlling === hostId
        ? [f.host, hostId]
        : [f.speaker, speakerId];
    await f.play(page, "other", id);
    await staysOn(f.phone, "music", "other");
    assert.equal(f.phone.state.playback, music);
  } finally {
    await f.close();
  }
});

void test("a Device that left a group goes on showing it, until something is played on that Device", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "film", speakerId);
    await until(() => f.speaker.state.currentEntryId === "film");
    await f.speaker.command({
      type: "output",
      deviceId: hostId,
      picture: true,
      level: 40,
    });
    await until(() => f.speaker.state.outputs?.length === 2);
    await f.speaker.command({
      type: "output",
      deviceId: speakerId,
      picture: false,
      level: 0,
    });
    await until(() => f.speaker.state.outputs?.length === 1);
    assert.equal(f.speaker.state.currentEntryId, "film");
    await f.play(f.phone, "new", speakerId);
    await until(() => f.speaker.state.currentEntryId === "new");
    assert.equal(f.host.state.currentEntryId, "film");
  } finally {
    await f.close();
  }
});

void test("what waits for a Device shows where it was, and on a TV, not on a Device that stopped something else", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "own", phoneId);
    await until(() => f.phone.state.currentEntryId === "own");
    await f.phone.command({ type: "stop" });
    await f.play(f.speaker, "film", speakerId);
    await until(() => f.speaker.state.currentEntryId === "film");
    const film = f.speaker.state.playback;
    await f.speaker.command({
      type: "output",
      deviceId: speakerId,
      picture: false,
      level: 0,
    });
    await until(() => f.speaker.state.outputs?.length === 0);
    for (const page of [f.speaker, f.host])
      await until(() => page.state.playback === film);
    await until(() => f.phone.state.playbacks?.length === 1, 12_000);
    assert.equal(f.phone.state.playback, null);
  } finally {
    await f.close();
  }
});

void test("what a person at a Device chose to look at stays while it plays, whatever is played there meanwhile", async () => {
  const f = await fixture();
  try {
    await f.play(f.host, "radio", hostId);
    await f.play(f.speaker, "film", speakerId);
    await until(() => f.speaker.state.currentEntryId === "film");
    await f.speaker.command({
      type: "selectPlayback",
      playbackId: present(f.host.state.playback),
    });
    await until(() => f.speaker.state.currentEntryId === "radio");
    await f.play(f.phone, "new", speakerId);
    await until(() => f.phone.state.currentEntryId === "new");
    assert.equal(f.speaker.state.currentEntryId, "radio");
    await f.host.command({ type: "stop" });
    await until(() => f.speaker.state.currentEntryId === "new");
    assert.equal(f.speaker.state.controlling, speakerId);
  } finally {
    await f.close();
  }
});

void test("a phone's Remote stays with its TV after a Stop, and sees what is played there next", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "elsewhere", speakerId);
    await f.play(f.host, "film", hostId);
    await f.phone.command({ type: "control", deviceId: hostId });
    await until(() => f.phone.state.currentEntryId === "film");
    await f.phone.command({ type: "stop" }, hostId);
    await until(() => f.phone.state.currentEntryId === null);
    assert.equal(f.phone.state.controlling, hostId);
    await f.play(f.host, "next", hostId);
    await until(() => f.phone.state.currentEntryId === "next");
    assert.equal(f.phone.state.controlling, hostId);
  } finally {
    await f.close();
  }
});

void test("a Playback that is emptied leaves its window on its own Device, whatever else runs", async () => {
  const f = await fixture();
  try {
    await f.play(f.host, "shared", hostId);
    await f.play(f.speaker, "newer", speakerId);
    await f.play(f.phone, "ended", phoneId);
    await until(() => f.phone.state.currentEntryId === "ended");
    await f.phone.command({ type: "remove", entryId: "ended" });
    await until(() => f.phone.state.currentEntryId === null);
    assert.equal(f.phone.state.controlling, phoneId);
  } finally {
    await f.close();
  }
});

void test("leaving Remote or closing its window restores the previously controlled Playback", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "here", phoneId);
    await f.play(f.phone, "film", speakerId);
    await until(() => f.phone.state.currentEntryId === "film");
    const film = f.phone.state.playback;
    await f.phone.command({ type: "control", deviceId: hostId });
    await until(() => f.phone.state.controlling === hostId);
    await f.phone.command({ type: "control", deviceId: null });
    await until(() => f.phone.state.playback === film);
    assert.equal(f.phone.state.controlling, speakerId);
    await f.phone.command({ type: "control", deviceId: hostId });
    await until(() => f.phone.state.controlling === hostId);
    const returned = await f.reconnect();
    assert.equal(returned.state.playback, film);
    assert.equal(returned.state.controlling, speakerId);
    await returned.command({ type: "control", deviceId: hostId });
    await f.speaker.command({ type: "remove", entryId: "film" });
    await returned.command({ type: "control", deviceId: null });
    await until(() => returned.state.currentEntryId === "here");
  } finally {
    await f.close();
  }
});

void test("leaving Remote never hands a window a Playback it did not control before", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "elsewhere", speakerId);
    await until(
      () =>
        !!f.phone.state.playbacks?.some((item) => item.title === "elsewhere")
    );
    const idle = f.phone.state.playback;
    await f.phone.command({ type: "control", deviceId: hostId });
    await f.phone.command({ type: "control", deviceId: null });
    await sleep(200);
    assert.equal(f.phone.state.controlling, phoneId);
    assert.equal(f.phone.state.playback, idle);
  } finally {
    await f.close();
  }
});

void test("an idle window reaches what plays elsewhere, and its Play starts on its own Device", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "elsewhere", speakerId);
    await until(() => f.phone.state.currentEntryId === "elsewhere");
    assert.equal(f.phone.state.controls?.programme, true);
    assert.equal(f.host.state.playback, null);
    await f.phone.command({
      type: "enqueue",
      entry: f.entry("film"),
      playNow: true,
    });
    await until(() => f.phone.state.currentEntryId === "film");
    assert.deepEqual(
      f.phone.state.outputs?.map((output) => output.deviceId),
      [phoneId]
    );
  } finally {
    await f.close();
  }
});

void test("unpairing a Playback's last receiver releases it even when nothing else plays", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "film", speakerId);
    await f.rest(`/api/devices/${speakerId}`, undefined, hostToken);
    await until(
      () =>
        f.phone.state.devices?.some((device) => device.id === speakerId) ===
        false
    );
    assert.equal(f.phone.state.controlling, phoneId);
  } finally {
    await f.close();
  }
});

void test(
  "controllers start on their own Device and return to their selected live mix",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      assert.equal(f.phone.state.controlling, phoneId);
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("mix"),
        playNow: true,
        deviceId: speakerId,
      });
      await f.phone.command({ type: "output", deviceId: hostId, level: 30 });
      await until(
        () =>
          f.phone.state.controlling === speakerId &&
          f.phone.state.outputs?.length === 2
      );
      const playback = f.phone.state.playback;
      const returned = await f.reconnect();
      assert.equal(returned.state.controlling, speakerId);
      assert.equal(returned.state.playback, playback);
      assert.deepEqual(
        returned.state.outputs?.map((output) => output.deviceId),
        [speakerId, hostId]
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Play on is where the next Play goes too, also once nothing plays there and after a reconnect",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("ended"),
        playNow: true,
        deviceId: speakerId,
      });
      await f.phone.command({ type: "remove", entryId: "ended" });
      await until(() => !f.phone.state.queue.length);
      assert.equal(f.phone.state.controlling, speakerId);
      const returned = await f.reconnect();
      assert.deepEqual(returned.state.playsOn, { deviceId: speakerId });
      await returned.command({
        type: "enqueue",
        entry: f.entry("next"),
        playNow: true,
      });
      await until(() => returned.state.currentEntryId === "next");
      assert.deepEqual(outputsOf(returned.state), [[speakerId, true, true]]);
    } finally {
      await f.close();
    }
  }
);

void test("an idle Device chosen for Play keeps it across a restart, and another window's stays its own", async () => {
  const f = await fixture();
  try {
    await f.phone.command({ type: "playsOn", deviceId: speakerId });
    await until(() => f.phone.state.playsOn?.deviceId === speakerId);
    assert.equal(f.phone.state.playbacks?.length, 0);
    assert.deepEqual(f.speaker.state.playsOn, { deviceId: speakerId });
    assert.deepEqual(f.host.state.playsOn, { deviceId: hostId });
    await assert.rejects(
      f.speaker.command({ type: "playsOn", deviceId: phoneId }),
      /let others/u
    );

    const again = await f.restart();
    assert.deepEqual(again.phone.state.playsOn, {
      deviceId: phoneId,
      missing: { deviceId: speakerId, reason: "offline" },
    });
    await again.speaker();
    await until(() => again.phone.state.playsOn?.deviceId === speakerId);
    await again.phone.command({
      type: "enqueue",
      entry: f.entry("film"),
      playNow: true,
    });
    await until(() => again.phone.state.currentEntryId === "film");
    assert.deepEqual(outputsOf(again.phone.state), [[speakerId, true, true]]);
    await again.phone.command({ type: "playsOn", deviceId: null });
    await until(() => again.phone.state.playsOn?.deviceId === phoneId);
  } finally {
    await f.close();
  }
});

void test("Play falls back to this Device, and says why, once the chosen one is private or removed", async () => {
  const f = await fixture();
  try {
    await f.phone.command({ type: "playsOn", deviceId: speakerId });
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: false, video: false },
    });
    await until(() => f.phone.state.playsOn?.missing?.reason === "private");
    await f.phone.command({
      type: "enqueue",
      entry: f.entry("here"),
      playNow: true,
    });
    await until(() => f.phone.state.currentEntryId === "here");
    assert.deepEqual(outputsOf(f.phone.state), [[phoneId, true, true]]);
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: true, video: false },
    });
    await until(() => f.phone.state.playsOn?.deviceId === speakerId);
    await f.rest(`/api/devices/${speakerId}`, undefined, hostToken);
    await until(() => f.phone.state.playsOn?.missing?.reason === "removed");
    assert.equal(f.phone.state.playsOn?.deviceId, phoneId);
  } finally {
    await f.close();
  }
});

void test("what this window looks at leaves where its Play goes alone", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "radio", speakerId);
    await f.play(f.phone, "film", phoneId);
    const radio = present(f.speaker.state.playback);
    await f.phone.command({ type: "selectPlayback", playbackId: radio });
    await until(() => f.phone.state.playback === radio);
    assert.deepEqual(f.phone.state.playsOn, { deviceId: phoneId });
    await f.phone.command({
      type: "enqueue",
      entry: f.entry("next"),
      playNow: true,
    });
    await until(() => f.phone.state.currentEntryId === "next");
    assert.deepEqual(outputsOf(f.phone.state), [[phoneId, true, true]]);
    assert.equal(f.speaker.state.currentEntryId, "radio");
  } finally {
    await f.close();
  }
});

void test("Play on several Devices starts one Playback there, picture and sound apart, and leaves the rest playing", async () => {
  const f = await fixture();
  try {
    await f.play(f.host, "cartoons", hostId);
    await f.play(f.speaker, "radio", speakerId);
    await f.phone.command({
      type: "enqueue",
      entry: f.entry("film"),
      playNow: true,
      outputs: [
        { deviceId: speakerId, sound: false },
        { deviceId: phoneId, picture: false },
      ],
    });
    await until(() => f.phone.state.currentEntryId === "film");
    const film = f.phone.state.playback;
    assert.deepEqual(outputsOf(f.phone.state), [
      [speakerId, true, false],
      [phoneId, false, true],
    ]);
    assert.equal(
      f.phone.state.playbacks?.find((item) => item.id === film)?.delivery,
      "scheduled",
      "they play in sync"
    );
    assert.equal(f.phone.state.playsOn?.deviceId, speakerId);
    assert.equal(f.host.state.currentEntryId, "cartoons");
    await f.phone.command({
      type: "enqueue",
      entry: f.entry("second"),
      playNow: true,
      outputs: [
        { deviceId: speakerId, picture: true, sound: true },
        { deviceId: phoneId, picture: true, sound: true },
      ],
    });
    await until(() => f.phone.state.currentEntryId === "second");
    assert.equal(f.phone.state.playback, film);
    assert.deepEqual(outputsOf(f.phone.state), [
      [speakerId, true, true],
      [phoneId, true, true],
    ]);
  } finally {
    await f.close();
  }
});

void test("everyone who queues before anything plays fills one Up next on the Couch, unless they chose a place", async () => {
  let guestToken = "";
  const newcomerId = "g".repeat(43);
  const f = await fixture((store) => {
    guestToken = store.pair(newcomerId, "Guest");
  });
  try {
    const guest = await f.connect(guestToken, newcomerId);
    for (const [who, id] of [
      [f.phone, "one"],
      [guest, "two"],
      [f.speaker, "three"],
    ] as const)
      await who.command({ type: "enqueue", entry: f.entry(id) });
    for (const who of [f.phone, guest, f.speaker, f.host])
      await until(
        () =>
          who.state.queue.map((entry) => entry.id).join() === "one,two,three"
      );
    assert.equal(f.phone.state.playbacks?.length, 1);
    assert.deepEqual(outputsOf(f.phone.state), [[hostId, true, true]]);
    assert.deepEqual(f.phone.state.playsOn, { deviceId: phoneId });
  } finally {
    await f.close();
  }
  const g = await fixture();
  try {
    await g.phone.command({ type: "playsOn", deviceId: speakerId });
    await g.phone.command({ type: "enqueue", entry: g.entry("here") });
    await until(() => g.phone.state.queue.length === 1);
    assert.deepEqual(outputsOf(g.phone.state), [[speakerId, true, true]]);
  } finally {
    await g.close();
  }
});

void test("an idle Device queues on the Couch, not on what somebody plays on a Device of their own, unless it opened that", async () => {
  const f = await fixture();
  try {
    await f.speaker.command({
      type: "enqueue",
      entry: f.entry("theirs"),
      playNow: true,
    });
    await f.speaker.command({ type: "enqueue", entry: f.entry("waits") });
    await until(() => f.phone.state.queue.length === 2);
    const theirs = present(f.phone.state.playback);
    await f.phone.command({ type: "clearUpNext" });
    await until(() => f.speaker.state.queue.length === 1);
    await f.phone.command({ type: "enqueue", entry: f.entry("mine") });
    await until(() => f.phone.state.queue[0]?.id === "mine");
    assert.deepEqual(outputsOf(f.phone.state), [[hostId, true, true]]);
    assert.equal(f.speaker.state.queue.length, 1);

    await f.phone.command({ type: "selectPlayback", playbackId: theirs });
    await f.phone.command({ type: "enqueue", entry: f.entry("for-them") });
    await until(() => f.speaker.state.queue.length === 2);
  } finally {
    await f.close();
  }
});

void test("an idle Device queues on what somebody plays on a speaker they chose, which the house hears", async () => {
  let guestToken = "";
  const newcomerId = "g".repeat(43);
  const f = await fixture((store) => {
    guestToken = store.pair(newcomerId, "Guest");
  });
  try {
    const guest = await f.connect(guestToken, newcomerId);
    await guest.command({
      type: "enqueue",
      entry: f.entry("music"),
      playNow: true,
      outputs: [{ deviceId: speakerId }],
    });
    await until(() => f.phone.state.currentEntryId === "music");
    await f.phone.command({ type: "enqueue", entry: f.entry("mine") });
    await until(
      () => guest.state.queue.map((entry) => entry.id).join() === "music,mine"
    );
    assert.deepEqual(outputsOf(f.phone.state), [[speakerId, true, true]]);
  } finally {
    await f.close();
  }
});

for (const when of [
  "while its Undo stands",
  "later",
  "and the place it chose is off",
] as const)
  void test(`a Device that stopped its own queues on what the house hears, ${when}`, async () => {
    let guestToken = "";
    const f = await fixture((store) => {
      guestToken = store.pair(guestId, "Guest");
    });
    try {
      const guest = await f.connect(guestToken, guestId);
      await guest.command({
        type: "enqueue",
        entry: f.entry("music"),
        playNow: true,
        outputs: [{ deviceId: speakerId }],
      });
      if (when === "and the place it chose is off") {
        await f.phone.command({ type: "playsOn", deviceId: hostId });
        f.host.socket.close();
        await until(() => f.phone.state.playsOn?.missing?.reason === "offline");
        await f.phone.command({
          type: "enqueue",
          entry: f.entry("own"),
          playNow: true,
        });
      } else await f.play(f.phone, "own", phoneId);
      await until(() => f.phone.state.currentEntryId === "own");
      const own = f.phone.state.playback;
      await f.phone.command({ type: "stop" });
      if (when === "later") {
        await until(
          () => !f.phone.state.playbacks?.some((item) => item.id === own),
          12_000
        );
        await f.phone.command({
          type: "preferences",
          profileId: "household",
          preferences: { autoplay: false },
        });
        await until(
          () => f.phone.state.preferences?.profile.autoplay === false
        );
        assert.equal(f.phone.state.playback, null);
        assert.equal(f.phone.state.playbacks?.length, 1);
      }
      await f.phone.command({ type: "enqueue", entry: f.entry("mine") });
      await until(
        () => guest.state.queue.map((entry) => entry.id).join() === "music,mine"
      );
      await until(() => f.phone.state.playback === guest.state.playback);
      assert.equal(f.phone.state.currentEntryId, "music");
    } finally {
      await f.close();
    }
  });

void test("what a Device queues goes to its pick, then to its own, then to the house, then to what it just stopped", async () => {
  const f = await fixture();
  try {
    const queue = async (id: string) => {
      await f.phone.command({ type: "enqueue", entry: f.entry(id) });
      await until(() => f.phone.state.queue.some((entry) => entry.id === id));
      return f.phone.state.currentEntryId;
    };
    await f.play(f.host, "couch", hostId);
    await f.play(f.speaker, "radio", speakerId);
    const radio = present(f.speaker.state.playback);
    await f.play(f.phone, "own", phoneId);
    await until(() => f.phone.state.currentEntryId === "own");
    await f.phone.command({ type: "selectPlayback", playbackId: radio });
    await until(() => f.phone.state.currentEntryId === "radio");
    assert.equal(await queue("for-pick"), "radio");
    await f.speaker.command({ type: "stop" });
    await until(() => f.phone.state.currentEntryId === "own");
    assert.equal(await queue("for-own"), "own");
    await f.phone.command({ type: "stop" });
    assert.equal(await queue("for-house"), "couch");

    await f.phone.command({ type: "stop" });
    await until(() => f.phone.state.currentEntryId === null);
    const stopped = f.phone.state.playback;
    assert.equal(await queue("for-stopped"), null);
    assert.equal(f.phone.state.playback, stopped);
  } finally {
    await f.close();
  }
});

void test("Undo of a Queue that went to another list takes back only that, not what this page queued there before", async () => {
  const f = await fixture();
  try {
    const ids = () => f.host.state.queue.map((entry) => entry.id).join();
    await f.play(f.host, "couch", hostId);
    await until(() => f.phone.state.currentEntryId === "couch");
    const known = new Set<string>();
    const queue = async (id: string) => {
      const before = f.phone.state;
      for (const entry of before.queue) known.add(entry.id);
      await f.phone.command({ type: "enqueue", entry: f.entry(id) });
      await until(() => f.phone.state.queue.some((entry) => entry.id === id));
      return justQueued(
        before,
        f.phone.state,
        known,
        (by) => by.deviceId === phoneId
      );
    };
    const all = await queue("earlier");
    assert.deepEqual(
      all.map((entry) => entry.id),
      ["earlier"]
    );
    await f.play(f.phone, "own", phoneId);
    await until(() => f.phone.state.currentEntryId === "own");
    known.add("earlier");
    await f.phone.command({ type: "stop" });
    await until(() => f.phone.state.currentEntryId === null);
    const added = await queue("mine");
    assert.equal(ids(), "couch,earlier,mine");
    assert.deepEqual(
      added.map((entry) => entry.id),
      ["mine"]
    );
    assert.equal(
      queuedStands(["mine"], f.phone.state.playback)(f.phone.state),
      true
    );
    await f.phone.command({
      type: "unqueue",
      entryIds: added.map((entry) => entry.id),
    });
    await until(() => ids() === "couch,earlier");
  } finally {
    await f.close();
  }
});

void test("a Device that stopped its own queues on what waits for a Device, and sees it", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "waits", speakerId);
    await until(() => f.speaker.state.currentEntryId === "waits");
    const waits = f.speaker.state.playback;
    await f.speaker.command({
      type: "output",
      deviceId: speakerId,
      picture: false,
      level: 0,
    });
    await until(() => f.speaker.state.outputs?.length === 0);
    await f.play(f.phone, "own", phoneId);
    await until(() => f.phone.state.currentEntryId === "own");
    await f.phone.command({ type: "stop" });
    await until(() => f.phone.state.currentEntryId === null);
    await f.phone.command({ type: "enqueue", entry: f.entry("mine") });
    await until(() => f.phone.state.playback === waits);
    assert.deepEqual(
      f.phone.state.queue.map((entry) => entry.id),
      ["waits", "mine"]
    );
  } finally {
    await f.close();
  }
});

for (const [how, gone] of [
  [
    "leaves",
    (f: Awaited<ReturnType<typeof fixture>>) =>
      f.phone.command({ type: "output", deviceId: phoneId, level: 0 }),
  ],
  [
    "plays something else",
    (f: Awaited<ReturnType<typeof fixture>>) =>
      f.play(f.phone, "other", phoneId),
  ],
  [
    "closes its page",
    async (f: Awaited<ReturnType<typeof fixture>>) => {
      f.phone.socket.close();
      await until(
        () =>
          !f.speaker.state.devices?.find((device) => device.id === phoneId)
            ?.online
      );
    },
  ],
] as const)
  void test(`once the Device with a split's sound ${how}, a plain Play has its sound on the one that's left`, async () => {
    const f = await fixture();
    try {
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("film"),
        playNow: true,
        outputs: [
          { deviceId: speakerId, picture: true, sound: false },
          { deviceId: phoneId, picture: false, sound: true },
        ],
      });
      const play = async (id: string) => {
        await f.speaker.command({
          type: "enqueue",
          entry: f.entry(id),
          playNow: true,
        });
        await until(() => f.speaker.state.currentEntryId === id);
        return present(outputsOf(f.speaker.state)).find(
          ([itemId]) => itemId === speakerId
        );
      };
      assert.deepEqual(
        await play("second"),
        [speakerId, true, false],
        "the split goes on"
      );
      await gone(f);
      assert.deepEqual(await play("third"), [speakerId, true, true]);
      await f.speaker.command({
        type: "output",
        deviceId: speakerId,
        level: 0,
      });
      assert.deepEqual(await play("fourth"), [speakerId, true, false]);
    } finally {
      await f.close();
    }
  });

void test("a split of picture and sound is for its own Play: the next one plays everything it may", async () => {
  let mediaId = "";
  const f = await fixture((store, source) => {
    const film = { id: "film", title: "film", source };
    mediaId = present(playbackMediaId(film));
    store.saveProgress(
      "household",
      {
        mediaId,
        title: "film",
        position: 9,
        duration: 90,
        watched: false,
        lastPlayedAt: 1,
      },
      film
    );
  });
  try {
    const play = (id: string, outputs: PlayOutput[]) =>
      f.phone.command({
        type: "enqueue",
        entry: f.entry(id),
        playNow: true,
        outputs,
      });
    const apart = [
      { deviceId: speakerId, picture: true, sound: false },
      { deviceId: phoneId, picture: false, sound: true },
    ];
    const everything = [
      [speakerId, true, true],
      [phoneId, true, true],
    ];
    await play("film", apart);
    await until(() => f.phone.state.currentEntryId === "film");
    await play("music", [{ deviceId: speakerId }, { deviceId: phoneId }]);
    await until(() => f.phone.state.currentEntryId === "music");
    assert.deepEqual(outputsOf(f.phone.state), everything);
    await play("again", apart);
    await until(() => f.phone.state.currentEntryId === "again");
    const both = playOnQuery(
      everything.map(([deviceId]) => ({
        deviceId: String(deviceId),
        picture: true,
        sound: true,
      }))
    );
    await f.rest(`/api/progress/${encodeURIComponent(mediaId)}/play${both}`, {
      profileId: "household",
    });
    await until(
      () =>
        JSON.stringify(outputsOf(f.phone.state)) === JSON.stringify(everything)
    );
    await play("silent", [
      { deviceId: speakerId, picture: true, sound: false },
    ]);
    await until(() => f.phone.state.currentEntryId === "silent");
    assert.deepEqual(outputsOf(f.phone.state), [[speakerId, true, false]]);
    await f.play(f.phone, "heard", speakerId);
    await until(() => f.phone.state.currentEntryId === "heard");
    assert.deepEqual(outputsOf(f.phone.state), [[speakerId, true, true]]);
  } finally {
    await f.close();
  }
});

void test("Play on several Devices changes nothing when one of them isn't shared, is offline or is named twice", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "here", phoneId);
    await f.play(f.speaker, "radio", speakerId);
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: true, video: false },
    });
    const playOn = (outputs: PlayOutput[]) =>
      f.phone.command({
        type: "enqueue",
        entry: f.entry("film"),
        playNow: true,
        outputs,
      });
    const unchanged = () => {
      assert.deepEqual(
        f.host.state.playbacks?.map((item) =>
          item.outputs.map((output) => output.deviceId)
        ),
        [[phoneId], [speakerId]]
      );
      assert.deepEqual(f.phone.state.playsOn, { deviceId: phoneId });
    };
    await assert.rejects(
      playOn([{ deviceId: phoneId }, { deviceId: speakerId, picture: true }]),
      /Speaker doesn't let others use its screen/u
    );
    unchanged();
    await f.speaker.command({ type: "stop" });
    f.host.socket.close();
    await until(
      () =>
        !f.phone.state.devices?.find((device) => device.id === hostId)?.online
    );
    await assert.rejects(
      playOn([{ deviceId: phoneId }, { deviceId: hostId }]),
      /offline/u
    );
    const twice = `/api/progress/x/play?on=${phoneId}&on=${phoneId}.sound`;
    await assert.rejects(f.rest(twice, { profileId: "household" }), /once/u);
    const misspelled = `/api/progress/x/play?on=${phoneId}.picutre`;
    await assert.rejects(
      f.rest(misspelled, { profileId: "household" }),
      /picutre/u
    );
    assert.equal(f.phone.state.currentEntryId, "here");
  } finally {
    await f.close();
  }
});

void test("a saved list plays on several Devices, and next in Up next", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "first", phoneId);
    await f.phone.command({ type: "enqueue", entry: f.entry("last") });
    const saved = await f.rest("/api/playlists", { name: "List" });
    const playlist = present(saved.playlist);
    const load = (mode: string, on = "") =>
      f.rest(`/api/playlists/${playlist.id}/load${on}`, {
        mode,
        revision: playlist.revision,
      });
    await load("next");
    await until(() => f.phone.state.queue.length === 4);
    assert.deepEqual(
      f.phone.state.queue.map((entry) => entry.title),
      ["first", "first", "last", "last"]
    );
    await load("play", `?on=${speakerId}&on=${phoneId}`);
    await until(() => f.phone.state.outputs?.length === 2);
    assert.deepEqual(outputsOf(f.phone.state), [
      [speakerId, true, true],
      [phoneId, true, true],
    ]);
  } finally {
    await f.close();
  }
});

void test("history plays on several Devices, one with only sound", async () => {
  let mediaId = "";
  const f = await fixture((store, source) => {
    const film = { id: "film", title: "film", source };
    mediaId = present(playbackMediaId(film));
    store.saveProgress(
      "household",
      {
        mediaId,
        title: "film",
        position: 9,
        duration: 90,
        watched: false,
        lastPlayedAt: 1,
      },
      film
    );
  });
  try {
    await f.rest(
      `/api/progress/${encodeURIComponent(mediaId)}/play?on=${speakerId}&on=${phoneId}.sound`,
      { profileId: "household" }
    );
    await until(() => f.phone.state.queue[0]?.title === "film");
    assert.deepEqual(outputsOf(f.phone.state), [
      [speakerId, true, true],
      [phoneId, false, true],
    ]);
  } finally {
    await f.close();
  }
});

void test(
  "ordinary Play keeps a mix and explicit Play on isolates only its named output",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      await f.phone.command({ type: "playsOn", deviceId: hostId });
      await f.phone.command({ type: "enqueue", entry: f.entry("waiting") });
      await f.phone.command({ type: "output", deviceId: speakerId, level: 30 });
      await until(() => f.phone.state.outputs?.length === 2);
      const mix = f.phone.state.playback;
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("ordinary"),
        playNow: true,
      });
      await until(() => f.phone.state.currentEntryId === "ordinary");
      assert.equal(f.phone.state.playback, mix);
      assert.deepEqual(
        f.phone.state.outputs?.map((output) => output.deviceId),
        [hostId, speakerId]
      );
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("explicit"),
        playNow: true,
        deviceId: hostId,
      });
      await until(() => f.phone.state.currentEntryId === "explicit");
      assert.equal(f.phone.state.controlling, hostId);
      assert.notEqual(f.phone.state.playback, mix);
      assert.deepEqual(
        f.phone.state.outputs?.map((output) => output.deviceId),
        [hostId]
      );
      assert.deepEqual(
        f.phone.state.playbacks
          ?.find((playback) => playback.id === mix)
          ?.outputs.map((output) => output.deviceId),
        [speakerId]
      );
      assert.equal(f.host.state.controlling, hostId);
      await until(() => f.host.state.playback === f.phone.state.playback);
    } finally {
      await f.close();
    }
  }
);

void test(
  "a Play on whose item fails, now or after loading, leaves its target in the mix and the selection as it was",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      await f.phone.command({ type: "playsOn", deviceId: hostId });
      await f.phone.command({ type: "enqueue", entry: f.entry("waiting") });
      await f.phone.command({ type: "output", deviceId: speakerId, level: 30 });
      await until(() => f.phone.state.outputs?.length === 2);
      const mix = f.phone.state.playback;
      const failures = [
        () =>
          f.phone.command({
            type: "enqueueRadio",
            stationId: "missing",
            entryId: "radio",
            playNow: true,
            deviceId: speakerId,
          }),
        () =>
          f.phone.command({
            type: "enqueueProvider",
            provider: "bandcamp",
            url: "https://example.com/not-an-album",
            shape: "playlist",
            playNow: true,
            deviceId: speakerId,
          }),
        () =>
          f.rest(`/api/progress/media:${"0".repeat(64)}/play?on=${speakerId}`, {
            profileId: f.phone.state.activeProfile.id,
          }),
      ];
      for (const failure of failures) {
        await assert.rejects(failure());
        assert.equal(f.phone.state.controlling, hostId);
        assert.equal(f.phone.state.playback, mix);
        assert.deepEqual(
          f.phone.state.playbacks?.map((playback) =>
            playback.outputs.map((output) => output.deviceId)
          ),
          [[hostId, speakerId]]
        );
      }
    } finally {
      await f.close();
    }
  }
);

void test(
  "what is pressed in the player goes to what it shows, wherever this Device's own Play goes",
  { timeout: 15_000 },
  async (t) => {
    t.mock.method(catalogueTransport, "fetch", () => never<Response>());
    const f = await fixture();
    try {
      await f.play(f.speaker, "album", speakerId);
      await until(() => f.phone.state.playbacks?.length === 1);
      const { id } = present(present(f.phone.state.playbacks)[0]);
      await f.phone.command({ type: "selectPlayback", playbackId: id });
      const song = (
        title: string,
        how: Partial<Extract<Action, { type: "enqueueProvider" }>>
      ) =>
        f.phone.command({
          type: "enqueueProvider",
          provider: "bandcamp",
          url: `https://band.bandcamp.com/track/${title}`,
          shape: "atom",
          title,
          playbackId: id,
          ...how,
        });
      const titles = () => f.speaker.state.queue.map((entry) => entry.title);
      await song("waits", {});
      await song("next", { placement: "next" });
      await until(() => titles().length === 3);
      assert.deepEqual(titles(), ["album", "next", "waits"]);
      await song("now", { playNow: true });
      const current = () =>
        f.speaker.state.queue.find(
          (entry) => entry.id === f.speaker.state.currentEntryId
        )?.title;
      await until(() => current() === "now");
      assert.deepEqual(
        f.phone.state.playbacks?.map((playback) => [
          playback.id,
          playback.outputs.map((output) => output.deviceId),
        ]),
        [[id, [speakerId]]]
      );
      assert.equal(f.phone.state.playsOn?.deviceId, phoneId);
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("mine"),
        playNow: true,
      });
      await until(() => f.phone.state.playbacks?.length === 2);
      assert.equal(current(), "now");
      await assert.rejects(
        song("late", { playbackId: "gone" }),
        /isn't playing anymore/u
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Play falls back to the actor's own Device while the server's outputs are offline",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      f.host.socket.close();
      await until(
        () =>
          f.phone.state.devices?.find((device) => device.id === hostId)
            ?.online === false
      );
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("here"),
        playNow: true,
      });
      await until(() => f.phone.state.currentEntryId === "here");
      assert.equal(f.phone.state.controlling, phoneId);
      assert.deepEqual(
        f.phone.state.outputs?.map((output) => output.deviceId),
        [phoneId]
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "a cover that a device may not see reaches it in no size",
  { timeout: 15_000 },
  async () => {
    const images = [1280, 640, 320].map((width) => ({
      url: `https://covers.example/${width}.jpg`,
      width,
    }));
    let mediaId = "";
    const f = await fixture((store, source) => {
      const film = {
        id: "film",
        title: "film",
        source,
        thumbnail: present(images[0]).url,
        images,
      };
      mediaId = present(playbackMediaId(film));
      store.saveProgress(
        "household",
        {
          mediaId,
          title: "film",
          position: 9,
          duration: 90,
          watched: false,
          lastPlayedAt: 1,
        },
        film
      );
    });
    try {
      await f.rest(
        `/api/progress/${encodeURIComponent(mediaId)}/play`,
        { profileId: "household", fromStart: true },
        f.speakerToken
      );
      const cover = () =>
        f.phone.state.playbacks?.find(({ title }) => title === "film")
          ?.thumbnail;
      await until(() => cover() === present(images[2]).url);
      await f.speaker.command({
        type: "output",
        deviceId: speakerId,
        picture: true,
        level: 30,
      });
      await f.speaker.command({
        type: "output",
        deviceId: hostId,
        picture: false,
        level: 0,
      });
      await f.speaker.command({
        type: "sharing",
        sharing: { audio: false, video: false },
      });
      await until(
        () => !!f.phone.state.playbacks?.some((playback) => playback.private)
      );
      assert.doesNotMatch(JSON.stringify(f.phone.state), /covers\.example/u);
      assert.match(JSON.stringify(f.speaker.state), /covers\.example/u);
    } finally {
      await f.close();
    }
  }
);

void test(
  "Playback titles follow the outputs each device may control as sharing changes",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      await f.phone.command({
        type: "enqueue",
        entry: f.entry("first"),
        playNow: true,
        deviceId: speakerId,
      });
      await f.speaker.command({
        type: "enqueueWeb",
        entryId: "film",
        title: "film",
        url: f.entry("film").source,
        thumbnail: "https://example.com/film.jpg",
        playNow: true,
        deviceId: speakerId,
      });
      await until(() => f.phone.state.currentEntryId === "film");
      const summary = (state: SessionState) =>
        state.playbacks?.find((item) =>
          item.outputs.some((output) => output.deviceId === speakerId)
        );
      assert.equal(summary(f.phone.state)?.title, "film");
      assert.equal(
        summary(f.phone.state)?.thumbnail,
        "https://example.com/film.jpg"
      );
      assert.ok(summary(f.phone.state)?.mediaId);
      assert.equal(summary(f.phone.state)?.private, undefined);

      await f.speaker.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      await until(
        () =>
          !!summary(f.phone.state)?.private && !!summary(f.host.state)?.private
      );
      for (const viewer of [f.phone, f.host]) {
        assert.equal("title" in present(summary(viewer.state)), false);
        assert.equal("thumbnail" in present(summary(viewer.state)), false);
        assert.equal("mediaId" in present(summary(viewer.state)), false);
        assert.equal(summary(viewer.state)?.private, true);
      }
      assert.equal(summary(f.speaker.state)?.title, "film");
      assert.ok(summary(f.speaker.state)?.mediaId);
      assert.equal(summary(f.speaker.state)?.private, undefined);
      assert.equal(f.phone.state.controlling, speakerId);
      await until(() => !f.phone.state.queue.length);
      await assert.rejects(
        f.rest("/api/playlists", { name: "Copy" }),
        /can't control/u
      );

      await f.speaker.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });
      await until(
        () =>
          f.phone.state.currentEntryId === "film" &&
          summary(f.host.state)?.title === "film"
      );
      assert.equal(summary(f.phone.state)?.title, "film");
      assert.equal(summary(f.phone.state)?.private, undefined);
    } finally {
      await f.close();
    }
  }
);

void test(
  "explicit Play on cannot replace a target's private video while its audio is shared",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      await f.speaker.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      await f.phone.command({ type: "playsOn", deviceId: hostId });
      await f.phone.command({ type: "enqueue", entry: f.entry("waiting") });
      await f.speaker.command({
        type: "output",
        deviceId: speakerId,
        picture: true,
        level: 30,
      });
      await until(
        () =>
          f.phone.state.outputs?.length === 2 &&
          f.phone.state.outputs.some(
            (output) =>
              output.deviceId === speakerId && output.picture && output.local
          )
      );
      const mix = f.phone.state.playback;
      await assert.rejects(
        f.phone.command({
          type: "enqueue",
          entry: f.entry("forbidden"),
          playNow: true,
          deviceId: speakerId,
        }),
        /let others use its screen/u
      );
      assert.equal(f.phone.state.playback, mix);
      assert.deepEqual(
        f.phone.state.outputs?.map((output) => output.deviceId),
        [hostId, speakerId]
      );
      assert.equal(
        f.phone.state.outputs?.find((output) => output.deviceId === speakerId)
          ?.picture,
        true
      );
      await f.phone.command({
        type: "volume",
        deviceId: speakerId,
        volume: 40,
      });
      await until(
        () =>
          f.phone.state.devices?.find((device) => device.id === speakerId)
            ?.volume === 40
      );
    } finally {
      await f.close();
    }
  }
);

for (const [how, end] of [
  [
    "withdrawing consent",
    (f: Awaited<ReturnType<typeof fixture>>) =>
      f.speaker.command({
        type: "sharing",
        sharing: { audio: false, video: false },
      }),
  ],
  [
    "unpairing",
    (f: Awaited<ReturnType<typeof fixture>>) =>
      f.rest(`/api/devices/${speakerId}`, undefined, hostToken),
  ],
] as const)
  void test(
    `${how} moves a target's controllers to the rest of its mix`,
    { timeout: 15_000 },
    async () => {
      const f = await fixture();
      try {
        await f.phone.command({
          type: "enqueue",
          entry: f.entry("mix"),
          playNow: true,
          deviceId: speakerId,
        });
        await f.phone.command({ type: "output", deviceId: phoneId, level: 30 });
        await until(() => f.phone.state.outputs?.length === 2);
        const mix = f.phone.state.playback;
        await end(f);
        await until(() => f.phone.state.outputs?.length === 1);
        assert.equal(f.phone.state.controlling, phoneId);
        assert.equal(f.phone.state.playback, mix);
        assert.deepEqual(
          f.phone.state.outputs?.map((output) => output.deviceId),
          [phoneId]
        );
      } finally {
        await f.close();
      }
    }
  );

void test("a command that names its Playback reaches it, whatever the window looks at", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "elsewhere", speakerId);
    await f.play(f.phone, "in-view", hostId);
    await until(() => f.phone.state.currentEntryId === "in-view");
    const inView = present(f.phone.state.playback),
      elsewhere = present(
        present(f.phone.state.playbacks).find(
          (playback) => playback.id !== inView
        )
      ).id;
    const devicesOf = (id: string) =>
      f.phone.state.playbacks
        ?.find((playback) => playback.id === id)
        ?.outputs.map((output) => output.deviceId)
        .toSorted();

    await f.phone.command({
      type: "output",
      playbackId: elsewhere,
      deviceId: phoneId,
      level: 40,
    });
    await until(() => devicesOf(elsewhere)?.length === 2);
    assert.deepEqual(devicesOf(elsewhere), [phoneId, speakerId].toSorted());
    assert.deepEqual(devicesOf(inView), [hostId]);
    assert.equal(f.phone.state.playback, inView);

    await f.phone.command({ type: "leave", playbackId: elsewhere });
    await until(() => devicesOf(elsewhere)?.length === 1);
    assert.equal(f.phone.state.playback, inView);

    await f.phone.command({ type: "output", deviceId: phoneId, level: 40 });
    await until(() => devicesOf(inView)?.length === 2);

    await f.phone.command({ type: "stop", playbackId: elsewhere });
    await until(
      () =>
        !f.phone.state.playbacks?.find((item) => item.id === elsewhere)?.running
    );
    assert.equal(f.phone.state.currentEntryId, "in-view");
    await assert.rejects(
      f.phone.command({
        type: "output",
        playbackId: "gone",
        deviceId: phoneId,
        level: 40,
      }),
      /isn't playing anymore/u
    );
    await assert.rejects(
      f.phone.command({ type: "pause", playbackId: "gone", paused: false }),
      /isn't playing anymore/u
    );
  } finally {
    await f.close();
  }
});

void test("a Device that stops alone goes on looking at what it left, and comes back to it with Undo", async () => {
  const f = await fixture();
  try {
    await f.play(f.host, "elsewhere", hostId);
    await f.play(f.phone, "album", speakerId);
    await until(() => f.phone.state.currentEntryId === "album");
    await f.phone.command({
      type: "output",
      deviceId: phoneId,
      picture: true,
      level: 40,
    });
    await until(() => f.phone.state.outputs?.length === 2);
    const album = f.phone.state.playback;
    const volume = () =>
      f.phone.state.devices?.find((device) => device.id === phoneId)?.volume;
    for (const level of [40, 0]) {
      await f.phone.command({
        type: "volume",
        deviceId: phoneId,
        volume: level,
      });
      await until(() => volume() === level);
      const here = present(stopsHere(f.phone.state, phoneId));
      await f.phone.command(here.stop);
      await until(() => f.phone.state.outputs?.length === 1);
      assert.equal(f.phone.state.playback, album);
      assert.equal(f.phone.state.currentEntryId, "album");
      const stands = leftStands(album, phoneId);
      assert.equal(stands(f.phone.state), true);
      for (const action of present(here.undo)) await f.phone.command(action);
      await until(
        () => f.phone.state.outputs?.length === 2 && volume() === level
      );
      assert.equal(stands(f.phone.state), false);
      assert.deepEqual(outputsOf(f.phone.state)?.at(-1), [phoneId, true, true]);
    }
  } finally {
    await f.close();
  }
});

void test("a Device that leaves what others play privately isn't offered a way back that Core refuses", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "album", speakerId);
    await until(() => !!f.phone.state.playbacks?.length);
    const playbackId = present(present(f.phone.state.playbacks)[0]).id;
    const answer: Action = {
      type: "output",
      playbackId,
      deviceId: phoneId,
      picture: true,
      level: 40,
    };
    await f.phone.command(answer);
    await until(() => f.phone.state.outputs?.length === 2);
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: false, video: true },
    });
    await until(
      () =>
        !f.phone.state.devices?.find((device) => device.id === speakerId)
          ?.sharing?.audio
    );
    const here = present(stopsHere(f.phone.state, phoneId));
    assert.equal(here.undo, undefined);
    await f.phone.command(here.stop);
    await assert.rejects(
      f.phone.command(answer),
      /can't control what plays there/u
    );
  } finally {
    await f.close();
  }
});

void test("an arrangement changes every Device of a Playback at once, or none of them", async () => {
  const f = await fixture();
  try {
    await f.play(f.phone, "film", hostId);
    await until(() => f.phone.state.currentEntryId === "film");
    const film = present(f.phone.state.playback);
    await f.speaker.command({
      type: "output",
      playbackId: film,
      deviceId: speakerId,
      picture: true,
      level: 40,
    });
    const everywhere = [
      [hostId, true, true],
      [speakerId, true, true],
    ];
    await until(
      () =>
        JSON.stringify(outputsOf(f.phone.state)) === JSON.stringify(everywhere)
    );
    const soundHere: Action = {
      type: "arrange",
      outputs: [
        { deviceId: phoneId, picture: false, sound: true },
        { deviceId: hostId, sound: false },
      ],
    };
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: false, video: true },
    });
    await assert.rejects(
      f.phone.command(soundHere),
      /Speaker doesn't let others use its speakers/u
    );
    assert.deepEqual(outputsOf(f.phone.state), everywhere);
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: true, video: false },
    });
    await f.phone.command({
      type: "arrange",
      outputs: [...soundHere.outputs, { deviceId: speakerId, sound: false }],
    });
    await until(() => f.phone.state.outputs?.length === 3);
    assert.deepEqual(outputsOf(f.phone.state), [
      [phoneId, false, true],
      [hostId, true, false],
      [speakerId, true, false],
    ]);
    await assert.rejects(
      f.phone.command(soundHere),
      /Speaker doesn't let others use its screen/u
    );
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: true, video: true },
    });
    await f.phone.command(soundHere);
    await until(() => f.phone.state.outputs?.length === 2);
    assert.equal(f.phone.state.currentEntryId, "film");
    await assert.rejects(
      f.phone.command({
        type: "arrange",
        playbackId: "gone",
        outputs: [{ deviceId: hostId }],
      }),
      /isn't playing anymore/u
    );
  } finally {
    await f.close();
  }
});

void test("naming a private Playback is refused and changes nothing", async () => {
  const f = await fixture();
  try {
    await f.play(f.speaker, "private", speakerId);
    await f.speaker.command({
      type: "sharing",
      sharing: { audio: false, video: false },
    });
    await until(() => f.phone.state.playbacks?.at(0)?.private === true);
    const playbackId = present(present(f.phone.state.playbacks)[0]).id;
    for (const action of [
      { type: "output", playbackId, deviceId: phoneId, level: 40 },
      { type: "solo", playbackId, deviceId: phoneId },
      { type: "arrange", playbackId, outputs: [{ deviceId: phoneId }] },
      { type: "inSync", playbackId, inSync: true },
      { type: "pause", playbackId, paused: true },
      { type: "seek", playbackId, position: 10 },
      { type: "next", playbackId },
      { type: "stop", playbackId },
    ] satisfies Action[])
      await assert.rejects(
        f.phone.command(action),
        /can't control|let others play/u
      );
    await assert.rejects(
      f.phone.command({ type: "leave", playbackId }),
      /doesn't play that anymore/u
    );
    assert.equal(f.speaker.state.currentEntryId, "private");
    assert.deepEqual(
      f.speaker.state.outputs?.map((output) => output.deviceId),
      [speakerId]
    );
  } finally {
    await f.close();
  }
});

void test("a Play that happened, though nobody answered, is told from one that failed", async () => {
  const f = await fixture();
  try {
    await f.play(f.host, "film", hostId);
    const again = f.play(f.host, "film", hostId);
    const refusal = await again.then(
      () => undefined,
      (reason: unknown) => reason
    );
    assert.ok(hadHappened(refusal), String(refusal));
    assert.equal(hadHappened(new Error("This isn't playing anymore.")), false);
  } finally {
    await f.close();
  }
});
