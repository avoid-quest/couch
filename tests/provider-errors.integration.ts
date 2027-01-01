import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { ExtractionError, UnavailableError } from "../src/server/media-errors";
import { readProviderText } from "../src/server/providers/http";
import { createProviders } from "../src/server/providers/index";
import { createSession } from "../src/server/session";
import { openStore } from "../src/server/store";
import { standIn, statusOf } from "./values.fixture";

type Browse = NonNullable<Parameters<typeof createProviders>[0]["browse"]>;

void test("the providers handler preserves a safe extraction error", async () => {
  const message = "This isn't available in your region.";
  const bandcamp = () => Promise.reject(new ExtractionError(message));
  const providers = createProviders({
    databasePath: ":memory:",
    browse: standIn<Browse>({ bandcamp }),
  });
  try {
    const response = await providers.handle(
      new Request(
        "http://localhost/api/providers/bandcamp/items?url=https%3A%2F%2Fartist.bandcamp.com%2Ftrack%2Ftitle"
      )
    );
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: message });
  } finally {
    providers.close();
  }
});

for (const error of [
  new Error("fetch failed: https://media.example/stream?signature=PRIVATE"),
  Object.assign(new Error("https://media.example/?token=PRIVATE"), {
    name: "ExtractionError",
  }),
]) {
  void test("unknown exceptions and lookalikes stay generic; failures are retried", async () => {
    let calls = 0;
    const bandcamp = () =>
      Promise.try(() => {
        if (++calls < 3) throw error;
        return { title: "Recovered", items: [] };
      });
    const providers = createProviders({
      databasePath: ":memory:",
      browse: standIn<Browse>({ bandcamp }),
    });
    const request = () =>
      new Request(
        "http://localhost/api/providers/bandcamp/items?url=https%3A%2F%2Fartist.bandcamp.com%2Ftrack%2Ftitle"
      );
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await providers.handle(request());
        assert.equal(response.status, 502);
        assert.deepEqual(await response.json(), {
          error: "Couch couldn't load this. Try again.",
        });
      }
      assert.equal(await statusOf(providers.handle(request())), 200);
      assert.equal(calls, 3);
    } finally {
      providers.close();
    }
  });
}

void test("a provider fetch timeout gets safe copy", async () => {
  const providers = createProviders({
    databasePath: ":memory:",
    browse: standIn<Browse>({
      youtube: () =>
        Promise.reject(
          new DOMException(
            "https://private.example/?token=PRIVATE",
            "TimeoutError"
          )
        ),
    }),
  });
  try {
    const response = await providers.handle(
      new Request("http://localhost/api/providers/youtube/items")
    );
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      error: "The website took too long to answer. Try again.",
    });
  } finally {
    providers.close();
  }
});

for (const declared of [false, true])
  void test(`a provider read bounds a ${declared ? "declared" : "chunked"} response and cancels its body`, async () => {
    let cancelled = false;
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: declared ? { "Content-Length": "9999999" } : {} }
    );
    await assert.rejects(
      readProviderText(
        response,
        4 * 1024 * 1024,
        AbortSignal.timeout(12_000),
        new Error("The provider returned too much data.")
      ),
      /The provider returned too much data\./
    );
    assert.equal(cancelled, true);
  });

for (const lasting of [true, false])
  void test(`a source that ${lasting ? "can't play here is marked lasting" : "failed otherwise can be tried again"}, until the next item`, async () => {
    const store = openStore(":memory:");
    const session = createSession(
      { ...store, ...store.playback("errors") },
      () => {},
      () => {},
      {
        resolveSource: (entry) =>
          Promise.try(() => {
            if (entry.id === "two")
              return { source: "https://media.example/two.mp4" };
            throw lasting
              ? new UnavailableError(
                  "This is copy-protected, so Couch can't play it."
                )
              : new ExtractionError("Couch can't play this page.");
          }),
      }
    );
    const settled = async (status: string) => {
      for (
        let tick = 0;
        tick < 50 && session.state.player.status !== status;
        tick++
      )
        await nextTurn();
      assert.equal(session.state.player.status, status);
    };
    try {
      const entry = (id: string) => ({
        id,
        title: id,
        source: `web:https://media.example/${id}`,
      });
      void session.command({
        type: "enqueue",
        entry: entry("one"),
        playNow: true,
      });
      await settled("error");
      assert.equal(!!session.state.player.lasting, lasting);
      void session.command({
        type: "enqueue",
        entry: entry("two"),
        playNow: true,
      });
      await settled("loading");
      assert.equal(session.state.player.lasting, undefined);
    } finally {
      session.close();
      store.close();
    }
  });
