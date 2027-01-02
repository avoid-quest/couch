import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { get } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import os, { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { createHub } from "../src/server/hub";
import { selectLan } from "../src/server/lan-listener";
import { urlOf, present, bodyOf } from "./values.fixture";

const candidate = Object.entries(networkInterfaces()).find(
  ([name, entries]) => {
    try {
      selectLan({ [name]: entries }, name);
      return true;
    } catch {
      return false;
    }
  }
);
void test(
  "Core admits and certifies its detected name, exposes it in Settings, and preserves customization",
  { skip: !candidate, timeout: 10000 },
  async (t) => {
    const [name, entries] = present(candidate),
      { address } = selectLan({ [name]: entries }, name);
    const directory = await mkdtemp(join(tmpdir(), "couch-lan-name-"));
    const previous = process.env.COUCH_LAN_INTERFACE,
      previousAddress = process.env.COUCH_LAN_ADDRESS;
    process.env.COUCH_LAN_INTERFACE = name;
    process.env.COUCH_LAN_ADDRESS = address;
    t.mock.method(os, "hostname", () => "couch.example.home.arpa");
    t.mock.method(dns, "lookup", async (host: string) => {
      await sleep(20);
      return ["couch.example.home.arpa", "cinema.example.home.arpa"].includes(
        host
      )
        ? [{ address, family: 4 }]
        : [];
    });
    syncBuiltinESMExports();
    const fetchLocal = globalThis.fetch;
    t.mock.method(
      globalThis,
      "fetch",
      (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        new URL(urlOf(input)).hostname === "127.0.0.1"
          ? fetchLocal(input, init)
          : Promise.resolve(new Response(""))
    );
    const hostToken = "h".repeat(64);
    const undo = new AsyncDisposableStack();
    t.after(() => undo.disposeAsync());
    undo.defer(async () => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      if (previous === undefined) delete process.env.COUCH_LAN_INTERFACE;
      else process.env.COUCH_LAN_INTERFACE = previous;
      if (previousAddress === undefined) delete process.env.COUCH_LAN_ADDRESS;
      else process.env.COUCH_LAN_ADDRESS = previousAddress;
      await rm(directory, { recursive: true, force: true });
    });
    const hub = await createHub({
      managedLan: true,
      databasePath: join(directory, "couch.sqlite"),
      hostToken,
      port: 0,
    });
    undo.defer(() => hub.close());
    const port = hub.server.port,
      automatic = `https://couch.example.home.arpa:${port}`,
      suggestion = `http://couch.example.home.arpa:${port}`;
    const settings = (domain?: string, origin?: string) =>
      fetch(`${hub.origin}/api/settings/origin-domain`, {
        method: domain === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${hostToken}`,
          "Content-Type": "application/json",
          ...(origin ? { Origin: origin } : {}),
        },
        ...(domain === undefined ? {} : { body: JSON.stringify({ domain }) }),
      }).then((response) => {
        assert.equal(response.status, 200);
        return bodyOf<object>(response);
      });
    assert.deepEqual(await settings(), { domain: "", suggested: suggestion });
    assert.deepEqual(hub.urls, [automatic, `https://${address}:${port}`]);
    const ca = await readFile(join(directory, "tls/cert.pem"), "utf8");
    const secure = () => {
      const { promise, resolve, reject } = Promise.withResolvers<
        number | undefined
      >();
      get(
        `https://${address}:${port}/api/health`,
        {
          ca,
          allowPartialTrustChain: true,
          servername: "couch.example.home.arpa",
          headers: { Host: `couch.example.home.arpa:${port}` },
          agent: false,
        },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode));
        }
      ).on("error", reject);
      return promise;
    };
    assert.equal(await secure(), 200);
    const custom = `http://cinema.example.home.arpa:${port}`;
    assert.deepEqual(await settings(custom, automatic), {
      domain: custom,
      suggested: "",
    });
    assert.deepEqual(hub.urls, [
      `https://cinema.example.home.arpa:${port}`,
      `https://${address}:${port}`,
    ]);
    assert.equal(
      await secure(),
      200,
      "the administrator's previous automatic address must survive customization"
    );
    assert.deepEqual(await settings(""), { domain: "", suggested: suggestion });
    assert.deepEqual(hub.urls, [automatic, `https://${address}:${port}`]);
  }
);
