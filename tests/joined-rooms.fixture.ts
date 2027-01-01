import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import { liveFixture } from "./live-input.fixture";
import { present } from "./values.fixture";
import type { WholeMessage } from "./whole-state.fixture";

export async function until(predicate: () => boolean) {
  const deadline = Date.now() + 15_000;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected state was not published.");
    await sleep(10);
  }
}

export const addStation = (f: Awaited<ReturnType<typeof liveFixture>>) => {
  const id = "4a80fd10-0064-8227-ab1c-34521192ed92";
  const station = {
    id,
    name: "Station",
    url: `${f.hub.origin}/api/health`,
    homepage: null,
    countryCode: "",
    codec: "MP3",
    bitrate: 128,
  };
  const db = new DatabaseSync(f.databasePath);
  db.prepare("INSERT INTO radio_playlist_stations VALUES (?, ?, ?, ?)").run(
    id,
    "test",
    0,
    JSON.stringify(station)
  );
  db.close();
  return id;
};

export const joined = async (
  f: Awaited<ReturnType<typeof liveFixture>>,
  {
    loadsForMs = 0,
    speed = 1,
    addedBy = "receiver",
    picture = false,
    source = `${f.hub.origin}/api/health`,
    station = false,
  }: {
    loadsForMs?: number;
    speed?: number;
    addedBy?: "receiver" | "tv";
    picture?: boolean;
    source?: string;
    station?: boolean;
  } = {}
) => {
  const tv = await f.connect(2, "&video=1&audio=1");
  await f.speaker(1);
  await f.speaker(2);
  const item = { playNow: true, deviceId: tv.id };
  await f.receiver.command(
    station
      ? {
          type: "enqueueRadio",
          entryId: "station",
          stationId: addStation(f),
          ...item,
        }
      : {
          type: "enqueue",
          entry: { id: "film", title: "Film", source },
          ...item,
        }
  );
  await until(() => !!tv.load());
  const { playbackId } = present(tv.load());
  tv.report({ playbackId, status: "loading", position: 10 });
  await sleep(loadsForMs);
  const played = performance.now();
  tv.report({ playbackId, position: 10, duration: 100, seekable: true });
  await until(() => f.receiver.state.player.status === "playing");
  if (speed !== 1) {
    await f.receiver.command({ type: "speed", playbackId, speed });
    tv.report({
      playbackId,
      position: 10,
      duration: 100,
      seekable: true,
      speed,
    });
    await until(() => f.receiver.state.player.speed === speed);
  }
  const told = (from: number) =>
    tv.messages
      .slice(from)
      .flatMap((m) => (m.type === "player" ? [m.command] : []));
  const from = tv.messages.length;
  const adding = addedBy === "tv" ? tv : f.receiver;
  await adding.command({
    type: "output",
    deviceId: f.receiver.id,
    level: 50,
    ...(picture ? { picture } : {}),
  });
  await until(
    () => !!f.receiver.state.playbacks?.some((p) => p.mode === "relaxed")
  );
  return { tv, playbackId, told, from, played };
};

export const loadsSince = (
  client: { messages: WholeMessage[] },
  from: number
) =>
  client.messages
    .slice(from)
    .filter(
      ({ type, ...message }) =>
        type === "player" &&
        "command" in message &&
        message.command.type === "load" &&
        message.command.output?.sound
    ).length;
