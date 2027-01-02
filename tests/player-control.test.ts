import assert from "node:assert/strict";
import { test } from "node:test";

import {
  readPlayerSearch,
  remotePlayerSession,
} from "../src/client/session/player-control";
import type { SessionGateValue } from "../src/client/session/session-context";
import type { Action } from "../src/shared/protocol";
import { present, standIn } from "./values.fixture";

const tvB = "b".repeat(43),
  tvA = "a".repeat(43);

function fixture() {
  const calls: { action: Action; target?: string }[] = [];
  const session = standIn<SessionGateValue>({
    connected: true,
    state: {
      controlling: tvB,
      playback: "sequence",
      outputs: [{ deviceId: tvB }],
      queue: [{ id: "waiting" }],
      devices: [
        {
          id: tvB,
          name: "TV B",
          tv: true,
          online: true,
          sharing: { audio: true, video: true },
        },
      ],
    },
    run: (action: Action, target?: string) =>
      Promise.try(() => {
        calls.push({ action, target });
        return true;
      }),
    command: (action: Action, target?: string) =>
      Promise.try(() => {
        calls.push({ action, target });
        return undefined;
      }),
  });
  return { session, calls };
}

void test("a captured queue handler and shortcut keep the route's TV after another selection is rendered", async () => {
  const { session, calls } = fixture();
  const route = readPlayerSearch({ queue: "true", targetDeviceId: tvB });
  assert.deepEqual(route, { queue: true, targetDeviceId: tvB });
  const selected = remotePlayerSession(session, present(route.targetDeviceId));
  const remove = () => selected.run({ type: "remove", entryId: "waiting" });
  const seek = () =>
    selected.run({ type: "seek", playbackId: "programme", position: 22 });
  const changed = {
    ...session,
    state: {
      ...present(session.state),
      controlling: tvA,
      outputs: [{ deviceId: tvA, picture: true, sound: true }],
    },
  };
  assert.equal(remotePlayerSession(changed, tvB).state, null);
  await remove();
  await seek();
  await selected.command({ type: "restoreRemoved", token: "undo-token" });
  assert.deepEqual(
    calls.map((call) => call.target),
    [tvB, tvB, tvB]
  );
  await session.run({ type: "remove", entryId: "ordinary" });
  assert.equal(calls.at(-1)?.target, undefined);
});

void test("stale/foreign player snapshots, offline, private and disconnected targets disable the whole scoped journey", async () => {
  const { session, calls } = fixture();
  const state = present(session.state);
  for (const changed of [
    { ...session, state: { ...state, controlling: tvA } },
    {
      ...session,
      state: {
        ...state,
        outputs: [{ deviceId: tvA, picture: true, sound: true }],
      },
    },
    {
      ...session,
      state: {
        ...state,
        devices: present(state.devices).map((device) => ({
          ...device,
          online: false,
        })),
      },
    },
    {
      ...session,
      state: {
        ...state,
        devices: present(state.devices).map((device) => ({
          ...device,
          sharing: { audio: false, video: false },
        })),
      },
    },
    { ...session, connected: false },
  ]) {
    const scoped = remotePlayerSession(changed, tvB);
    assert.equal(scoped.connected, false);
    assert.equal(await scoped.run({ type: "stop" }), false);
    assert.equal(
      await scoped.run({ type: "seek", playbackId: "programme", position: 22 }),
      false
    );
    await assert.rejects(
      scoped.command({ type: "restoreRemoved", token: "undo-token" })
    );
  }
  assert.deepEqual(calls, []);
});
