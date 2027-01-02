import assert from "node:assert/strict";
import { test } from "node:test";

import { createCatalog, type Viewing } from "../src/server/catalog";
import { createContinue } from "../src/server/continue";
import { playbackMediaId } from "../src/server/progress";
import { openStore, type Store } from "../src/server/store";
import type { QueueEntry } from "../src/shared/protocol";
import type { HistoryItem } from "../src/shared/viewing";
import { present, standIn, bodyOf } from "./values.fixture";

const mediaId = `media:${"a".repeat(64)}`;
async function read(store: Store, query = ""): Promise<HistoryItem[]> {
  const catalog = createCatalog({
    radio: standIn<Parameters<typeof createCatalog>[0]["radio"]>({}),
    viewing: {
      store,
      continuing: createContinue({ store }),
      session: standIn<Viewing>({
        state: {
          activeProfile: { id: "household", name: "Household" },
          queue: [],
          currentEntryId: null,
        },
      }),
    },
  });
  const response = await catalog.handle(
    new Request(`http://couch.local/api/progress/history${query}`),
    false
  );
  assert.equal(response.status, 200);
  const { items } = await bodyOf<{ items: HistoryItem[] }>(response);
  return items;
}

async function history(
  source: string,
  kind?: QueueEntry["kind"],
  endless = false,
  images?: QueueEntry["images"]
) {
  const store = openStore(":memory:");
  store.saveProgress(
    "household",
    {
      mediaId,
      title: "Known film",
      position: 183,
      duration: 1000,
      watched: false,
      lastPlayedAt: 1,
    },
    {
      id: "entry",
      source,
      title: "Known film",
      kind,
      endless,
      thumbnail: "https://art.example/poster.png",
      images,
    }
  );
  try {
    const [first] = await read(store);
    return present(first);
  } finally {
    store.close();
  }
}

const urlOf = async (played: Promise<HistoryItem>) => {
  const { url } = await played;
  return url;
};

void test("history gives a cover in the sizes it was played with", async () => {
  const images = [600, 200].map((width) => ({
    url: `https://art.example/${width}.png`,
    width,
  }));
  const url = "web:https://www.raiplay.it/video/2026/09/episode.html";
  const sized = await history(url, undefined, false, images);
  assert.deepEqual(sized.images, images);
  const before = await history(url);
  assert.equal(before.thumbnail, "https://art.example/poster.png");
  assert.equal(before.images, undefined);
});

for (const url of [
  "https://streamingcommunityz.rip/it/watch/42?e=10",
  "https://www.youtube.com/watch?v=abcdefghijk",
  "https://www.raiplay.it/video/2026/09/episode.html",
  "https://artist.bandcamp.com/track/song",
  "https://soundcloud.com/arsiderprod/track",
  "https://www.twitch.tv/videos/12345",
  "https://animesaturn.ro/example-episode-2/",
  "https://www.animeunity.so/anime/12-one-piece/5987",
  "https://ww8.123moviesfree.net/season/example-season-1-123/?episode=2",
])
  void test(`history exposes only the public provider page: ${url}`, async () => {
    const item = await history(`web:${url}`);
    assert.equal(item.url, url);
    assert.equal(item.position, 183);
    assert.equal(item.mediaId, mediaId);
    assert.ok(!("source" in item));
  });

for (const source of [
  "https://media.example/movie.mp4?signature=PRIVATE",
  "web:https://cdn.streamingcommunityz.rip/movie.m3u8?token=PRIVATE",
  "web:https://streamingcommunityz.rip/it/watch/42?e=10&signature=PRIVATE",
  "web:https://www.youtube.com/watch?v=abcdefghijk&token=PRIVATE",
  "web:https://www.raiplay.it/video/2026/09/movie.html?token=PRIVATE",
  "web:https://artist.bandcamp.com/track/song?token=PRIVATE",
  "web:https://soundcloud.com/arsiderprod/track?secret_token=PRIVATE",
  "web:https://www.twitch.tv/videos/12345?token=PRIVATE",
  "web:https://ww8.123moviesfree.net/season/example-season-1-123/?episode=2&token=PRIVATE",
  "web:https://ww8.123moviesfree.net/hls/PRIVATE/master.m3u8",
  "web:https://animesaturn.ro/example-episode-2/?token=PRIVATE",
  "web:https://animesaturn.ro/wp-content/themes/animestream-child/player/?url=PRIVATE",
  "web:https://www.animeunity.so/anime/12-one-piece/5987?token=PRIVATE",
  "web:https://vixcloud.co/playlist/5987?token=PRIVATE",
  "web:https://user:password@www.youtube.com/watch?v=abcdefghijk",
  "web:https://www.youtube.com:444/watch?v=abcdefghijk",
  "web:https://www.youtube.com/watch?v=abcdefghijk#PRIVATE",
  "https://www.youtube.com/watch?v=abcdefghijk",
  "radio:station",
  "iptv:channel",
  "local-file",
])
  void test(`history does not expose private or unsupported source ${source.split("?")[0]}`, async () => {
    const item = await history(source);
    assert.equal(item.url, undefined);
    assert.ok(!("source" in item));
    assert.ok(!JSON.stringify(item).includes("PRIVATE"));
  });

void test("known public URL variations expose canonical provider identity", async () => {
  assert.equal(
    await urlOf(history("web:https://youtu.be/abcdefghijk")),
    "https://www.youtube.com/watch?v=abcdefghijk"
  );
  assert.equal(
    await urlOf(history("web:https://raiplay.it/video/2026/09/episode.json")),
    "https://www.raiplay.it/video/2026/09/episode.html"
  );
  assert.equal(
    await urlOf(
      history("web:https://www.animeunity.to/anime/12-one-piece/5987")
    ),
    "https://www.animeunity.so/anime/12-one-piece/5987"
  );
});

