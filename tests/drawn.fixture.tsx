import "./dom.fixture";
import { spyOn } from "bun:test";

import type { PreviewStoryboard } from "@avoid.quest/sources";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act, type ReactNode } from "react";

import type { ShellValue } from "../src/client/sections/shell/AppShell";
import { ShellContext } from "../src/client/sections/shell/shell-context";
import { SessionGateContext } from "../src/client/session/gate-context";
import { createQueries } from "../src/client/session/queries";
import type { SessionGateValue } from "../src/client/session/session-context";
import type { LiveAudioSettings } from "../src/shared/audio-settings";
import type { ForLaterItem } from "../src/shared/for-later";
import { defaultHomeRows, type HomeRow } from "../src/shared/home";
import type {
  SavedPlaylist,
  SavedPlaylistSummary,
} from "../src/shared/playlists";
import type { ProviderItem } from "../src/shared/providers";
import type { RadioStation } from "../src/shared/radio";
import { jsonIn, standIn, urlOf } from "./values.fixture";

const { createRoot } = await import("react-dom/client");

export { pageWidth } from "./dom.fixture";

export function replaced(on: object, name: string, value: unknown) {
  const before = Object.getOwnPropertyDescriptor(on, name);
  Object.defineProperty(on, name, {
    configurable: true,
    writable: true,
    value,
  });
  return {
    [Symbol.dispose]: () => {
      if (before) Object.defineProperty(on, name, before);
      else Reflect.deleteProperty(on, name);
    },
  };
}

type Places = Record<string, number>;
type Core = {
  "GET /api/for-later": { items: ForLaterItem[]; places: Places };
  "POST /api/for-later": { item: ForLaterItem; isNew: boolean };
  "GET /api/providers/favorites": { favorites: ProviderItem[]; places: Places };
  "GET /api/radio/favorites": { favorites: RadioStation[]; places: Places };
  "POST /api/home/bring": { rows: HomeRow[] };
  "GET /api/playlists": { playlists: SavedPlaylistSummary[]; places: Places };
  "POST /api/playlists": { playlist: SavedPlaylist };
  "POST /api/saved/remove": { removed: number };
  "GET /api/playback-preview": PreviewStoryboard | undefined;
  "GET /api/settings/live-audio": LiveAudioSettings;
  "POST /api/settings/live-audio": LiveAudioSettings;
};
type Answers = { [Path in keyof Core]?: () => Core[Path] };
const nothingSaved: Answers = {
  "GET /api/for-later": () => ({ items: [], places: {} }),
  "GET /api/providers/favorites": () => ({ favorites: [], places: {} }),
  "GET /api/radio/favorites": () => ({ favorites: [], places: {} }),
  "POST /api/home/bring": () => ({ rows: defaultHomeRows }),
  "GET /api/playlists": () => ({ playlists: [], places: {} }),
};

export function network(answers: Answers = {}) {
  const answerOf = new Map<string, () => unknown>(
    Object.entries({ ...nothingSaved, ...answers })
  );
  const sent: [path: string, body: unknown][] = [];
  const unanswered: string[] = [];
  const fetching = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        Promise.try(() => {
          const { pathname } = new URL(urlOf(input), location.href);
          const method = init?.method ?? "GET";
          if (typeof init?.body === "string")
            sent.push([pathname, jsonIn(init.body)]);
          const answer = answerOf.get(`${method} ${pathname}`);
          if (!answer) {
            unanswered.push(`${method} ${pathname}`);
            throw new TypeError("Failed to fetch");
          }
          const body = answer();
          return body === undefined
            ? new Response(null, { status: 204 })
            : Response.json(body);
        }),
      { preconnect() {} }
    )
  );
  return {
    sent: (path: keyof Core) =>
      sent.flatMap(([to, body]) => (path === `POST ${to}` ? [body] : [])),
    [Symbol.dispose]: () => {
      fetching.mockRestore();
      if (unanswered.length)
        throw new Error(`Core has no answer here: ${unanswered.join(", ")}`);
    },
  };
}

