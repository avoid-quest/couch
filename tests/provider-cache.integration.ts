import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { createProviders } from "../src/server/providers/index";
import type { BrowseRequest, ProviderPage } from "../src/shared/providers";
import { present, statusOf, standIn } from "./values.fixture";

const page: ProviderPage = { items: [], title: "Shared result" };
const tick = () => nextTurn();
const request = (
  query = "same",
  signal?: AbortSignal,
  provider = "bandcamp",
  cursor = "",
  url = ""
) =>
  new Request(
    `http://localhost/api/providers/${provider}/items?${new URLSearchParams({ q: query, cursor, url })}`,
    { signal }
  );
function catalog(
  browse: (
    request: BrowseRequest,
    signal?: AbortSignal
  ) => Promise<ProviderPage>
) {
  return createProviders({
    databasePath: ":memory:",
    browse: standIn<
      NonNullable<Parameters<typeof createProviders>[0]["browse"]>
    >({ bandcamp: browse, twitch: browse }),
  });
}

void test("twelve identical pending reads share one upstream call and independent responses", async () => {
  const gate = Promise.withResolvers<ProviderPage>();
  let calls = 0;
  const providers = catalog(async () => {
    calls++;
    return gate.promise;
  });
  try {
    const reads = Array.from({ length: 12 }, (_, i) =>
      providers.handle(request(i % 2 ? " same " : "same"))
    );
    await tick();
    assert.equal(calls, 1);
    gate.resolve(page);
    const responses = await Promise.all(reads);
    assert.equal(new Set(responses).size, 12);
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), page);
    }
    await providers.handle(request());
    assert.equal(calls, 1);
  } finally {
    gate.resolve(page);
    providers.close();
  }
});

void test("one caller cancels promptly without canceling the other caller's work", async () => {
  const gate = Promise.withResolvers<ProviderPage>();
  let upstream: AbortSignal | undefined;
  const providers = catalog(async (_, signal) => {
    upstream = signal;
    return gate.promise;
  });
  const first = new AbortController(),
    second = new AbortController();
  try {
    const left = providers.handle(request("same", first.signal));
    const right = providers.handle(request("same", second.signal));
    await tick();
    first.abort();
    const outcome = await Promise.race([left, tick().then(() => null)]);
    assert.ok(
      outcome,
      "canceled caller must stop waiting before upstream resolves"
    );
    assert.equal(upstream?.aborted, false);
    gate.resolve(page);
    const response = await right;
    assert.deepEqual(await response.json(), page);
  } finally {
    gate.resolve(page);
    providers.close();
  }
});

void test("shared failures leave no negative cache or stuck pending entry", async () => {
  const gate = Promise.withResolvers<ProviderPage>();
  let calls = 0;
  const providers = catalog(async () => (++calls === 1 ? gate.promise : page));
  try {
    const reads = [providers.handle(request()), providers.handle(request())];
    await tick();
    gate.reject(new Error("fixture"));
    for (const response of await Promise.all(reads))
      assert.equal(response.status, 502);
    assert.equal(await statusOf(providers.handle(request())), 200);
    assert.equal(calls, 2);
  } finally {
    providers.close();
  }
});

void test("provider, query, URL and cursor remain distinct and resolved TTLs expire", async () => {
  const realNow = Date.now;
  let now = realNow(),
    calls = 0;
  Date.now = () => now;
  const providers = catalog(() =>
    Promise.try(() => {
      calls++;
      return page;
    })
  );
  try {
    await Promise.all([
      providers.handle(request()),
      providers.handle(request("different")),
      providers.handle(request("same", undefined, "twitch")),
      providers.handle(request("same", undefined, "bandcamp", "next")),
      providers.handle(
        request(
          "same",
          undefined,
          "bandcamp",
          "",
          "https://artist.bandcamp.com/track/one"
        )
      ),
    ]);
    assert.equal(calls, 5);
    now += 20_001;
    await providers.handle(request());
    await providers.handle(request("same", undefined, "twitch"));
    assert.equal(calls, 6);
    now += 40_000;
    await providers.handle(request());
    assert.equal(calls, 7);
  } finally {
    Date.now = realNow;
    providers.close();
  }
});

function slowCatalog() {
  const running = new Map<string, () => void>();
  const started: string[] = [];
  const providers = catalog(({ query = "" }) => {
    started.push(query);
    const { promise, resolve } = Promise.withResolvers<ProviderPage>();
    running.set(query, () => resolve(page));
    return promise;
  });
  const finish = async (query: string) => {
    present(running.get(query))();
    running.delete(query);
    await tick();
  };
  return { providers, started, running, finish };
}

void test("more reads than Core makes at once wait their turn, and all answer", async () => {
  const { providers, started, running, finish } = slowCatalog();
  try {
    const reads = Array.from({ length: 20 }, (_, i) =>
      providers.handle(request(`q${i}`))
    );
    await tick();
    assert.equal(started.length, 13);
    while (running.size) await finish(present(running.keys().next().value));
    const all = await Promise.all(reads);
    assert.deepEqual(
      all.map((response) => response.status),
      Array.from({ length: 20 }, () => 200)
    );
    assert.deepEqual(
      started,
      Array.from({ length: 20 }, (_, i) => `q${i}`)
    );
  } finally {
    providers.close();
  }
});

void test("a read canceled in line asks nobody, and one canceled upstream keeps its place until it settles", async () => {
  const { providers, started, finish } = slowCatalog();
  const first = new AbortController();
  const inLine = new AbortController();
  try {
    const reads = Array.from({ length: 15 }, (_, i) =>
      providers.handle(
        request(`q${i}`, { 0: first.signal, 13: inLine.signal }[i])
      )
    );
    await tick();
    inLine.abort();
    assert.equal(await statusOf(present(reads[13])), 502);
    first.abort();
    assert.equal(await statusOf(present(reads[0])), 502);
    await tick();
    assert.equal(started.length, 13);
    await finish("q0");
    assert.deepEqual(started.slice(13), ["q14"]);
    const again = providers.handle(request("q13"));
    await finish("q1");
    assert.equal(started.at(-1), "q13");
    await finish("q13");
    assert.equal(await statusOf(again), 200);
  } finally {
    providers.close();
  }
});

void test("closing answers the reads in line without starting them", async () => {
  const { providers, started } = slowCatalog();
  const reads = Array.from({ length: 15 }, (_, i) =>
    providers.handle(request(`q${i}`))
  );
  await tick();
  providers.close();
  for (const response of await Promise.all(reads))
    assert.equal(response.status, 502);
  await tick();
  assert.equal(started.length, 13);
});
