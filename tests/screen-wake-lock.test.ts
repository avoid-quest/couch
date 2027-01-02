import { expect, spyOn, test } from "bun:test";

import { keepScreenAwake } from "../src/client/screen-wake-lock";
import { present, standIn } from "./values.fixture";

class ScreenLock extends EventTarget implements WakeLockSentinel {
  readonly type = "screen";
  onrelease = null;
  released = false;
  release() {
    return Promise.try(() => {
      this.released = true;
      this.dispatchEvent(new Event("release"));
    });
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
function fixture() {
  const locks: ScreenLock[] = [];
  const requests: string[] = [];
  const statuses: string[] = [];
  const view = Object.assign(
    new EventTarget(),
    standIn<Window & typeof globalThis>({
      isSecureContext: true,
      navigator: standIn<Navigator>({
        wakeLock: {
          request: (type = "screen") =>
            Promise.try(() => {
              requests.push(type);
              const lock = new ScreenLock();
              locks.push(lock);
              return lock;
            }),
        },
      }),
    })
  );
  const document = Object.assign(
    new EventTarget(),
    standIn<Document>({ defaultView: view, visibilityState: "visible" })
  );
  const visibility = (visibilityState: DocumentVisibilityState) => {
    Object.assign(document, { visibilityState });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const start = () =>
    keepScreenAwake(document, (status) => statuses.push(status));
  return { document, view, locks, requests, statuses, visibility, start };
}

test("releases on hiding, reacquires on return, and removes listeners at cleanup", async () => {
  const f = fixture();
  const stop = f.start();
  await flush();
  expect(f.requests).toEqual(["screen"]);
  expect(f.statuses).toEqual(["active"]);
  f.view.dispatchEvent(new Event("pageshow"));
  await flush();
  expect(f.requests).toHaveLength(1);
  f.visibility("hidden");
  expect(present(f.locks[0]).released).toBe(true);
  f.visibility("visible");
  await flush();
  expect(f.requests).toHaveLength(2);
  stop();
  expect(present(f.locks[1]).released).toBe(true);
  f.visibility("hidden");
  f.visibility("visible");
  f.view.dispatchEvent(new Event("pageshow"));
  await flush();
  expect(f.requests).toHaveLength(2);
});

test("a browser that takes the lock back as the page is hidden hasn't refused it", async () => {
  const f = fixture();
  const stop = f.start();
  await flush();
  Object.assign(f.document, { visibilityState: "hidden" });
  await present(f.locks[0]).release();
  f.visibility("hidden");
  f.visibility("visible");
  await flush();
  expect(f.requests).toHaveLength(2);
  expect(f.statuses).toEqual(["active", "active"]);
  await present(f.locks[1]).release();
  expect(f.statuses).toEqual(["active", "active", "released"]);
  stop();
});

test("after a quick look away the lock taken back is asked for again", async () => {
  const f = fixture();
  const stop = f.start();
  await flush();
  Object.assign(f.document, { visibilityState: "hidden" });
  await present(f.locks[0]).release();
  f.visibility("visible");
  await flush();
  expect(f.requests).toHaveLength(2);
  expect(f.statuses).toEqual(["active", "active"]);
  stop();
});

test("a request fails without a refusal when the page is hidden before the answer", async () => {
  const f = fixture(),
    answer = Promise.withResolvers<ScreenLock>(),
    asked = spyOn(f.view.navigator.wakeLock, "request");
  asked.mockImplementation(() => answer.promise);
  const stop = f.start();
  f.visibility("hidden");
  answer.reject(new DOMException("The page is not visible", "NotAllowedError"));
  await flush();
  expect(f.statuses).toEqual([]);
  f.view.navigator.wakeLock.request = () =>
    Promise.reject(new DOMException("No", "NotAllowedError"));
  f.visibility("visible");
  await flush();
  expect(f.statuses).toEqual(["blocked"]);
  asked.mockRestore();
  f.visibility("hidden");
  f.visibility("visible");
  await flush();
  expect(f.statuses).toEqual(["blocked", "active"]);
  stop();
});

test("a late grant is released after teardown or hiding", async () => {
  for (const cleanup of [true, false]) {
    const f = fixture(),
      grant = Promise.withResolvers<ScreenLock>();
    f.view.navigator.wakeLock.request = () => grant.promise;
    const stop = f.start();
    if (cleanup) stop();
    else f.visibility("hidden");
    const lock = new ScreenLock();
    grant.resolve(lock);
    await flush();
    expect(lock.released).toBe(true);
    expect(f.statuses).toEqual([]);
    stop();
  }
});
