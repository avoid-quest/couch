import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";

import type {
  MessageBoxOptions,
  Session,
  WebContents,
  WebFrameMain,
} from "electron";

import type { CaptureSource } from "../src/shared/capture";
import { present, standIn } from "./values.fixture";

const bundle = await Bun.build({
  entrypoints: ["app/capture.ts"],
  target: "node",
  format: "cjs",
  external: ["electron"],
});
if (!bundle.success) throw new Error("Capture module did not build.");
const code = await present(bundle.outputs[0]).text();
type Check = NonNullable<Parameters<Session["setPermissionCheckHandler"]>[0]>;
type Request = NonNullable<
  Parameters<Session["setPermissionRequestHandler"]>[0]
>;
type Display = NonNullable<
  Parameters<Session["setDisplayMediaRequestHandler"]>[0]
>;
const screen: CaptureSource = {
  id: "screen:1:0",
  name: "Studio display",
  kind: "screen",
};
const music: CaptureSource = {
  id: "window:2:0",
  name: "Music app",
  kind: "window",
};

type Prompt = (options: MessageBoxOptions) => Promise<{ response: number }>;

function harness(
  platform = "darwin",
  version = "14.2",
  microphone: () => Promise<boolean> = () => Promise.resolve(true),
  prompt: Prompt = () => Promise.resolve({ response: 1 })
) {
  let now = 1000;
  let check!: Check, request!: Request, display!: Display;
  let url = "http://localhost:4100";
  let address: string | null = url;
  const mainFrame = { url };
  const contents = standIn<WebContents>({
    mainFrame: standIn<WebFrameMain>(mainFrame),
  });
  const window = { id: 1 };
  const prompts: { parent: unknown; options: MessageBoxOptions }[] = [];
  const list = [screen, { id: "window:2:0", name: "Music app" }];
  const module = { exports: standIn<typeof import("../app/capture")>({}) };
  runInNewContext(code, {
    module,
    exports: module.exports,
    URL,
    AbortController,
    Date: { now: () => now },
    process: { platform, getSystemVersion: () => version },
    require: () => ({
      BrowserWindow: {
        fromWebContents: (from: unknown) => (from === contents ? window : null),
      },
      dialog: {
        showMessageBox(parent: unknown, options: MessageBoxOptions) {
          prompts.push({ parent, options });
          return prompt(options);
        },
      },
      desktopCapturer: { getSources: () => Promise.resolve(list) },
      systemPreferences: {
        askForMediaAccess: microphone,
        getMediaAccessStatus: () => "granted",
      },
      session: {
        defaultSession: {
          setPermissionCheckHandler(handler: Check) {
            check = handler;
          },
          setPermissionRequestHandler(handler: Request) {
            request = handler;
          },
          setDisplayMediaRequestHandler(handler: Display) {
            display = handler;
          },
        },
      },
    }),
  });
  const capture = module.exports.createCapture(
    () => contents,
    () => address,
    "http://localhost:4100"
  );
  capture.install();
  return {
    capture,
    contents,
    window,
    prompts,
    expire() {
      now += 30_001;
    },
    navigate(next: string) {
      mainFrame.url = next;
    },
    selectCouch(next: string | null) {
      address = next;
      url = next ?? "";
    },
    check(
      permission: Parameters<Check>[1],
      overrides: Partial<Parameters<Check>[3]> = {},
      requester = contents,
      origin = url
    ) {
      return check(requester, permission, origin, {
        isMainFrame: true,
        ...overrides,
      });
    },
    request(
      permission: Parameters<Request>[1],
      mediaTypes: ("audio" | "video")[],
      isMainFrame = true,
      requester = contents
    ) {
      let granted = false;
      request(
        requester,
        permission,
        (result) => {
          granted = result;
        },
        { isMainFrame, requestingUrl: url, mediaTypes }
      );
      return granted;
    },
    display(overrides: Partial<Parameters<Display>[0]> = {}) {
      const { promise, resolve, reject } = Promise.withResolvers<
        Parameters<Parameters<Display>[1]>[0] | null
      >();
      let answers = 0;
      display(
        {
          frame: contents.mainFrame,
          securityOrigin: url,
          userGesture: true,
          videoRequested: true,
          audioRequested: true,
          ...overrides,
        },
        (streams) => {
          if (++answers > 1)
            reject(new Error("Main answered a display request twice."));
          resolve(streams);
        }
      );
      return promise;
    },
  };
}

