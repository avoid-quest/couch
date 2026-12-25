import { expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSessionState } from "../src/client/session/session";

// The player builds media elements on import; Up next plays nothing itself.
mock.module("../src/client/session/renderer", () => ({ throughWebAudio: () => false }));
const { QueuePanel } = await import("../src/client/sections/now/QueuePanel");
const { loadDeviceId } = await import("../src/client/session/device-id");
await loadDeviceId();

const entries = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${name}-${index}`,
    title: `${name} ${index}`,
    source: `web:https://example.com/${name}/${index}`,
  }));

test("a long Up next draws its first rows; all of it, with what follows, on Back from a row's Details", async () => {
  const state = {
    queue: [...entries("played", 2), ...entries("waiting", 120)],
    currentEntryId: "played-1",
    autoplay: { enabled: true, contextTitle: "A show", upcoming: entries("autoplay", 3), total: 3 },
    player: { status: "playing" },
    activeProfile: { id: "household", name: "Household" },
  } as unknown as ClientSessionState;
  const shown = async (returning: boolean) => {
    const history = createMemoryHistory();
    if (returning) history.replace("/", { detailFocus: { selector: "button", index: 0 } });
    const router = createRouter({ routeTree: createRootRoute(), history });
    await router.load();
    const markup = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={new QueryClient()}>
          <QueuePanel
            state={state}
            credentials={{ origin: "http://couch", token: "test" }}
            connected
            available
            nativeHost={false}
            defaultQuality="auto"
            run={async () => true}
          />
        </QueryClientProvider>
      </RouterContextProvider>,
    );
    return {
      waiting: markup.match(/data-queue-entry-id="waiting/g)?.length,
      autoplay: markup.match(/data-queue-entry-id="autoplay/g)?.length,
      played: markup.includes("Played"),
    };
  };
  expect(await shown(false)).toEqual({ waiting: 50, autoplay: undefined, played: false });
  expect(await shown(true)).toEqual({ waiting: 120, autoplay: 3, played: true });
});
