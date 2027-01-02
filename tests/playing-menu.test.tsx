import "./dom.fixture";
import { expect, test } from "bun:test";

import { PlayingMenu } from "../src/client/sections/now/PlayingMenu";
import { NoticeAlone, useLine } from "../src/client/sections/shell/NoticeLine";
import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import type { QueueEntry } from "../src/shared/protocol";
import { pageWidth, draw, find, network, press, until } from "./drawn.fixture";

const song = (id: string): QueueEntry => ({
  id,
  title: id,
  source: `web:https://e.com/${id}`,
});
const Notices = () => <NoticeAlone line={useLine()} at="top" />;

test("Try again saves the song that was pressed, also once the next one plays", async () => {
  await loadDeviceId();
  pageWidth(390);
  let saves = 0;
  using web = network({
    "POST /api/for-later": () => {
      if (++saves === 1) throw new TypeError("Load failed");
      return { item: { id: "saved", title: "Pelota" }, isNew: true };
    },
  });
  await using page = await draw(
    <>
      <PlayingMenu infoShown={false} onInfo={() => {}} />
      <Notices />
    </>,
    {
      gate: {
        state: {
          playback: "p",
          outputs: [{ deviceId: deviceId(), picture: true, sound: true }],
          playbacks: [],
        },
      },
      shell: { current: song("Pelota") },
    }
  );
  await press(await find("button", "Options for Pelota"));
  await press(await find("menuitem", "Save"));
  await find("alert", "Couldn't save");
  await page.change({ shell: { current: song("Shida") } });
  await press(await find("button", "Try again"));
  await until(() => saves === 2);
  const pelota = { reference: { kind: "queue", id: "Pelota" } };
  expect(web.sent("POST /api/for-later")).toEqual([pelota, pelota]);
});