test("a selected display grants one local request with system audio", async () => {
  const h = harness();
  expect(await h.capture.sources()).toEqual([screen, music]);
  expect(h.check("display-capture")).toBe(false);
  await h.capture.prepare({ kind: "system-audio", sourceId: screen.id });
  expect(h.check("display-capture")).toBe(true);
  expect(h.request("media", [])).toBe(true);
  expect(h.request("media", ["audio"])).toBe(false);
  expect(h.request("media", ["video"])).toBe(false);
  expect(h.request("media", [], false)).toBe(false);
  expect(await h.display()).toEqual({ video: screen, audio: "loopback" });
  expect(h.check("media")).toBe(true);
  expect(h.check("media", { mediaType: "video" })).toBe(false);
  expect(h.check("media", { mediaType: "audio" })).toBe(false);
  expect(await h.display()).toBeNull();
  expect(h.check("display-capture")).toBe(false);
  expect(h.request("media", [])).toBe(false);
  expect(h.prompts).toEqual([]);
});

test("unsupported system audio never silently grants a screen without its requested sound", async () => {
  for (const [platform, version] of [
    ["linux", ""],
    ["darwin", "14.1"],
  ]) {
    const h = harness(platform, version);
    await h.capture.sources();
    for (const kind of ["screen", "system-audio"]) {
      await expect(
        h.capture.prepare({ kind, sourceId: screen.id, audio: true })
      ).rejects.toThrow();
      expect(h.check("display-capture")).toBe(false);
      expect(await h.display()).toBeNull();
    }
    await h.capture.prepare({
      kind: "screen",
      sourceId: screen.id,
      audio: false,
    });
    expect(await h.display()).toEqual({ video: screen });
  }
});

test("capture preparation never grants another origin, frame, camera or app window", async () => {
  const h = harness();
  await h.capture.sources();
  await h.capture.prepare({ kind: "screen", sourceId: screen.id, audio: true });
  expect(h.check("display-capture", { isMainFrame: false })).toBe(false);
  expect(
    h.check("display-capture", {}, h.contents, "https://foreign.example")
  ).toBe(false);
  expect(
    h.check(
      "display-capture",
      {},
      standIn<WebContents>({
        mainFrame: h.contents.mainFrame,
      })
    )
  ).toBe(false);
  expect(
    await h.display({
      frame: standIn<typeof h.contents.mainFrame>({
        url: h.contents.mainFrame.url,
      }),
    })
  ).toBeNull();
  expect(await h.display()).toEqual({ video: screen, audio: "loopback" });
  for (const audio of [false, undefined]) {
    await h.capture.prepare({ kind: "screen", sourceId: screen.id, audio });
    expect(await h.display()).toEqual({ video: screen });
  }
  await h.capture.prepare({ kind: "screen", sourceId: screen.id });
  expect(await h.display({ userGesture: false })).toBeNull();
  await h.capture.prepare({ kind: "microphone" });
  expect(h.check("media", { mediaType: "audio" })).toBe(true);
  expect(h.check("media", { mediaType: "video" })).toBe(false);
  expect(h.request("media", ["audio"])).toBe(true);
  expect(h.request("media", ["video"])).toBe(false);
  expect(h.request("media", ["audio", "video"])).toBe(false);
  expect(h.request("media", ["audio"], false)).toBe(false);
  expect(h.check("fullscreen")).toBe(true);
  expect(h.request("fullscreen", [])).toBe(true);
  h.navigate("https://foreign.example");
  await expect(h.capture.prepare({ kind: "microphone" })).rejects.toThrow(
    "this computer's Couch"
  );
  await expect(h.capture.sources()).rejects.toThrow("this computer's Couch");
});

test("a request that names no known kind of sharing gets nothing, and what was chosen before is gone", async () => {
  const h = harness();
  await h.capture.sources();
  for (const unknown of [
    "screen",
    {},
    { sourceId: screen.id, audio: true },
    { kind: ["screen"], sourceId: screen.id },
    { kind: "camera", sourceId: screen.id, audio: true },
  ]) {
    await h.capture.prepare({ kind: "screen", sourceId: screen.id });
    expect(h.check("display-capture")).toBe(true);
    await expect(h.capture.prepare(unknown)).rejects.toThrow(
      new Error("Choose what to share.")
    );
    expect(h.check("display-capture")).toBe(false);
    expect(await h.display()).toBeNull();
  }
});

