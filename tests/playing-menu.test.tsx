import { expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MenuAction } from "../src/client/components/RowMenu";
import type { QueueEntry } from "../src/shared/protocol";

// Save on a phone over a picture, where it is in the menu. Everything around the press is as small as it can be.
type Options = {
  mutationFn: (variables: unknown) => Promise<unknown>;
  onError: (error: unknown, variables: unknown) => void;
};
let latest: Options | undefined;
const query = await import("@tanstack/react-query");
void mock.module("@tanstack/react-query", () => ({
  ...query,
  // As the real one: a second try runs what was rendered last.
  useMutation: (options: Options) => {
    latest = options;
    const mutate = (variables: unknown) =>
      void latest!.mutationFn(variables).catch((error) => latest!.onError(error, variables));
    return { isPending: false, mutate };
  },
  useQuery: () => ({ data: { items: [] } }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
const song = (id: string): QueueEntry => ({ id, title: id, source: `web:https://e.com/${id}` });
let current = song("Pelota");
void mock.module("../src/client/sections/now/usePlaying", () => ({
  usePlaying: () => ({
    credentials: {},
    connected: true,
    current,
    title: current.title,
    osd: true,
  }),
}));
void mock.module("../src/client/sections/now/usePlayerCopy", () => ({ usePlayerCopy: () => ({}) }));
void mock.module("../src/client/sections/now/AddToList", () => ({ AddToList: () => null }));
void mock.module("../src/client/sections/home/home-rows", () => ({ useHomeVerb: () => () => [] }));
void mock.module("../src/client/sections/home/on-air", () => ({ useStationSave: () => {} }));
void mock.module("../src/client/sections/saved/removals", () => ({ useRemovals: () => ({}) }));
void mock.module("../src/client/components/MediaContext", () => ({ useRelatedMenu: () => [] }));
void mock.module("../src/client/useDesktop", () => ({ useRoomForText: () => false }));
let menu: MenuAction[] = [];
void mock.module("../src/client/components/RowMenu", () => ({
  ItemMenu: () => null,
  useItemMenu: (actions: MenuAction[]) => void (menu = actions),
}));
const sent: unknown[] = [];
const client = await import("../src/client/api/client");
void mock.module("../src/client/api/client", () => ({
  ...client,
  apiSend: async (_: unknown, _path: string, body: unknown) => {
    sent.push(body);
    if (sent.length === 1) throw new TypeError("Load failed");
  },
}));
let said: { what: string; about?: { title?: string }; retry?: () => void } | undefined;
const toasts = await import("../src/client/toasts");
void mock.module("../src/client/toasts", () => ({
  ...toasts,
  failed: (what: string, _error: unknown, rest: object) => (said = { what, ...rest }),
}));
const { PlayingMenu } = await import("../src/client/sections/now/PlayingMenu");
const show = () =>
  renderToStaticMarkup(createElement(PlayingMenu, { infoShown: false, onInfo() {} }));

test("Try again saves the song that was pressed, also once the next one plays", async () => {
  show();
  menu.find(({ label }) => label === "Save")!.run!();
  await Bun.sleep(0);
  current = song("Shida");
  show();
  expect(said).toMatchObject({ what: "Couldn't save", about: { title: "Pelota" } });
  said!.retry!();
  await Bun.sleep(0);
  const pelota = { reference: { kind: "queue", id: "Pelota" } };
  expect(sent).toEqual([pelota, pelota]);
});