void test("live and radio history cannot expose a finite provider identity", async () => {
  const source = "web:https://www.youtube.com/watch?v=abcdefghijk";
  assert.equal(await urlOf(history(source, undefined, true)), undefined);
  assert.equal(await urlOf(history(source, "radio")), undefined);
});

void test("a half-watched film stays in Continue however much was finished since", async () => {
  const store = openStore(":memory:");
  const play = (
    link: string,
    position: number,
    watched: boolean,
    lastPlayedAt: number,
    profile = "household"
  ) => {
    const entry = {
      id: `entry-${lastPlayedAt}`,
      title: link,
      source: `web:${link}`,
    };
    store.saveProgress(
      profile,
      {
        mediaId: present(playbackMediaId(entry)),
        title: entry.title,
        position,
        duration: 1000,
        watched,
        lastPlayedAt,
      },
      entry
    );
  };
  const film = "https://www.raiplay.it/video/2026/09/film.html";
  const finished = "https://www.youtube.com/watch?v=finished001";
  const left = "https://www.youtube.com/watch?v=leftagain01";
  play(film, 183, false, 1);
  const shared = "https://www.raiplay.it/video/2026/09/shared.html";
  play(shared, 90, false, 4);
  play(shared, 0, true, 5, "guest");
  play(finished, 50, false, 2);
  play(left, 60, false, 3);
  for (let song = 0; song < 45; song++)
    play(`https://artist.bandcamp.com/track/song-${song}`, 0, true, 10 + song);
  play(`${finished}&si=share`, 0, true, 60);
  play(`${left}&si=share`, 70, false, 61);
  try {
    const items = await read(store, "?unfinished");
    assert.deepEqual(
      items.map((item: HistoryItem) => [item.url, item.position]),
      [
        [left, 70],
        [film, 183],
      ]
    );
    const { length: count } = await read(store);
    assert.equal(count, 40);
  } finally {
    store.close();
  }
});

void test("a search finds everything ever played, by its title or by whom it is, however long ago", async () => {
  const store = openStore(":memory:");
  const plays = 1250;
  for (let index = 0; index < plays; index++)
    store.saveProgress(
      "household",
      {
        mediaId: `media:${String(index).padStart(64, "0")}`,
        title: index ? `Mix ${index}` : "Maria También",
        position: 0,
        duration: 200,
        watched: false,
        lastPlayedAt: index + 1,
      },
      {
        id: `entry-${index}`,
        source: `web:https://soundcloud.com/a/${index}`,
        title: "Any",
        ...(index
          ? {}
          : {
              creator: {
                title: "Khruangbin",
                url: "https://soundcloud.com/khruangbin",
              },
            }),
      }
    );
  try {
    const titles = async (query: string) => {
      const all = await read(store, `?q=${encodeURIComponent(query)}`);
      return all.map(({ title }) => title);
    };
    assert.deepEqual(await titles("maria tambien"), ["Maria También"]);
    assert.deepEqual(await titles("khruang"), ["Maria También"]);
    assert.deepEqual(await titles("kruangbin"), ["Maria También"]);
    for (const number of [499, 500, plays - 1]) {
      const [best] = await titles(`mix ${number}`);
      assert.equal(best, `Mix ${number}`);
    }
    assert.deepEqual(await titles("blender"), []);
  } finally {
    store.close();
  }
});

void test("an old play is found behind many newer ones that are called nearly so", async () => {
  const store = openStore(":memory:");
  const plays = [
    "Heat",
    ...Array.from({ length: 60 }, (_, index) => `Heart song ${index}`),
  ];
  for (const [index, title] of plays.entries())
    store.saveProgress(
      "household",
      {
        mediaId: `media:${String(index).padStart(64, "0")}`,
        title,
        position: 0,
        duration: 200,
        watched: false,
        lastPlayedAt: index + 1,
      },
      {
        id: `entry-${index}`,
        source: `web:https://soundcloud.com/a/${index}`,
        title,
      }
    );
  try {
    const found = await read(store, "?limit=50&q=heat");
    assert.equal(found[0]?.title, "Heat");
    assert.equal(found.length, 50);
  } finally {
    store.close();
  }
});

void test("Continue holds what is watched again, not what was skipped in its first minute", async () => {
  const store = openStore(":memory:");
  const play = (
    name: string,
    position: number,
    watched: boolean,
    lastPlayedAt: number
  ) => {
    const entry = {
      id: name,
      title: name,
      source: `web:https://soundcloud.com/artist/${name}`,
    };
    const playedId = present(playbackMediaId(entry));
    const item = {
      mediaId: playedId,
      title: name,
      position,
      duration: 4000,
      watched,
      lastPlayedAt,
    };
    store.saveProgress("household", item, entry);
  };
  const titles = async () => {
    const all = await read(store, "?unfinished");
    return all.map((item: HistoryItem) => [item.title, item.watched]);
  };
  try {
    play("film", 0, true, 1);
    play("skipped", 59, false, 2);
    assert.deepEqual(await titles(), []);
    play("film", 2400, false, 3);
    assert.deepEqual(await titles(), [["film", false]]);
    play("film", 0, true, 4);
    assert.deepEqual(await titles(), []);
  } finally {
    store.close();
  }
});