test("cancel, expiry and navigation revoke display selections", async () => {
  for (const revoke of [
    (h: ReturnType<typeof harness>) => h.capture.prepare(null),
    (h: ReturnType<typeof harness>) => Promise.try(() => h.expire()),
    (h: ReturnType<typeof harness>) => Promise.try(() => h.capture.clear()),
  ]) {
    const h = harness();
    await h.capture.sources();
    await h.capture.prepare({ kind: "screen", sourceId: screen.id });
    await revoke(h);
    expect(await h.display()).toBeNull();
  }
  const h = harness();
  await h.capture.sources();
  await h.capture.prepare({ kind: "screen", sourceId: screen.id });
  h.selectCouch("https://other-couch.local");
  expect(await h.display()).toBeNull();
  await expect(
    h.capture.prepare({ kind: "screen", sourceId: "missing" })
  ).rejects.toThrow();
});

test("a saved Couch address grants its window's origin and nothing else", async () => {
  const h = harness();
  h.selectCouch("https://couch.local:4100/");
  h.navigate("https://couch.local:4100/find");
  await h.capture.sources();
  await h.capture.prepare({ kind: "screen", sourceId: screen.id, audio: true });
  expect(
    h.check("display-capture", {}, h.contents, "https://couch.local:4100")
  ).toBe(true);
  expect(
    h.check("display-capture", {}, h.contents, "https://foreign.example")
  ).toBe(false);
  expect(
    h.check(
      "display-capture",
      { isMainFrame: false },
      h.contents,
      "https://couch.local:4100"
    )
  ).toBe(false);
  expect(
    await h.display({ securityOrigin: "https://couch.local:4100" })
  ).toEqual({
    video: screen,
    audio: "loopback",
  });
  h.navigate("https://other-couch.local:4100/");
  await expect(h.capture.prepare({ kind: "microphone" })).rejects.toThrow(
    "this computer's Couch"
  );
  for (const saved of [null, "not an address"]) {
    h.selectCouch(saved);
    h.navigate("https://couch.local:4100/");
    await expect(h.capture.sources()).rejects.toThrow("this computer's Couch");
    expect(
      h.check("display-capture", {}, h.contents, "https://couch.local:4100")
    ).toBe(false);
    h.navigate("data:text/html,couch");
    await expect(h.capture.sources()).rejects.toThrow("this computer's Couch");
  }
});

test("another Couch's page gets the microphone only after this computer's owner allows it, each time", async () => {
  let answer = 0;
  const h = harness(
    "darwin",
    "14.2",
    () => Promise.resolve(true),
    () => Promise.resolve({ response: answer })
  );
  await h.capture.prepare({ kind: "microphone" });
  expect(h.request("media", ["audio"])).toBe(true);
  expect(h.prompts).toEqual([]);
  h.selectCouch("https://couch.local:4100/");
  h.navigate("https://couch.local:4100/settings");
  await expect(h.capture.prepare({ kind: "microphone" })).rejects.toThrow(
    "wasn't allowed"
  );
  expect(h.prompts).toHaveLength(1);
  const { parent, options } = present(h.prompts[0]);
  expect(parent).toBe(h.window);
  expect([options.defaultId, options.cancelId]).toEqual([0, 0]);
  expect(h.check("media", { mediaType: "audio" })).toBe(false);
  expect(h.request("media", ["audio"])).toBe(false);
  answer = 1;
  await h.capture.prepare({ kind: "microphone" });
  expect(h.check("media", { mediaType: "audio" })).toBe(true);
  expect(h.request("media", ["audio"])).toBe(true);
  expect(h.request("media", ["video"])).toBe(false);
  expect(h.request("media", ["audio"], false)).toBe(false);
  expect(
    h.check(
      "media",
      { mediaType: "audio" },
      h.contents,
      "https://foreign.example"
    )
  ).toBe(false);
  await h.capture.prepare(null);
  expect(h.request("media", ["audio"])).toBe(false);
  await h.capture.prepare({ kind: "microphone" });
  expect(h.prompts).toHaveLength(3);
  await h.capture.sources();
  await h.capture.prepare({ kind: "screen", sourceId: screen.id });
  expect(h.prompts).toHaveLength(3);
});

