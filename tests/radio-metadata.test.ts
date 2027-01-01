import { afterEach, expect, setSystemTime, test } from "bun:test";

import { RateLimited, type LiveStatus } from "@avoid.quest/sources";

import { createRadioMetadata } from "../src/server/radio-metadata";
import { present } from "./values.fixture";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const MINUTE = 60_000;
const show = (title: string, more: Partial<LiveStatus> = {}): LiveStatus => ({
  title,
  isLive: true,
  sampledAt: NOW,
  expiresAt: NOW + 10 * MINUTE,
  ...more,
});

function station(...answers: (LiveStatus | null | Error)[]) {
  setSystemTime(NOW);
  let reads = 0;
  const metadata = createRadioMetadata(() =>
    Promise.try(() => {
      const answer = answers[reads++] ?? null;
      if (answer instanceof Error) throw answer;
      return answer;
    })
  );
  return {
    expire: metadata.expire,
    get: () => metadata.get("nts-1"),
    reads: () => reads,
  };
}

afterEach(() => {
  setSystemTime();
});

test("everybody who asks at once shares one read, and the next one is new", async () => {
  const { get, reads } = station(show("First"), show("Second"));
  const [one, other] = await Promise.all([get(), get()]);
  expect(one).toBe(other);
  expect(one.programme?.title).toBe("First");
  const { programme } = await get();
  expect(programme?.title).toBe("Second");
  expect(reads()).toBe(2);
});

test("a station that is off air has its coming shows and no programme", async () => {
  const { get } = station(
    show("Station name", {
      isLive: false,
      expiresAt: NOW + 5 * MINUTE,
      programmes: [
        { title: "Over", start: NOW - 60 * MINUTE, end: NOW },
        { title: "Next", start: NOW + 5 * MINUTE, end: NOW + 60 * MINUTE },
        {
          title: "In two days",
          start: NOW + 48 * 60 * MINUTE,
          end: NOW + 49 * 60 * MINUTE,
        },
        { title: "Some time" },
      ],
    })
  );
  const { programme, programmes, retryAt } = await get();
  expect(programme).toBeNull();
  expect(programmes.map(({ title }) => title)).toEqual(["Next"]);
  expect(retryAt).toBe(NOW + 5 * MINUTE);
});

test("a show stays while reads fail, until it ends, and a broken station is asked once a minute", async () => {
  const offline = new Error("offline");
  const { get, reads } = station(
    show("Long", { endsAt: NOW + 30 * MINUTE }),
    offline,
    offline
  );
  await get();
  setSystemTime(NOW + 29.5 * MINUTE);
  for (let i = 0; i < 2; i++) {
    const kept = await get();
    expect(kept.programme).toMatchObject({
      title: "Long",
      expiresAt: NOW + 30 * MINUTE,
    });
    expect(kept.retryAt).toBe(NOW + 30 * MINUTE);
  }
  setSystemTime(NOW + 30 * MINUTE);
  expect(await get()).toEqual({
    programme: null,
    programmes: [],
    retryAt: NOW + 30.5 * MINUTE,
  });
  expect(reads()).toBe(2);
  setSystemTime(NOW + 30.5 * MINUTE);
  await get();
  expect(reads()).toBe(3);
});

test("waits as long as a busy station asks, and asks at once when the network is back", async () => {
  const busy = new RateLimited({ message: "busy", retryAfterMs: 5 * MINUTE });
  const { expire, get, reads } = station(busy, show("Back"));
  const { retryAt } = await get();
  expect(retryAt).toBe(NOW + 5 * MINUTE);
  setSystemTime(NOW + 4 * MINUTE);
  await get();
  expect(reads()).toBe(1);
  expire();
  const { programme } = await get();
  expect(programme?.title).toBe("Back");
});

test("a show and the ones after it have their picture in every size, when there are several", async () => {
  const images = [
    { url: "https://media.ntslive.co.uk/1600.jpg", width: 1600 },
    { url: "https://media.ntslive.co.uk/400.jpg", width: 400 },
  ];
  const next = {
    title: "Next",
    start: NOW + 5 * MINUTE,
    end: NOW + 60 * MINUTE,
  };
  const { get } = station(
    show("First", { images, programmes: [{ ...next, images }] }),
    show("Second", { images: images.slice(0, 1) })
  );
  const first = await get();
  expect(first.programme).toMatchObject({
    artworkUrl: present(images[0]).url,
    images,
  });
  expect(first.programmes[0]).toMatchObject({
    artworkUrl: present(images[0]).url,
    images,
  });
  const { programme } = await get();
  expect(programme).not.toHaveProperty("images");
});
