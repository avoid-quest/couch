import assert from "node:assert/strict";
import { test } from "node:test";

import { saveDeviceName } from "../app/device-name";
import { openStore } from "../src/server/store";
import { authorityFixture, resultOk, until } from "./hub-authority.fixture";
import { bodyOf, present, statusOf } from "./values.fixture";

void test(
  "code-authorized re-pair replaces the token without inheriting administrator authority",
  { timeout: 15_000 },
  async (t) => {
    const f = await authorityFixture(t);
    t.after(() => f.close());
    const admin = present(f.devices[0]),
      controller = present(f.devices[1]);
    const connected = await f.connect(admin);
    const listed = await f.api("/api/devices", controller.token);
    assert.equal(listed.status, 200);
    const { devices } = await bodyOf<{
      devices: { id: string; role: string }[];
    }>(listed);
    const visible = present(
      devices.find((device) => device.role === "administrator")
    );
    assert.equal(visible.id, admin.id);
    const pair = await f.api("/api/pair", controller.token, {
      code: f.hub.pairingCode,
      id: visible.id,
      name: "Paired again",
    });
    assert.equal(
      pair.status,
      200,
      "a valid pairing code intentionally permits token replacement"
    );
    const replacement = await bodyOf<{
      token: string;
      device: { role: string };
    }>(pair);
    assert.equal(
      await statusOf(f.api("/api/devices/me", admin.token)),
      401,
      "the previous token is revoked"
    );
    await until(() => connected.socket.readyState === connected.socket.CLOSED);
    assert.equal(
      await statusOf(
        f.api("/api/settings", replacement.token, {
          name: "Unauthorized rename",
        })
      ),
      403,
      "public re-pair cannot grant admin-only settings access"
    );
    assert.equal(replacement.device.role, "controller");
    assert.equal(
      await statusOf(f.api("/api/devices/me", replacement.token)),
      200,
      "legitimate re-pair retains Controller access"
    );
    const host = await f.connect(f.host);
    const refused = await f.api("/api/pair", controller.token, {
      code: f.hub.pairingCode,
      id: host.id,
    });
    assert.equal(
      refused.status,
      409,
      "the host ID remains unavailable for public pairing"
    );
    const setup = await f.api("/api/devices/claim-code");
    assert.equal(setup.status, 200);
    const { code } = await bodyOf<{ code: string }>(setup);
    assert.equal(
      await statusOf(f.api("/api/devices/claim", replacement.token, { code })),
      200,
      "the explicit one-use no-admin recovery path remains available"
    );
    assert.equal(
      await statusOf(
        f.api("/api/settings", replacement.token, {
          name: "Recovered Couch",
        })
      ),
      200
    );
  }
);

void test("a crowd pairs at once, and wrong codes stop after 20 a minute", async (t) => {
  const f = await authorityFixture(t);
  t.after(() => f.close());
  const pair = (count: number, code: string) =>
    Promise.all(
      Array.from({ length: count }, (_, index) =>
        statusOf(
          f.api("/api/pair", undefined, {
            code,
            id: String(100 + index).padEnd(43, "c"),
          })
        )
      )
    );
  const wrong = f.hub.pairingCode === "123456" ? "654321" : "123456";
  assert.deepEqual(
    await pair(50, f.hub.pairingCode),
    Array.from({ length: 50 }, () => 200)
  );
  const tried = await pair(50, wrong);
  assert.equal(tried.filter((status) => status === 401).length, 20);
  assert.equal(tried.filter((status) => status === 429).length, 30);
  assert.deepEqual(
    await pair(1, f.hub.pairingCode),
    [429],
    "a guess learns nothing meanwhile"
  );
});

void test("a name set in the app reaches every page, for Couch and for its host", async (t) => {
  const f = await authorityFixture(t);
  t.after(() => f.close());
  const host = await f.connect(f.host),
    phone = await f.connect();
  saveDeviceName(f.databasePath, "Kitchen");
  f.hub.renamed();
  await until(() =>
    [host, phone].every(
      ({ state }) =>
        state.installationName === "Kitchen" &&
        state.devices?.find(({ id }) => id === host.id)?.name === "Kitchen"
    )
  );
});

void test(
  "first pairing and explicit recovery retain their existing admin semantics",
  { timeout: 15_000 },
  async (t) => {
    const recoveryCode = "abc123".repeat(8);
    const f = await authorityFixture(t, { adminRecoveryCode: recoveryCode });
    t.after(() => f.close());
    const store = openStore(f.databasePath);
    try {
      for (const device of store.devices()) store.revokeDevice(device.id);
    } finally {
      store.close();
    }
    const first = await f.api("/api/pair", f.host.token, {
      code: f.hub.pairingCode,
      id: "f".repeat(43),
      name: "First",
    });
    assert.equal(first.status, 200);
    const initial = await bodyOf<{
      token: string;
      device: { role: string };
    }>(first);
    assert.equal(initial.device.role, "administrator");
    const later = await f.api("/api/pair", f.host.token, {
      code: f.hub.pairingCode,
      id: "s".repeat(43),
      name: "Second",
    });
    const second = await bodyOf<{
      token: string;
      device: { role: string };
    }>(later);
    assert.equal(second.device.role, "controller");
    assert.equal(
      await statusOf(
        f.api("/api/devices/claim", second.token, { code: recoveryCode })
      ),
      200
    );
    assert.equal(
      await statusOf(
        f.api("/api/settings", second.token, { name: "Recovered" })
      ),
      200
    );
    const thirdPair = await f.api("/api/pair", f.host.token, {
      code: f.hub.pairingCode,
      id: "r".repeat(43),
      name: "Third",
    });
    const third = await bodyOf<{ token: string }>(thirdPair);
    assert.equal(
      await statusOf(
        f.api("/api/devices/claim", third.token, { code: recoveryCode })
      ),
      401,
      "the consumed recovery code cannot promote another Controller"
    );
  }
);

void test("a TV that shares from its own pairing on answers the admin's Remote at once", async (t) => {
  const f = await authorityFixture(t);
  t.after(() => f.close());
  const admin = await f.connect(f.devices[0]);
  const id = "n".repeat(43);
  const response = await f.api("/api/pair/tv", undefined, {
    id,
    name: "Bedroom TV",
  });
  const asked = await bodyOf<{ code: string; secret: string }>(response);
  assert.equal(
    await statusOf(
      f.api(`/api/pair/tv/${asked.code}`, present(f.devices[0]).token, {})
    ),
    200
  );
  const answer = await f.api("/api/pair/tv/poll", undefined, asked);
  const { token } = await bodyOf<{
    token: string;
  }>(answer);
  const control = () => admin.command({ type: "control", deviceId: id });
  const tv = await f.connect({ id, token }, "&tv=1");
  const { ok } = await control();
  assert.equal(ok, false);
  await tv.command({ type: "sharing", sharing: { audio: true, video: true } });
  resultOk(await control());
  resultOk(
    await admin.command({ type: "navigate", key: "down", deviceId: id })
  );
  await until(() =>
    tv.messages.some((message) => message.type === "navigation")
  );
  const host = await f.connect(f.host);
  assert.deepEqual(
    host.state.devices
      ?.filter((device) => device.host)
      .map((device) => device.id),
    [host.id]
  );
  await tv.command({
    type: "sharing",
    sharing: { audio: false, video: false },
  });
  const { ok: isOk } = await control();
  assert.equal(isOk, false);
});
