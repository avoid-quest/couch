import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { undoPlan } from "../src/client/session/undo";
import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type { SavedPlaylist } from "../src/shared/playlists";
import type {
  Action,
  PlayerState,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { resultOk, resultRefused } from "./hub-authority.fixture";
import { present, closed, listening, statusOf, bodyOf } from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

const fetchLocal = globalThis.fetch;
globalThis.fetch = ((input, init) =>
  /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/.test(String(input))
    ? fetchLocal(input, init)
    : Promise.resolve(new Response(""))) as typeof fetch;

const hostId = "h".repeat(43),
  phoneId = "p".repeat(43),
  tvId = "t".repeat(43),
  hostToken = "h".repeat(64);
async function until(predicate: () => boolean, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected Remote state was not published.");
    await sleep(10);
  }
}
async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "couch-remote-")),
    databasePath = join(directory, "couch.sqlite");
  const store = openStore(databasePath, true);
  const phoneToken = store.pair(phoneId, "Phone"),
    tvToken = store.pair(tvId, "Another Couch TV");
  store.close();
  const source = createServer((_request, response) => response.end(""));
  await listening(source);
  const address = source.address();
  assert.ok(address && typeof address === "object");
  const hub = await createHub({
    databasePath,
    hostToken,
    hostname: "127.0.0.1",
    port: 0,
  });
  const sockets: WebSocket[] = [];
  async function connect(token: string, id: string, flags = "") {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${id}${flags}`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const messages: WholeMessage[] = [],
      pending = new Map<
        string,
        (value: Extract<ServerMessage, { type: "result" }>) => void
      >();
    let state: SessionState | undefined,
      reported: PlayerState | undefined,
      sequence = 0;
    const ready = Promise.withResolvers<void>();
    socket.once("error", ready.reject);
    socket.onmessage = (event) => {
      const message = withState(
        socket,
        JSON.parse(String(event.data)) as ServerMessage
      );
      messages.push(message);
      if (message.type === "text")
        socket.send(
          JSON.stringify({
            type: "textResult",
            requestId: message.requestId,
            ok: true,
          })
        );
      if (message.type === "player") {
        const command = message.command;
        if (command.type === "load")
          reported = {
            playbackId: command.playbackId,
            status: command.paused ? "paused" : "playing",
            position: command.startPosition ?? 0,
            duration: 60,
            volume: 80,
            seekable: true,
            buffering: false,
            error: null,
            speed: 1,
            tracks: [],
            audioDelay: 0,
            subtitleDelay: 0,
          };
        else if (reported && command.type === "pause")
          reported = {
            ...reported,
            status: command.paused ? "paused" : "playing",
          };
        else if (reported && command.type === "seek")
          reported = { ...reported, position: command.position };
        if (reported && ["load", "pause", "seek"].includes(command.type))
          socket.send(JSON.stringify({ type: "player", state: reported }));
      }
      if (message.type === "state") {
        state = message.state;
        ready.resolve();
      }
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    };
    await ready.promise;
    return {
      socket,
      messages,
      get state() {
        return present(state);
      },
      command: (action: Action, targetDeviceId?: string) => {
        const { promise, resolve, reject } =
          Promise.withResolvers<Extract<ServerMessage, { type: "result" }>>();
        const requestId = String(++sequence),
          timer = setTimeout(
            () => reject(new Error("No command result")),
            1000
          );
        pending.set(requestId, (result) => {
          clearTimeout(timer);
          resolve(result);
        });
        socket.send(
          JSON.stringify({
            type: "command",
            requestId,
            action,
            ...(targetDeviceId ? { targetDeviceId } : {}),
          })
        );
        return promise;
      },
    };
  }
  const host = await connect(hostToken, hostId, "&tv=1"),
    phone = await connect(phoneToken, phoneId),
    tv = await connect(tvToken, tvId, "&tv=1&audio=1&video=1");
  return {
    hub,
    host,
    phone,
    tv,
    connect,
    phoneToken,
    tvToken,
    source: `http://127.0.0.1:${address.port}/media`,
    close: async () => {
      for (const socket of sockets) socket.terminate();
      try {
        await hub.close();
      } finally {
        source.closeAllConnections();
        await closed(source);
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}

const entry = (id: string, source: string) => ({ id, title: id, source });
async function choose(f: Awaited<ReturnType<typeof fixture>>) {
  resultOk(
    await f.phone.command({
      type: "enqueue",
      entry: entry("chosen", f.source),
      playNow: true,
      deviceId: tvId,
    })
  );
  resultOk(
    await f.phone.command({
      type: "enqueue",
      entry: entry("waiting", f.source),
    })
  );
  resultOk(
    await f.phone.command({
      type: "enqueue",
      entry: entry("later", f.source),
    })
  );
  resultOk(await f.phone.command({ type: "control", deviceId: tvId }));
  await until(() => f.phone.state.player.status === "playing");
}
const queueIds = (state: SessionState) => state.queue.map((entry) => entry.id);

for (const target of [undefined, tvId])
  void test(`Remote plays the selected TV's Autoplay picks without admitting queue edits or stale targets (${target ? "guarded" : "legacy"})`, async () => {
    const f = await fixture();
    const api = (path: string, body: unknown) =>
      fetchLocal(`${f.hub.origin}/api/playlists${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${f.phoneToken}`,
          Origin: f.hub.origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    try {
      await f.host.command({
        type: "enqueue",
        entry: entry("other", f.source),
        playNow: true,
      });
      await choose(f);
      const saved = await api("", { name: "TV collection" });
      assert.equal(saved.status, 201);
      const { playlist } = (await saved.json()) as { playlist: SavedPlaylist };
      assert.equal(
        await statusOf(
          api(`/${playlist.id}/load?on=${tvId}`, {
            mode: "play",
            revision: playlist.revision,
          })
        ),
        200
      );
      await until(() => f.phone.state.autoplay?.upcoming.length === 2);
      const [first, second] = present(f.phone.state.autoplay).upcoming;
      const evening = async () =>
        (
          (await bodyOf(api("", {}))) as { playlist: SavedPlaylist }
        ).playlist.entries.map(({ title }) => title);
      const titles = f.phone.state.queue.map(({ title }) => title);
      assert.deepEqual(await evening(), [
        ...titles,
        present(first).title,
        present(second).title,
      ]);
      assert.equal(
        f.phone.state.queue.some((item) => item.id === present(second).id),
        false
      );
      for (const action of [
        { type: "remove", entryId: present(first).id },
        { type: "move", entryId: present(first).id, beforeEntryId: null },
      ] as const) {
        resultRefused(
          await f.phone.command(action, tvId),
          "Autoplay picks are not queue-edit targets"
        );
      }
      await f.phone.command({ type: "control", deviceId: hostId });
      resultRefused(
        await f.phone.command(
          { type: "play", entryId: present(second).id },
          tvId
        ),
        "A stale target must still reject Play"
      );
      await f.phone.command({ type: "control", deviceId: tvId });
      const profileId = f.phone.state.activeProfile.id;
      await f.phone.command({
        type: "preferences",
        profileId,
        preferences: { autoplay: false },
      });
      assert.deepEqual(
        await evening(),
        titles,
        "What Up next doesn't show isn't saved"
      );
      resultRefused(
        await f.phone.command(
          { type: "play", entryId: present(second).id },
          target
        ),
        "Disabled Autoplay must reject Play"
      );
      await f.phone.command({
        type: "preferences",
        profileId,
        preferences: { autoplay: true },
      });
      const result = await f.phone.command(
        { type: "play", entryId: present(second).id },
        target
      );
      assert.equal(result.ok, true, result.error ?? "");
      await until(
        () =>
          f.phone.state.currentEntryId === present(second).id &&
          f.phone.state.player.status === "playing"
      );
      assert.equal(f.tv.state.currentEntryId, present(second).id);
      assert.equal(f.host.state.currentEntryId, "other");
      assert.deepEqual(queueIds(f.host.state), ["other"]);
      assert.deepEqual(f.phone.state.autoplay?.upcoming, []);
      resultRefused(
        await f.phone.command(
          { type: "play", entryId: present(first).id },
          target
        ),
        "A consumed suggestion must reject Play"
      );
    } finally {
      await f.close();
    }
  });

void test("a window gets the queue as it opens and when it changes, not with Pause or volume", async () => {
  const f = await fixture();
  try {
    await choose(f);
    const queues = () =>
      f.phone.messages.filter((message) => message.type === "queue").length;
    const { playbackId } = f.phone.state.player;
    const before = queues();
    for (const paused of [true, false]) {
      await f.phone.command({
        type: "pause",
        playbackId: present(playbackId),
        paused,
      });
      await until(
        () => f.phone.state.player.status === (paused ? "paused" : "playing")
      );
    }
    await f.phone.command({ type: "volume", volume: 20 });
    await until(() => f.phone.state.player.volume === 20);
    assert.equal(queues(), before);
    assert.deepEqual(queueIds(f.phone.state), ["chosen", "waiting", "later"]);
    await f.phone.command({
      type: "move",
      entryId: "later",
      beforeEntryId: "waiting",
    });
    await until(
      () => queueIds(f.phone.state).join() === "chosen,later,waiting"
    );
    assert.equal(queues(), before + 1);
    await f.phone.command({
      type: "enqueue",
      entry: entry("now", f.source),
      playNow: true,
    });
    await until(() => f.phone.state.currentEntryId === "now");
    for (const message of f.phone.messages as ReturnType<typeof withState>[])
      if (message.type === "state" && message.state.currentEntryId)
        assert.ok(
          queueIds(message.state).includes(message.state.currentEntryId)
        );
    const again = await f.connect(f.tvToken, tvId, "&tv=1&audio=1&video=1");
    assert.deepEqual(queueIds(again.state), queueIds(f.phone.state));
  } finally {
    await f.close();
  }
});

void test("saved lists capture the caller's selected Up next and reject stale replacements after remote advance", async () => {
  const f = await fixture();
  const api = (token: string, path: string, body?: unknown) =>
    fetchLocal(`${f.hub.origin}/api/playlists${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: f.hub.origin,
        "Content-Type": "application/json",
      },
      ...(body === undefined
        ? {}
        : { method: "POST", body: JSON.stringify(body) }),
    });
  const save = async (token: string, name: string, expected: string[]) => {
    const response = await api(token, "", { name, scope: "upNext" });
    assert.equal(response.status, 201);
    const { playlist } = (await response.json()) as { playlist: SavedPlaylist };
    assert.deepEqual(
      playlist.entries.map((entry) => entry.id),
      expected
    );
    return playlist;
  };
  try {
    await f.host.command({
      type: "enqueue",
      entry: entry("host-current", f.source),
      playNow: true,
    });
    await f.host.command({
      type: "enqueue",
      entry: entry("host-next", f.source),
    });
    await choose(f);
    await save(hostToken, "Host", ["host-next"]);
    resultOk(await f.phone.command({ type: "control", deviceId: hostId }));
    await save(f.phoneToken, "Phone looking at host", ["host-next"]);
    await save(f.tvToken, "TV looking at itself", ["waiting", "later"]);
    resultOk(await f.phone.command({ type: "control", deviceId: tvId }));
    let playlist = await save(f.phoneToken, "Phone", ["waiting", "later"]);
    const update = {
      revision: playlist.revision,
      operation: "saveQueue",
      scope: "upNext",
    };
    resultOk(await f.tv.command({ type: "play", entryId: "waiting" }));
    await until(() => f.phone.state.currentEntryId === "waiting");
    const replaced = await api(f.phoneToken, `/${playlist.id}`, update);
    assert.equal(replaced.status, 200);
    ({ playlist } = (await replaced.json()) as { playlist: SavedPlaylist });
    assert.deepEqual(
      playlist.entries.map((entry) => entry.id),
      ["later"]
    );
    assert.equal(
      await statusOf(api(f.phoneToken, `/${playlist.id}`, update)),
      409
    );
    resultOk(await f.tv.command({ type: "stop" }));
    await until(
      () =>
        f.phone.state.currentEntryId === null &&
        f.phone.state.queueCursorEntryId === "waiting"
    );
    await save(f.phoneToken, "Stopped", ["later"]);
    const whole = await api(f.phoneToken, "", { name: "Unscoped" });
    assert.equal(whole.status, 201);
    const wholeList = ((await whole.json()) as { playlist: SavedPlaylist })
      .playlist;
    assert.deepEqual(
      wholeList.entries.map((entry) => entry.id),
      ["chosen", "waiting", "later"]
    );
    resultOk(await f.tv.command({ type: "play", entryId: "later" }));
    await until(() => f.phone.state.currentEntryId === "later");
    const exhausted = { ...update, revision: playlist.revision };
    assert.equal(
      await statusOf(api(f.phoneToken, `/${playlist.id}`, exhausted)),
      400
    );
    assert.equal(
      await statusOf(api(f.phoneToken, "", { name: "Empty", scope: "upNext" })),
      400
    );
    assert.equal(
      await statusOf(api("invalid", `/${playlist.id}`, exhausted)),
      401
    );
    const answer = await api(f.phoneToken, `/${playlist.id}`);
    assert.deepEqual(
      (
        (await answer.json()) as {
          playlist: SavedPlaylist;
        }
      ).playlist,
      playlist
    );
    assert.equal(f.host.state.currentEntryId, "host-current");
    assert.deepEqual(queueIds(f.host.state), ["host-current", "host-next"]);
    const revoke = await fetchLocal(`${f.hub.origin}/api/devices/${phoneId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${hostToken}`, Origin: f.hub.origin },
    });
    assert.equal(revoke.status, 200);
    assert.equal(
      await statusOf(api(f.phoneToken, `/${playlist.id}`, exhausted)),
      401
    );
    assert.deepEqual(
      (
        (await bodyOf(api(hostToken, `/${playlist.id}`))) as {
          playlist: SavedPlaylist;
        }
      ).playlist,
      playlist
    );
  } finally {
    await f.close();
  }
});

void test("delayed Remote queue and transport commands cannot follow their entries to another TV, with or without an envelope", async () => {
  const f = await fixture();
  try {
    await choose(f);
    const playbackId = present(f.phone.state.player.playbackId);
    const captured: Action[] = [
      { type: "remove", entryId: "waiting" },
      { type: "move", entryId: "waiting", beforeEntryId: null },
      { type: "play", entryId: "waiting" },
      { type: "play", entryId: "chosen", fromStart: true },
      { type: "pause", playbackId, paused: false },
      { type: "seek", playbackId, position: 30 },
      { type: "next", playbackId },
      { type: "stop", playbackId },
      { type: "stop" },
    ];
    resultOk(await f.phone.command({ type: "solo", deviceId: hostId }));
    await until(() => f.host.state.player.status === "playing");
    for (const target of [undefined, tvId])
      for (const action of captured) {
        const result = await f.phone.command(action, target);
        assert.equal(
          result.ok,
          false,
          `${action.type} crossed TVs (${target ? "guarded" : "legacy"})`
        );
        assert.deepEqual(queueIds(f.host.state), [
          "chosen",
          "waiting",
          "later",
        ]);
        assert.equal(f.host.state.currentEntryId, "chosen");
      }
    assert.equal(f.phone.state.controlling, tvId);
    assert.deepEqual(queueIds(f.phone.state), []);
  } finally {
    await f.close();
  }
});

void test("a station from the radio directory is still a station on the screen it moves to", async () => {
  const f = await fixture();
  try {
    const station = { ...entry("station", f.source), kind: "radio" as const };
    await f.phone.command({
      type: "enqueue",
      entry: station,
      playNow: true,
      deviceId: tvId,
    });
    await f.phone.command({ type: "control", deviceId: tvId });
    await until(() => f.phone.state.player.status === "playing");
    resultOk(await f.phone.command({ type: "solo", deviceId: hostId }));
    const loads = (messages: WholeMessage[]) =>
      messages.flatMap((message) =>
        message.type === "player" && message.command.type === "load"
          ? [message.command]
          : []
      );
    await until(() => loads(f.host.messages).length > 0);
    assert.equal(loads(f.tv.messages).at(-1)?.radio, true);
    assert.equal(loads(f.host.messages).at(-1)?.radio, true);
  } finally {
    await f.close();
  }
});

void test("captured queue/Undo actions reject a target switch, offline TV and revoked sharing; reconnect restores only the same TV", async () => {
  const f = await fixture();
  try {
    await f.host.command({
      type: "enqueue",
      entry: entry("other", f.source),
      playNow: true,
    });
    await choose(f);
    const before = f.phone.state;
    await f.phone.command({ type: "remove", entryId: "waiting" }, tvId);
    const plan = undoPlan(
      { type: "remove", entryId: "waiting" },
      before,
      f.phone.state
    );
    assert.ok(plan?.removed);
    const actions: Action[] = [
      { type: "restoreRemoved", token: plan.removed.token },
      { type: "move", entryId: "later", beforeEntryId: null },
      { type: "play", entryId: "chosen" },
      { type: "stop" },
    ];
    await f.phone.command({ type: "control", deviceId: hostId });
    for (const action of actions)
      resultRefused(
        await f.phone.command(action, tvId),
        `${action.type} after target switch`
      );
    await f.phone.command({ type: "control", deviceId: tvId });
    f.tv.socket.terminate();
    await until(
      () =>
        f.phone.state.devices?.find((device) => device.id === tvId)?.online ===
        false
    );
    for (const action of actions)
      resultRefused(
        await f.phone.command(action, tvId),
        `${action.type} offline`
      );
    const returned = await f.connect(f.tvToken, tvId, "&tv=1&audio=1&video=1");
    await until(
      () =>
        f.phone.state.devices?.find((device) => device.id === tvId)?.online ===
        true
    );
    resultOk(await f.phone.command(present(actions[0]), tvId));
    assert.deepEqual(queueIds(f.phone.state), ["chosen", "waiting", "later"]);
    await returned.command({
      type: "sharing",
      sharing: { audio: false, video: false },
    });
    for (const action of actions)
      resultRefused(
        await f.phone.command(action, tvId),
        `${action.type} revoked`
      );
    assert.equal(f.phone.state.controlling, tvId);
    assert.deepEqual(queueIds(f.host.state), ["other"]);
  } finally {
    await f.close();
  }
});

void test("new queue additions use the selected idle TV and ordinary explicit Play on can change that choice", async () => {
  const f = await fixture();
  try {
    resultOk(await f.phone.command({ type: "control", deviceId: tvId }));
    resultOk(
      await f.phone.command({
        type: "enqueue",
        entry: entry("idle-added", f.source),
      })
    );
    assert.deepEqual(queueIds(f.phone.state), ["idle-added"]);
    assert.equal(f.phone.state.controlling, tvId);
    assert.deepEqual(queueIds(f.host.state), []);
    resultOk(
      await f.phone.command({
        type: "enqueue",
        entry: entry("explicit", f.source),
        playNow: true,
        deviceId: hostId,
      })
    );
    await until(
      () =>
        f.phone.state.controlling === hostId &&
        f.phone.state.currentEntryId === "explicit"
    );
    resultOk(await f.phone.command({ type: "control", deviceId: tvId }));
    assert.deepEqual(queueIds(f.phone.state), ["idle-added"]);
  } finally {
    await f.close();
  }
});
