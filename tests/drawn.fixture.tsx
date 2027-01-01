import "./dom.fixture";
import { spyOn } from "bun:test";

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
import { jsonIn, standIn, urlOf } from "./values.fixture";

const { createRoot } = await import("react-dom/client");

export { pageWidth } from "./dom.fixture";

export type Asked = { method: string; path: string; body?: unknown };

export function network(answer: (asked: Asked) => unknown) {
  const asked: Asked[] = [];
  const fetching = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        Promise.try(async () => {
          const { pathname, search } = new URL(urlOf(input), location.href);
          const one: Asked = {
            method: init?.method ?? "GET",
            path: pathname + search,
            ...(typeof init?.body === "string" && { body: jsonIn(init.body) }),
          };
          asked.push(one);
          return Response.json((await answer(one)) ?? {});
        }),
      { preconnect() {} }
    )
  );
  return {
    sent: () =>
      asked
        .filter(({ method }) => method !== "GET")
        .map(({ method, path, body }) => [
          method === "POST" ? path : `${method} ${path}`,
          body,
        ]),
    [Symbol.dispose]: () => fetching.mockRestore(),
  };
}

type Around = {
  part?: ReactNode;
  gate?: Parameters<typeof standIn<SessionGateValue>>[0];
  shell?: Parameters<typeof standIn<ShellValue>>[0];
};

export async function draw(part: ReactNode, first: Around = {}) {
  let around: Around = { part, ...first };
  const place = document.createElement("div");
  document.body.append(place);
  const root = createRoot(place);
  const client = createQueries();
  const credentials = { origin: "", token: "token" };
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory(),
  });
  const render = () =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <RouterContextProvider router={router}>
            <SessionGateContext
              value={standIn<SessionGateValue>({
                connected: true,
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
  return (
    element.getAttribute("aria-label") ??
    (by.length
      ? by.map((id) => document.getElementById(id)?.textContent).join(" ")
      : element.textContent)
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

const inputValue = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value"
);
export const write = (field: HTMLElement, text: string) =>
  doing(() => {
    inputValue?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