type Around = {
  part?: ReactNode;
  gate?: Parameters<typeof standIn<SessionGateValue>>[0];
  shell?: Parameters<typeof standIn<ShellValue>>[0];
};

export async function draw(part: ReactNode, first: Around = {}, at = "/") {
  let around: Around = { part, ...first };
  const place = document.createElement("div");
  document.body.append(place);
  const root = createRoot(place);
  const client = createQueries();
  const credentials = { origin: "", token: "token" };
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  const render = () =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <RouterContextProvider router={router}>
            <SessionGateContext
              value={standIn<SessionGateValue>({
                connected: true,
                credentials,
                ...around.gate,
              })}
            >
              <ShellContext
                value={standIn<ShellValue>({ credentials, ...around.shell })}
              >
                {around.part}
              </ShellContext>
            </SessionGateContext>
          </RouterContextProvider>
        </QueryClientProvider>
      );
      await Promise.resolve();
    });
  await render();
  return {
    change: async (next: Around) => {
      around = {
        part: next.part ?? around.part,
        gate: { ...around.gate, ...next.gate },
        shell: { ...around.shell, ...next.shell },
      };
      await render();
    },
    readAgain: () => act(() => client.invalidateQueries()),
    async [Symbol.asyncDispose]() {
      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
      client.clear();
      place.remove();
    },
  };
}

export async function until<Found>(
  look: () => Found,
  what = "what was awaited"
): Promise<NonNullable<Found>> {
  const end = performance.now() + 2_000;
  for (;;) {
    const found = look();
    if (found) return found;
    if (performance.now() > end) throw new Error(`There is no ${what}.`);
    await act(() => Bun.sleep(1));
  }
}

const implied: Record<string, string> = {
  button: "button:not([role])",
  textbox: "input:not([type]), input[type=text]",
  slider: "input[type=range]",
};
const nameOf = (element: Element) => {
  const by = element.getAttribute("aria-labelledby")?.split(" ") ?? [];
  const named = [
    ...by.map((id) => document.getElementById(id)),
    ...document.querySelectorAll(`label[for="${element.id}"]`),
  ];
  return (
    element.getAttribute("aria-label") ??
    (named.length ? named : [element])
      .map((words) => words?.textContent)
      .join(" ")
  ).trim();
};
export const all = (role: string) => [
  ...document.querySelectorAll<HTMLElement>(
    [`[role="${role}"]`, implied[role]].filter(Boolean).join()
  ),
];
export const shown = (role: string, name: string) =>
  all(role).find((element) => nameOf(element) === name);
export const find = (role: string, name: string) =>
  until(() => shown(role, name), `${role} "${name}"`);

export const doing = (work: () => void) =>
  act(async () => {
    work();
    await Promise.resolve();
  });
export const frame = () => {
  const { promise, resolve } = Promise.withResolvers<number>();
  requestAnimationFrame(resolve);
  return act(() => promise);
};
const fire = (element: HTMLElement, type: string) =>
  element.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true })
  );

export async function press(element: HTMLElement) {
  if (element.matches(":disabled, [aria-disabled=true]"))
    throw new Error(`"${nameOf(element)}" can't be pressed.`);
  await doing(() => {
    for (const event of ["pointerdown", "mousedown"]) fire(element, event);
    element.focus();
    for (const event of ["pointerup", "mouseup"]) fire(element, event);
    element.click();
  });
}

const codes: Record<string, string> = { " ": "Space" };
export const strike = (
  key: string,
  on: Element = document.activeElement ?? document.body
) =>
  doing(() => {
    for (const type of ["keydown", "keyup"])
      on.dispatchEvent(
        new KeyboardEvent(type, {
          bubbles: true,
          cancelable: true,
          code:
            codes[key] ?? (key.length === 1 ? `Key${key.toUpperCase()}` : key),
          key,
        })
      );
  });

const inputValue = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value"
);
export const write = (field: HTMLElement, text: string) =>
  doing(() => {
    inputValue?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
