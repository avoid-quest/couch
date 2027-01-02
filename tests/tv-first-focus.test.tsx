import "./dom.fixture";
import { expect, test } from "bun:test";

import { doing, draw } from "./drawn.fixture";

sessionStorage.setItem("couch.tv-presentation", "1");
Reflect.set(globalThis, "COUCH_TV_OVERRIDE", true);
const { DetailFocusRestoration } =
  await import("../src/client/detail-navigation");
const { applyTvNavigation } = await import("../src/client/navigation");

function Album({ isReady }: { isReady: boolean }) {
  return (
    <>
      <section data-page="Collection">
        <button
          type="button"
          data-page-first={isReady || undefined}
          disabled={!isReady}
        >
          Play all
        </button>
        <button type="button" data-page-first>
          First song
        </button>
      </section>
      <DetailFocusRestoration />
    </>
  );
}
const open = () => draw(<Album isReady={false} />, {}, "/collection");
const focused = () => document.activeElement?.textContent;

test("an album on a TV gives the focus to Play all once it can be pressed", async () => {
  await using page = await open();
  expect(focused()).toBe("First song");
  await page.change({ part: <Album isReady /> });
  expect(focused()).toBe("Play all");
});

test("who has pressed a key on a TV keeps the focus where it is", async () => {
  await using page = await open();
  await doing(() => dispatchEvent(new KeyboardEvent("keydown")));
  await page.change({ part: <Album isReady /> });
  expect(focused()).toBe("First song");
});

test("OK from the phone's remote keeps the focus on the song it started", async () => {
  await using page = await open();
  await doing(() => applyTvNavigation("select"));
  await page.change({ part: <Album isReady /> });
  expect(focused()).toBe("First song");
});
