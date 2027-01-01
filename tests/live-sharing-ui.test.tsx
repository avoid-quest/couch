import { expect, mock, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { LiveSharing } from "../src/client/session/live";
import type { LiveAudioSettings } from "../src/shared/audio-settings";
import { present } from "./values.fixture";

void mock.module("../src/client/session/session-context", () => ({
  useSessionGate: () => ({
    connected: true,
    state: undefined,
    run: () => Promise.resolve(true),
    credentials: { origin: "http://couch", token: "test" },
    liveSharing: { setCaptureInput: () => Promise.resolve() },
    setError() {},
  }),
  errorText: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
const preference = { save() {}, error: undefined };
void mock.module("../src/client/audio-settings", () => ({
  useNativeInputBufferPreference: () => preference,
  useNativeInputChannelPreference: () => preference,
}));
const query = {
  data: { codec: "auto" } satisfies LiveAudioSettings,
  error: null,
  isFetching: false,
  refetch: () => Promise.resolve(),
};
const save = {
  isPending: false,
  error: null,
  variables: undefined,
  mutate() {},
};
const realQuery = await import("@tanstack/react-query");
let mutationOptions:
    | { mutationFn: (change: Partial<LiveAudioSettings>) => Promise<unknown> }
    | undefined,
  cached: LiveAudioSettings | undefined;
const sentBodies: unknown[] = [];
const realClient = await import("../src/client/api/client");
void mock.module("../src/client/api/client", () => ({
  ...realClient,
  apiSend: (_credentials: unknown, _path: string, body: unknown) =>
    Promise.try(() => {
      sentBodies.push(body);
      return body;
    }),
}));
void mock.module("@tanstack/react-query", () => ({
  ...realQuery,
  useQuery: () => query,
  useMutation: (options: typeof mutationOptions) => {
    mutationOptions = options;
    return save;
  },
  useQueryClient: () => ({ setQueryData() {}, getQueryData: () => cached }),
}));
const { LiveSettings } = await import("../src/client/sections/share/LiveInput");
const { withoutRenaming } =
  await import("../src/client/sections/share/LiveMetadata");
const sharing = {
  source: { id: "concert" },
  captureFormat: {
    sampleRate: 48000,
    channels: 2,
    native: {
      requestedFrames: 120,
      reportedFrames: 120,
      inputChannels: 4,
      channelMap: [0, 1],
    },
  },
} as LiveSharing;

test("a settings save sends only its change, merged into the settings current when it is sent", async () => {
  renderToStaticMarkup(
    createElement(function Read() {
      LiveSettings({ sharing });
      return null;
    })
  );
  cached = { codec: "pcm" };
  await present(mutationOptions).mutationFn({ codec: "opus" });
  expect(sentBodies).toEqual([{ settings: { codec: "opus" } }]);
});

test("a title that was typed and given up doesn't go out with the next Now playing", () => {
  const sent = { title: "Evening at the Loft", description: "Rita" };
  expect(
    withoutRenaming({ title: "Eveni", description: "Second set" }, sent)
  ).toEqual({
    title: "Evening at the Loft",
    description: "Second set",
  });
});
