import { expect, test } from "bun:test";

import { updateApp } from "../src/client/session/native-updates";
import {
  isTrayStatus,
  trayLabelLength,
  type CouchApp,
  type UpdateAction,
  type UpdateState,
} from "../src/shared/app-bridge";
import { statusOf } from "./values.fixture";

const state: UpdateState = {
  version: "0.3.0",
  channel: "latest",
  status: "ready",
  available: "0.3.1",
  progress: null,
  checkedAt: null,
  error: null,
};

function bridge() {
  const calls: unknown[] = [];
  let current = state;
  const app: Pick<
    CouchApp,
    | "update"
    | "updates"
    | "checkForUpdates"
    | "setUpdateChannel"
    | "installUpdate"
  > = {
    updates() {
      return Promise.try(() => {
        calls.push("read");
        return current;
      });
    },
    checkForUpdates() {
      return Promise.try(() => {
        calls.push("check");
        return state;
      });
    },
    setUpdateChannel(channel) {
      return Promise.try(() => {
        calls.push(["channel", channel]);
        return { ...state, channel };
      });
    },
    installUpdate(version) {
      return Promise.try(() => {
        calls.push(["install", version]);
        current = { ...state, status: "installing" };
      });
    },
  };
  return { app, calls };
}

test("new native bridges receive the version shown when Restart to update was clicked", async () => {
  const { app, calls } = bridge();
  app.update = (action) =>
    Promise.try(() => {
      calls.push(action);
      return { ...state, status: "installing" };
    });
  expect(
    await statusOf(updateApp(app, { op: "install", version: "0.3.1" }))
  ).toBe("installing");
  expect(calls).toEqual([{ op: "install", version: "0.3.1" }]);
});

test("older bridges cannot install a release that changed or is being checked", async () => {
  for (const next of [
    { ...state, available: "0.3.2" },
    { ...state, status: "checking" as const },
  ]) {
    const { app, calls } = bridge();
    app.updates = () => Promise.resolve(next);
    await expect(
      updateApp(app, { op: "install", version: "0.3.1" })
    ).rejects.toThrow("available update changed");
    expect(calls).toEqual([]);
  }
});

test("malformed actions never reach either native bridge generation", async () => {
  const { app, calls } = bridge();
  app.update = (action) =>
    Promise.try(() => {
      calls.push(action);
      return state;
    });
  for (const action of [
    null,
    [],
    { op: "quit" },
    { op: "channel", channel: "nightly" },
    { op: "install" },
    { op: "install", version: "" },
    { op: "install", version: "0.3.1;reboot" },
  ]) {
    await expect(updateApp(app, action as UpdateAction)).rejects.toThrow();
  }
  expect(calls).toEqual([]);
});

test("the tray takes only a short, well-formed status from a page, which may be another Couch's", () => {
  const status = {
    couch: "Living room",
    connection: "Connected",
    network: true,
    sharing: null,
    pair: false,
  };
  expect(isTrayStatus(status)).toBe(true);
  expect(isTrayStatus({ ...status, sharing: "Sharing screen on TV" })).toBe(
    true
  );
  for (const value of [
    null,
    "Living room",
    { ...status, couch: "x".repeat(trayLabelLength + 1) },
    { ...status, sharing: "x".repeat(trayLabelLength + 1) },
    { ...status, connection: 1 },
    { ...status, network: "yes" },
    { ...status, sharing: undefined },
    { ...status, pair: undefined },
  ])
    expect(isTrayStatus(value)).toBe(false);
});
