import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { authorityFixture, until } from "./hub-authority.fixture";
import { publicSite } from "./public-site.fixture";

const entry = (id: string) => ({ id, title: id, source: `web:https://songs.example/${id}` });

// Real Core between a site and a device's window. asked: the pages Core has read, each once per resolution.
async function songs(t: TestContext) {
  const asked: string[] = [];
  publicSite(t, "songs.example", (request, response) => {
    const name = request.url!.slice(1);
    if (name.endsWith(".m3u8"))
      return response
        .writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" })
        .end("#EXTM3U\n#EXT-X-TARGETDURATION:60\n#EXTINF:60,\nsong.ts\n#EXT-X-ENDLIST\n");
    asked.push(name);
    response
      .writeHead(200, { "Content-Type": "text/html" })
      .end(`<title>${name}</title><video src="/${name}.m3u8"></video>`);
  });
  t.mock.method(dns.promises, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
  syncBuiltinESMExports();
  const core = await authorityFixture(t);
  t.after(async () => {
    await core.close();
    syncBuiltinESMExports();
  });
  const window = await core.connect(core.devices[0], "&audio=1&video=1");
  return {
    core,
    window,
    asked,
    run: async (action: Parameters<typeof window.command>[0]) => {
      const result = await window.command(action);
      assert.ok(result.ok, result.error);
    },
    loads: () =>
      window.messages.flatMap((message) =>
        message.type === "player" && message.command.type === "load" ? [message.command] : [],
      ),
  };
}
const times = (list: string[], id: string) => list.filter((item) => item === id).length;

test("a group whose first window isn't Chromium resolves each item once", async (t) => {
  const { core, window, run, asked, loads } = await songs(t);
  await core.connect(core.devices[1], "&audio=1");
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "output", deviceId: core.devices[1]!.id, level: 100 });
  await until(() => window.state.outputs?.length === 2);
  await run({ type: "enqueue", entry: entry("two"), playNow: true });
  await until(() => !!loads().at(-1)?.source.includes("two"));
  assert.equal(times(asked, "two"), 1);
});