function remote(prompt?: Prompt, platform = "darwin") {
  const h = harness(platform, "14.2", () => Promise.resolve(true), prompt);
  h.selectCouch("https://couch.local:4100");
  h.navigate("https://couch.local:4100/");
  return h;
}

test("another Couch's page gets a screen, window or this computer's audio only after this computer's owner allows the source and sound it names", async () => {
  let answer = 0;
  const h = remote(() => Promise.resolve({ response: answer }));
  await h.capture.sources();
  await h.capture.prepare({
    kind: "screen",
    sourceId: screen.id,
    audio: true,
    name: "Couch's preview",
  });
  expect(h.prompts).toEqual([]);
  expect(await h.display({ userGesture: false })).toBeNull();
  expect(h.prompts).toEqual([]);
  expect(await h.display()).toBeNull();
  const { parent, options } = present(h.prompts[0]);
  expect(parent).toBe(h.window);
  expect(options.message).toContain("“Studio display”");
  expect([options.defaultId, options.cancelId]).toEqual([0, 0]);
  expect([
    h.check("display-capture"),
    h.check("media"),
    h.request("media", []),
  ]).toEqual([false, false, false]);
  expect(await h.display()).toBeNull();
  expect(h.prompts).toHaveLength(1);

  answer = 1;
  await h.capture.prepare({ kind: "screen", sourceId: screen.id, audio: true });
  expect(await h.display()).toEqual({ video: screen, audio: "loopback" });
  expect(h.check("media")).toBe(true);
  expect(await h.display()).toBeNull();
  expect(h.prompts).toHaveLength(2);

  await h.capture.prepare({ kind: "screen", sourceId: "window:2:0" });
  expect(await h.display()).toEqual({ video: music });
  await h.capture.prepare({ kind: "screen", sourceId: screen.id, audio: true });
  expect(await h.display({ audioRequested: false })).toEqual({ video: screen });

  await h.capture.prepare({ kind: "system-audio", sourceId: screen.id });
  expect(await h.display()).toEqual({ video: screen, audio: "loopback" });
  const asked = h.prompts.length;
  await h.capture.prepare({ kind: "system-audio", sourceId: screen.id });
  expect(await h.display({ audioRequested: false })).toBeNull();
  expect(h.prompts).toHaveLength(asked);

  for (const selection of [
    { kind: "screen", sourceId: screen.id, audio: "yes" },
    { kind: "system-audio", sourceId: screen.id, audio: false },
    { kind: "screen", sourceId: "screen:9:0", audio: true },
  ]) {
    await expect(h.capture.prepare(selection)).rejects.toThrow();
    expect(h.check("display-capture")).toBe(false);
    expect(await h.display()).toBeNull();
  }
  expect(h.prompts).toHaveLength(asked);
});

test("a display prompt answered after cancel, Close, navigation, a new request or another Couch grants nothing", async () => {
  type Harness = ReturnType<typeof harness>;
  const revocations: [string, (h: Harness) => unknown, boolean][] = [
    ["cancel or Close", (h) => h.capture.prepare(null), true],
    ["navigation", (h) => h.capture.clear(), true],
    [
      "a new request",
      (h) =>
        h.capture.prepare({
          kind: "screen",
          sourceId: "window:2:0",
          audio: true,
        }),
      true,
    ],
    [
      "the page leaving that Couch",
      (h) => h.navigate("https://foreign.example/"),
      false,
    ],
    [
      "another Couch",
      (h) => h.selectCouch("https://other-couch.local:4100"),
      false,
    ],
  ];
  for (const [name, revoke, closesPrompt] of revocations) {
    let answer!: (answer: { response: number }) => void;
    const h = remote(() => {
      const { promise, resolve } = Promise.withResolvers<{
        response: number;
      }>();
      answer = resolve;
      return promise;
    });
    await h.capture.sources();
    await h.capture.prepare({
      kind: "screen",
      sourceId: screen.id,
      audio: true,
    });
    const requesting = h.display();
    expect([
      h.check("display-capture"),
      h.check("media"),
      h.request("media", []),
    ]).toEqual([false, false, false]);
    expect(await h.display()).toBeNull();
    await revoke(h);
    expect([
      name,
      present(present(h.prompts[0]).options.signal).aborted,
    ]).toEqual([name, closesPrompt]);
    answer({ response: 1 });
    expect([name, await requesting]).toEqual([name, null]);
    expect([
      name,
      h.check("media"),
      h.check("display-capture", {}, h.contents, "https://couch.local:4100"),
    ]).toEqual([name, false, name === "a new request"]);
  }
});

