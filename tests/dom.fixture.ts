import { afterAll } from "bun:test";

import { Window } from "happy-dom";

const page = new Window({ url: "https://couch.test/" });
export const pageWidth = (width: number) => {
  page.happyDOM.setViewport({ width });
};

const ofPage = new Set([
  "CustomEvent",
  "Event",
  "EventTarget",
  "addEventListener",
  "dispatchEvent",
  "navigator",
  "removeEventListener",
]);

const added = new Map<string, PropertyDescriptor | undefined>();
const add = (name: string, value: unknown) => {
  added.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
};
for (
  let part: object | null = page;
  part && part !== Object.prototype;
  part = Reflect.getPrototypeOf(part)
)
  for (const name of Object.getOwnPropertyNames(part)) {
    if (name in globalThis && !ofPage.has(name)) continue;
    if (added.has(name)) continue;
    const value: unknown = Reflect.get(page, name);
    add(
      name,
      typeof value === "function" && /^[a-z]/u.test(name)
        ? value.bind(page)
        : value
    );
  }
add("IS_REACT_ACT_ENVIRONMENT", true);

afterAll(async () => {
  await page.happyDOM.close();
  for (const [name, before] of added)
    if (before) Object.defineProperty(globalThis, name, before);
    else Reflect.deleteProperty(globalThis, name);
});
