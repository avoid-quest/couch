import { Predicate } from "effect";

import { oneOf } from "../shared/one-of";
import type { PlaylistSource } from "../shared/playlists";
import { StatusError } from "./messages";

export class PlaylistError extends StatusError {
  override name = "PlaylistError";
}

export const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,80}$/u.test(value);
export const isSourceProvider = oneOf([
  "youtube",
  "raiplay",
  "bandcamp",
  "soundcloud",
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
]);
export const isLoadMode = oneOf(["append", "next", "replace", "play"]);

export function playlistName(value: unknown) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/u.test(value))
    throw new PlaylistError("Use a name with 1 to 80 characters.");
  const name = value.trim().normalize("NFC");
  if (!name || name.length > 80)
    throw new PlaylistError("Use a name with 1 to 80 characters.");
  return name;
}

export async function body(request: Request) {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new PlaylistError("Send a JSON object.");
  if (Number(request.headers.get("Content-Length")) > 8192)
    throw new PlaylistError("The playlist command is too large.", 413);
  const text = await request.text().catch(() => {
    throw new PlaylistError("Couldn't read the playlist command.");
  });
  if (text.length > 8192)
    throw new PlaylistError("The playlist command is too large.", 413);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PlaylistError("Invalid JSON body.");
  }
  if (!Predicate.isObject(value))
    throw new PlaylistError("Send a JSON object.");
  return value;
}

export function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new PlaylistError("Invalid playlist command.");
}

export function playlistSource(value: unknown): PlaylistSource {
  if (
    !Predicate.isObject(value) ||
    !isSourceProvider(value.provider) ||
    typeof value.url !== "string" ||
    !value.url ||
    value.url.length > 2048
  ) {
    throw new PlaylistError(
      "Choose a YouTube playlist, RaiPlay programme, StreamingCommunity film or series, 123MoviesFree film or season, AnimeSaturn or AnimeUnity anime, Bandcamp album, or SoundCloud set or profile to save."
    );
  }
  fields(value, ["provider", "url"]);
  return {
    provider: value.provider,
    url: value.url,
  };
}
