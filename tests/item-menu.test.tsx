import { expect, test } from "bun:test";
import { startHold } from "../src/client/hold";

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

test("a press released before the hold acts once on release; one held opens the menu once and doesn't act", async () => {
  let held = 0;
  const short = startHold(() => held++, 40);
  await wait(10);
  expect(short.release()).toBe(true);
  await wait(60);
  expect(held).toBe(0);
  const long = startHold(() => held++, 40);
  await wait(60);
  expect(held).toBe(1);
  expect(long.release()).toBe(false);
  await wait(60);
  expect(held).toBe(1);
});

test("a menu past nine rows keeps the list's own rows and cuts from the other groups", async () => {
  const { trimmed } = await import("../src/client/components/menu-rows");
  const row = (label: string, group: string) => ({ label, group });
  const continueRow = [
    row("From start", "play"),
    row("Play next", "play"),
    row("Queue", "play"),
    row("Play on", "play"),
    row("Save", "keep"),
    row("Add Blob to Home…", "keep"),
    row("Details", "go"),
    row("Go to Blob", "go"),
    row("Copy link", "share"),
    row("Mark as watched", "list"),
    row("Remove from Continue", "list"),
  ];
  const shown = trimmed(continueRow).map((action) => action.label);
  expect(shown).toHaveLength(9);
  expect(shown.slice(-2)).toEqual(["Mark as watched", "Remove from Continue"]);
  expect(shown).not.toContain("Queue");
});
