import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Identity } from "@sonn-audio/node-sendspin";

import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import { statusOf, bodyOf } from "./values.fixture";

const hostToken = "h".repeat(64);
async function fixture(
  options: { nativeTvMode?: (enabled: boolean) => Promise<void> } = {}
) {
  const directory = await mkdtemp(join(tmpdir(), "couch-settings-authority-"));
  const databasePath = join(directory, "couch.sqlite");
  const store = openStore(databasePath, true);
  const adminId = Identity.generate().peerId,
    admin = store.pair(adminId, "Phone");
  const controller = store.pair(Identity.generate().peerId, "Laptop");
  store.close();
  const hub = await createHub({
    databasePath,
    hostToken,
    hostname: "127.0.0.1",
    port: 0,
    ...options,
  });
  const post = (path: string, bearer: string, body: unknown) =>
    fetch(`${hub.origin}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  return {
    hub,
    admin,
    adminId,
    controller,
    post,
    close: async () => {
      await hub.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

void test("an admin switches TV mode through the Couch app; others can't", async () => {
  const requests: boolean[] = [];
  const f = await fixture({
    nativeTvMode: (enabled) =>
      Promise.try(() => {
        requests.push(enabled);
      }),
  });
  try {
    const { tvModeChangeable } = await bodyOf<{ tvModeChangeable: boolean }>(
      fetch(`${f.hub.origin}/api/connection`)
    );
    assert.equal(tvModeChangeable, true);
    assert.equal(
      await statusOf(
        f.post("/api/settings/tv-mode", "unpaired", { enabled: true })
      ),
      401
    );
    assert.equal(
      await statusOf(
        f.post("/api/settings/tv-mode", f.controller, { enabled: true })
      ),
      403
    );
    assert.equal(
      await statusOf(
        f.post("/api/settings/tv-mode", f.admin, { enabled: "yes" })
      ),
      400
    );
    assert.deepEqual(requests, [], "refused requests never reach the app");
    const admitted = await f.post("/api/settings/tv-mode", f.admin, {
      enabled: true,
    });
    assert.equal(admitted.status, 200);
    assert.deepEqual(await admitted.json(), { enabled: true });
    assert.equal(
      await statusOf(
        f.post("/api/settings/tv-mode", hostToken, { enabled: false })
      ),
      200
    );
    assert.deepEqual(requests, [true, false]);
  } finally {
    await f.close();
  }
});

void test("Share on network is admin-managed, and a demoted admin loses it", async () => {
  const f = await fixture();
  try {
    const response = await fetch(`${f.hub.origin}/api/settings/sharing`, {
      headers: { Authorization: `Bearer ${f.controller}` },
    });
    assert.deepEqual(
      await response.json(),
      { enabled: true },
      "every paired device reads it"
    );
    assert.equal(
      await statusOf(
        f.post("/api/settings/sharing", f.controller, { enabled: false })
      ),
      403
    );
    assert.equal(
      await statusOf(
        f.post(`/api/devices/${f.adminId}/role`, hostToken, {
          role: "controller",
        })
      ),
      200
    );
    assert.equal(
      await statusOf(
        f.post("/api/settings/sharing", f.admin, { enabled: false })
      ),
      403
    );
    assert.equal(
      await statusOf(
        f.post(`/api/devices/${f.adminId}/role`, hostToken, {
          role: "administrator",
        })
      ),
      200
    );
    const off = await f.post("/api/settings/sharing", f.admin, {
      enabled: false,
    });
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { enabled: false });
    assert.equal(
      await statusOf(
        f.post("/api/settings/sharing", f.admin, { enabled: true })
      ),
      503,
      "only the host turns sharing back on"
    );
    assert.equal(
      await statusOf(
        f.post("/api/settings/sharing", hostToken, { enabled: true })
      ),
      200
    );
  } finally {
    await f.close();
  }
});

void test("Live audio settings are the host's and admins': controllers can't read or change them", async () => {
  const f = await fixture();
  const path = "/api/settings/live-audio";
  const read = (token: string) =>
    fetch(`${f.hub.origin}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  try {
    assert.equal(
      await statusOf(f.post(path, "unpaired", { settings: { codec: "pcm" } })),
      401
    );
    assert.equal(
      await statusOf(
        f.post(path, f.controller, { settings: { codec: "pcm" } })
      ),
      403
    );
    assert.equal(await statusOf(read(f.controller)), 403);
    const { codec } = await bodyOf<{ codec: string }>(read(f.admin));
    assert.equal(codec, "auto", "a refused change leaves the default");
    for (const settings of [{ codec: "flac" }, {}, null])
      assert.equal(await statusOf(f.post(path, f.admin, { settings })), 400);
    const saved = await f.post(path, f.admin, {
      settings: { codec: "pcm", minBufferMs: 400 },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { codec: "pcm" });
    assert.equal(
      await statusOf(f.post(path, hostToken, { settings: { codec: "opus" } })),
      200
    );
    assert.equal(
      await statusOf(
        f.post(`/api/devices/${f.adminId}/role`, hostToken, {
          role: "controller",
        })
      ),
      200
    );
    assert.equal(
      await statusOf(f.post(path, f.admin, { settings: { codec: "pcm" } })),
      403,
      "a demoted admin loses them"
    );
    const last = await read(hostToken);
    const kept = await bodyOf<{ codec: string }>(last);
    assert.equal(kept.codec, "opus");
  } finally {
    await f.close();
  }
});