test("native capture consumes only a fresh local microphone grant, once", async () => {
  const h = harness();
  expect(() => h.capture.consumeMicrophone()).toThrow(
    "No current local microphone"
  );
  await h.capture.prepare({ kind: "microphone" });
  h.capture.consumeMicrophone();
  expect(() => h.capture.consumeMicrophone()).toThrow(
    "No current local microphone"
  );
  expect(h.request("media", ["audio"])).toBe(false);
  await h.capture.prepare({ kind: "microphone" });
  h.expire();
  expect(() => h.capture.consumeMicrophone()).toThrow(
    "No current local microphone"
  );
  h.selectCouch("https://remote.example");
  h.navigate("https://remote.example");
  await h.capture.prepare({ kind: "microphone" });
  expect(() => h.capture.consumeMicrophone()).toThrow(
    "No current local microphone"
  );
});

function helperWindow(origin: string) {
  return Object.assign(
    new EventEmitter(),
    standIn<WebContents>({
      mainFrame: standIn<WebFrameMain>({
        url: `${origin}/capture-audio.html`,
        detached: false,
      }),
      isDestroyed: () => false,
    })
  );
}

test("the hidden browser capture frame receives only its owner's temporary microphone grant", async () => {
  const h = harness();
  const contents = helperWindow("http://localhost:4100");
  const other = helperWindow("http://localhost:4100");
  expect(() => h.capture.delegateMicrophone(contents)).toThrow(
    "No current microphone"
  );
  await h.capture.prepare({ kind: "microphone" });
  h.capture.delegateMicrophone(contents);
  expect(h.check("media", { mediaType: "audio" }, contents)).toBe(true);
  expect(h.request("media", ["audio"], true, contents)).toBe(true);
  expect(h.check("media", { mediaType: "audio" }, other)).toBe(false);
  expect(h.check("media", { mediaType: "video" }, contents)).toBe(false);
  expect(h.request("media", ["audio", "video"], true, contents)).toBe(false);
  expect(
    h.check("media", { mediaType: "audio", isMainFrame: false }, contents)
  ).toBe(false);
  expect(h.check("display-capture", {}, contents)).toBe(false);
  contents.emit(
    "did-start-navigation",
    {},
    contents.mainFrame.url,
    false,
    true
  );
  expect(h.check("media", { mediaType: "audio" }, contents)).toBe(false);
  h.capture.delegateMicrophone(contents);
  h.navigate("https://elsewhere.example");
  expect(h.check("media", { mediaType: "audio" }, contents)).toBe(false);
});

test("a window that left Couch gets nothing, even when it says it is still there", async () => {
  const h = harness();
  const couch = "http://localhost:4100";
  await h.capture.prepare({ kind: "microphone" });
  expect(h.check("media", { mediaType: "audio" })).toBe(true);
  h.navigate("https://foreign.example/");
  expect(h.check("media", { mediaType: "audio" }, h.contents, couch)).toBe(
    false
  );
  expect(h.request("media", ["audio"])).toBe(false);

  h.navigate(couch);
  await h.capture.sources();
  await h.capture.prepare({ kind: "screen", sourceId: screen.id });
  expect(h.check("display-capture")).toBe(true);
  h.navigate("https://foreign.example/");
  expect(h.check("display-capture", {}, h.contents, couch)).toBe(false);
  expect(h.request("media", [])).toBe(false);
  expect(await h.display({ securityOrigin: couch })).toBeNull();
});

test("a helper that shows another page than Couch's never gets the microphone", async () => {
  const h = harness();
  const helper = helperWindow("https://foreign.example");
  await h.capture.prepare({ kind: "microphone" });
  expect(() => h.capture.delegateMicrophone(helper)).toThrow(
    "No current microphone"
  );
  expect(h.check("media", { mediaType: "audio" }, helper)).toBe(false);
  expect(h.request("media", ["audio"], true, helper)).toBe(false);

  Object.assign(helper.mainFrame, {
    url: "http://localhost:4100/capture-audio.html",
  });
  h.capture.delegateMicrophone(helper);
  expect(h.check("media", { mediaType: "audio" }, helper)).toBe(true);
});
