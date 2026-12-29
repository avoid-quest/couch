import { DatabaseSync } from "node:sqlite";
import type { ServerMessage } from "../src/shared/protocol";
import { liveFixture } from "./live-input.fixture";

export async function until(predicate: () => boolean) {
  const deadline = Date.now() + 15_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Expected state was not published.");
    await new Promise((resolve) => setTimeout(resolve, 10));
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
    JSON.stringify(station),
  );
  db.close();
  return id;
};

// Someone hears a film on the TV and adds a speaker. The TV's own sound goes on until the group is heard, a second later:
// told to follow it before, the TV would be silent for that long. Back alone, it is in step already and only opens its sound.
export const joined = async (
  f: Awaited<ReturnType<typeof liveFixture>>,
  {
    loadsForMs = 0,
    speed = 1,
    addedBy = "receiver" as "receiver" | "tv",
    picture = false,
    source = `${f.hub.origin}/api/health`,
    station = false,
  } = {},
) => {
  const tv = await f.connect(2, "&video=1&audio=1");
  await f.speaker(1);
  await f.speaker(2);
  const item = { playNow: true, deviceId: tv.id };
  await f.receiver.command(
    station
      ? { type: "enqueueRadio", entryId: "station", stationId: addStation(f), ...item }
      : { type: "enqueue", entry: { id: "film", title: "Film", source }, ...item },
  );
  await until(() => !!tv.load());
  const { playbackId } = tv.load()!;
  tv.report({ playbackId, status: "loading", position: 10 });
  await new Promise((resolve) => setTimeout(resolve, loadsForMs));
  const played = performance.now();
  tv.report({ playbackId, position: 10, duration: 100, seekable: true });
  await until(() => f.receiver.state.player.status === "playing");
  if (speed !== 1) {
    await f.receiver.command({ type: "speed", playbackId, speed });
    tv.report({ playbackId, position: 10, duration: 100, seekable: true, speed });
    await until(() => f.receiver.state.player.speed === speed);
  }
  const told = (from: number) =>
    tv.messages.slice(from).flatMap((m) => (m.type === "player" ? [m.command] : []));
  const from = tv.messages.length;
  const adding = addedBy === "tv" ? tv : f.receiver;
  await adding.command({
    type: "output",
    deviceId: f.receiver.id,
    level: 50,
    ...(picture ? { picture } : {}),
  });
  await until(() => !!f.receiver.state.playbacks?.some((p) => p.mode === "relaxed"));
  return { tv, playbackId, told, from, played };
};

// The speaker never loaded the film itself. It hears the group, which plays on for it until its sound is interrupted anyway.
export const loadsSince = (client: { messages: ServerMessage[] }, from: number) =>
  client.messages.slice(from).filter(
    // The picture that a screen of the group shows is muted.
    ({ type, ...message }) =>
      type === "player" &&
      "command" in message &&
      message.command.type === "load" &&
      message.command.output?.sound,
  ).length;
