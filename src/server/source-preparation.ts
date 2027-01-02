import { constVoid } from "effect/Function";

import { present } from "../shared/present";
import type { AudioSelection } from "../shared/protocol";
import { boundedBytes, GuideError } from "./iptv-feeds";
import { publicFetch, stripCrossOriginHeaders } from "./public-network";
import { createTurns } from "./turns";

export type SelectedChannels = { picture: boolean; sound: boolean };
export type AudioManifest = { url: string; text: string };
type Media = {
  audioSelection?: AudioSelection;
  source: string;
  audioSource?: string;
  audioManifest?: AudioManifest;
  hlsSelection?: { video: string; audio: string };
  credentialOrigin?: string;
  publicNetwork?: boolean;
  headers?: Record<string, string>;
  hls?: boolean;
  audioOnly?: boolean;
  mpegts?: boolean;
};
export type AudioSelectionContext = {
  audioSelection?: AudioSelection;
  audioTrack?: number;
  audioLanguage?: string;
};
type AudioInput = {
  source: string;
  hls: boolean;
  audioManifest?: AudioManifest;
  audioSelection?: NonNullable<AudioSelectionContext["audioSelection"]>;
  audioStream?: number;
  pictureStart?: number;
};
export const playlistLimit = 128 * 1024 * 1024;
const playlistLines = 1_000_000;
const playlistLine = 64 * 1024;
export const playlistTurn = createTurns();
export async function playlistText(
  response: Response,
  signal: AbortSignal
): Promise<string> {
  const { buffer } = await boundedBytes(response, playlistLimit, signal);
  const bytes = Buffer.from(buffer);
  await playlistTurn();
  let lines = 0;
  for (let start = 0; start < bytes.length; lines++) {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline;
    if (lines >= playlistLines || end - start > playlistLine)
      throw new GuideError("This is too big for Couch.", 413);
    start = end + 1;
  }
  await playlistTurn();
  return new TextDecoder().decode(bytes);
}
type Playlist = { url: string; lines: string[] };
type Read = (
  url: string,
  headers: Record<string, string>,
  publicNetwork: boolean
) => Promise<Response>;
type ManifestReads = Map<string, Promise<Playlist | null>> & { read?: Read };

export const coreRelay = (url: string) => {
  const parsed = URL.parse(url);
  return (
    parsed?.protocol === "http:" &&
    ["127.0.0.1", "[::1]"].includes(parsed.hostname) &&
    parsed.pathname.startsWith("/api/relay/")
  );
};

// oxlint-disable-next-line complexity -- one read: each step depends on what the one before it answered
async function playlist(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  publicNetwork = false,
  reads?: ManifestReads,
  source?: Read
): Promise<Playlist | null> {
  if (reads) {
    const key = JSON.stringify([
      url,
      publicNetwork,
      Object.entries(headers).toSorted(([a], [b]) => (a < b ? -1 : 1)),
    ]);
    let read = reads.get(key);
    if (!read) {
      read = playlist(
        url,
        headers,
        signal,
        publicNetwork,
        undefined,
        reads.read
      );
      reads.set(key, read);
    }
    return read;
  }
  const reading = AbortSignal.any([
    signal,
    AbortSignal.timeout(coreRelay(url) ? 30_000 : 5000),
  ]);
  reading.throwIfAborted();
  const response = await (
    source
      ? source(url, headers, publicNetwork)
      : (publicNetwork ? publicFetch : fetch)(url, { headers, signal: reading })
  ).catch(() => {
    reading.throwIfAborted();
    return null;
  });
  const type =
    response?.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  const advertised =
    /mpegurl/iu.test(type) ||
    /\.m3u8$/iu.test(new URL(response?.url || url).pathname);
  if (
    !response?.ok ||
    (!advertised &&
      // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and other kinds of content would pass
      (!/^(?:application\/octet-stream|text\/plain)?$/i.test(type) ||
        Number(response.headers.get("content-length")) > playlistLimit))
  ) {
    await response?.body?.cancel().catch(constVoid);
    return null;
  }
  let prefix = "";
  const body = response.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        prefix += Buffer.from(chunk.subarray(0, 8 - prefix.length)).toString(
          "latin1"
        );
        if (
          !"#EXTM3U\n".startsWith(prefix) &&
          !"#EXTM3U\r".startsWith(prefix)
        ) {
          controller.terminate();
          return;
        }
        controller.enqueue(chunk);
      },
    }),
    { signal: reading }
  );
  const text = await playlistText(
    new Response(body, { headers: response.headers }),
    reading
  );
  if (!/^#EXTM3U\r?\n/u.test(text)) return null;
  return {
    url: response.url || url,
    lines: text.split(/\r?\n/u).map((line) => line.trim()),
  };
}

const attribute = (line: string, name: string) =>
  new RegExp(`(?:[:,])${name}=(?:"([^"]*)"|([^,]*))`, "u")
    .exec(line)
    ?.slice(1)
    .find((value) => value !== undefined);
const audioCodec = (codec: string) =>
  // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and other codecs would pass
  /^(?:mp4a(?:\.|$)|ac-3$|ec-3$|opus$|flac$|vorbis$)/i.test(codec.trim());
const reference = (uri: string, base: string) => {
  const url = new URL(uri, base);
  if (!/^https?:$/u.test(url.protocol) || url.username || url.password)
    throw new Error("This playlist contains an unsupported destination.");
  return url.href;
};

function pictureStart(lines: string[]) {
  const target = Number(
    /^#EXT-X-TARGETDURATION:(?<seconds>\d+)$/u.exec(
      lines.find((line) => line.startsWith("#EXT-X-TARGETDURATION:")) ?? ""
    )?.[1]
  );
  const control = lines.find((line) =>
    line.startsWith("#EXT-X-SERVER-CONTROL:")
  );
  const latency =
    Number(control && attribute(control, "HOLD-BACK")) || 3 * target;
  const durations = lines
    .filter((line) => line.startsWith("#EXTINF:"))
    .map((line) => Number.parseFloat(line.slice(8)));
  if (!(latency > 0) || durations.some((duration) => !(duration > 0)))
    return undefined;
  let count = 0;
  for (
    let covered = 0;
    covered < latency && count < durations.length - 1;
    count++
  )
    covered += present(durations.at(-1 - count), "The length of a part");
  return count || undefined;
}

export async function pictureStartOf(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  publicNetwork: boolean
) {
  const media = await playlist(url, headers, signal, publicNetwork);
  return media ? pictureStart(media.lines) : undefined;
}

type Variant = { info: string; uri: string };
const variantsIn = (lines: string[]): Variant[] =>
  lines.flatMap((info, index) => {
    const uri = lines[index + 1];
    return info.startsWith("#EXT-X-STREAM-INF:") && uri && !uri.startsWith("#")
      ? [{ info, uri }]
      : [];
  });
const matchesLanguage = (line: string, wanted = "") =>
  !!wanted &&
  (attribute(line, "LANGUAGE") ?? "")
    .toLowerCase()
    .startsWith(wanted.toLowerCase().slice(0, 2));
const inGroup = (audioLines: string[], group: string) =>
  audioLines.filter((line) => attribute(line, "GROUP-ID") === group);

function withoutVariants(
  url: string,
  media: Playlist | null,
  audioStream: number,
  selection?: AudioSelectionContext
): AudioInput {
  return {
    source: url,
    hls: !!media,
    ...(media ? { pictureStart: pictureStart(media.lines) } : {}),
    ...(selection
      ? {
          audioStream: media ? 0 : audioStream,
          audioSelection: selection.audioSelection,
        }
      : {}),
  };
}

const askedIndex = (selection?: AudioSelectionContext) =>
  selection?.audioSelection?.index ?? selection?.audioTrack;
function askedStream(selection?: AudioSelectionContext) {
  const index = askedIndex(selection);
  return index !== undefined && Number.isInteger(index) && index >= 0
    ? index
    : 0;
}

function chosenAudio(
  available: string[],
  groups: string[],
  selection?: AudioSelectionContext
) {
  const selectedIndex = askedIndex(selection);
  const selected = selection?.audioSelection;
  const identity =
    selected &&
    (available.find(
      (line) =>
        !!selected.label &&
        attribute(line, "NAME") === selected.label &&
        (!selected.language || matchesLanguage(line, selected.language))
    ) ??
      available.find((line) => matchesLanguage(line, selected.language)));
  const preferred =
    selectedIndex === undefined
      ? available.find((line) =>
          matchesLanguage(line, selection?.audioLanguage)
        )
      : undefined;
  const group = attribute(identity ?? preferred ?? "", "GROUP-ID") ?? groups[0];
  const choices = available.filter(
    (line) => !group || attribute(line, "GROUP-ID") === group
  );
  const explicit =
    identity ??
    (selectedIndex !== undefined ? choices[selectedIndex] : undefined);
  const audio =
    explicit ??
    choices.find((line) => matchesLanguage(line, selection?.audioLanguage)) ??
    choices.find((line) => attribute(line, "DEFAULT") === "YES") ??
    choices.find((line) => attribute(line, "AUTOSELECT") === "YES") ??
    choices[0];
  const audioSelection = audio
    ? {
        index: choices.indexOf(audio),
        label: attribute(audio, "NAME") ?? "Audio",
        language: attribute(audio, "LANGUAGE") ?? "",
      }
    : selected;
  return { audio, audioSelection, choices, group };
}

function soundOnly(
  master: Playlist,
  variants: Variant[],
  audioLines: string[],
  groups: string[],
  renditions: string[]
): AudioManifest | undefined {
  if (
    !groups.length ||
    /#EXT-X-(?:DEFINE|CONTENT-STEERING):|\{\$/u.test(master.lines.join("\n"))
  )
    return undefined;
  const streams: string[] = [];
  for (const group of groups) {
    const choices = inGroup(audioLines, group);
    for (const choice of choices)
      reference(
        present(attribute(choice, "URI"), "The address of a sound"),
        master.url
      );
    const variant = present(
      variants.find((one) => attribute(one.info, "AUDIO") === group),
      "The stream of a sound"
    );
    const bandwidth = attribute(variant.info, "BANDWIDTH");
    if (!bandwidth || !/^\d+$/u.test(bandwidth)) return undefined;
    const codecs = attribute(variant.info, "CODECS")
      ?.split(",")
      .filter(audioCodec)
      .join(",");
    const main = present(
      choices.find((line) => attribute(line, "DEFAULT") === "YES") ??
        choices[0],
      "A sound of this group"
    );
    streams.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth}${codecs ? `,CODECS="${codecs}"` : ""},AUDIO="${group}"`,
      present(attribute(main, "URI"), "The address of a sound")
    );
  }
  const globals = master.lines.filter((line) =>
    /^#EXT-X-(?:VERSION:|INDEPENDENT-SEGMENTS$|SESSION-KEY:)/u.test(line)
  );
  return {
    url: master.url,
    text: ["#EXTM3U", ...globals, ...renditions, ...streams, ""].join("\n"),
  };
}

const bandwidthOf = ({ info }: Variant) =>
  Number(attribute(info, "BANDWIDTH") ?? Infinity);
const smallestOf = (variants: Variant[]) =>
  variants.toSorted((a, b) => bandwidthOf(a) - bandwidthOf(b))[0];
const onlySound = (variants: Variant[]) =>
  variants.find(({ info }) => {
    const codecs = attribute(info, "CODECS")?.split(",");
    return codecs?.length && codecs.every(audioCodec);
  });

function inBandStream(
  choices: string[],
  audio: string | undefined,
  audioStream: number
) {
  const inBand = choices.filter((line) => !attribute(line, "URI"));
  return audio ? Math.max(0, inBand.indexOf(audio)) : audioStream;
}

function selectAudio(
  url: string,
  master: Playlist | null,
  smallestFallback: boolean,
  selection?: AudioSelectionContext
): AudioInput {
  const audioStream = askedStream(selection);
  if (!master?.lines.some((line) => line.startsWith("#EXT-X-STREAM-INF:")))
    return withoutVariants(url, master, audioStream, selection);
  const variants = variantsIn(master.lines);
  const audioLines = master.lines.filter(
    (line) =>
      line.startsWith("#EXT-X-MEDIA:") && attribute(line, "TYPE") === "AUDIO"
  );
  const groups = [
    ...new Set(variants.flatMap(({ info }) => attribute(info, "AUDIO") || [])),
  ];
  const available = audioLines.filter(
    (line) =>
      !groups.length || groups.includes(attribute(line, "GROUP-ID") ?? "")
  );
  const renditions = available.filter((line) => attribute(line, "URI"));
  const { audio, audioSelection, choices, group } = chosenAudio(
    available,
    groups,
    selection
  );
  const whole = {
    source: url,
    hls: true,
    ...(selection ? { audioSelection } : {}),
  };
  if (
    !smallestFallback &&
    renditions.length &&
    groups.some((audioGroup) => {
      const sounds = inGroup(audioLines, audioGroup);
      return !sounds.length || sounds.some((line) => !attribute(line, "URI"));
    })
  )
    return whole;
  if (!smallestFallback && renditions.length > 1) {
    const audioManifest = soundOnly(
      master,
      variants,
      audioLines,
      groups,
      renditions
    );
    return audioManifest ? { ...whole, audioManifest } : whole;
  }
  const usable = variants.filter(
    (variant) => !group || attribute(variant.info, "AUDIO") === group
  );
  const rendition = audio && attribute(audio, "URI");
  const uri =
    rendition ||
    onlySound(usable)?.uri ||
    (smallestFallback ? smallestOf(usable)?.uri : undefined);
  return {
    source: uri ? reference(uri, master.url) : url,
    hls: true,
    ...(selection
      ? {
          audioStream: rendition
            ? 0
            : inBandStream(choices, audio, audioStream),
          audioSelection,
        }
      : {}),
  };
}

export async function audioInput(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  publicNetwork = false,
  smallestFallback = true,
  reads?: ManifestReads,
  selection?: AudioSelectionContext
): Promise<AudioInput> {
  const master = await playlist(url, headers, signal, publicNetwork, reads);
  return selectAudio(url, master, smallestFallback, selection);
}

type ClassificationContext = Pick<
  Media,
  | "headers"
  | "publicNetwork"
  | "credentialOrigin"
  | "audioManifest"
  | "audioSelection"
>;
type Inspected = (master: Playlist, media: Playlist) => void;
async function liveHls(
  url: string,
  signal: AbortSignal,
  reads?: ManifestReads,
  context: ClassificationContext = {},
  inspected?: Inspected
) {
  signal.throwIfAborted();
  const read = (source: string) => {
    const headers = new Headers(context.headers);
    if (
      new URL(source).origin !== new URL(context.credentialOrigin ?? url).origin
    )
      stripCrossOriginHeaders(headers);
    return playlist(
      source,
      Object.fromEntries(headers),
      signal,
      context.publicNetwork,
      reads
    );
  };
  let media = context.audioManifest
    ? {
        url: context.audioManifest.url,
        lines: context.audioManifest.text
          .split(/\r?\n/u)
          .map((line) => line.trim()),
      }
    : await read(url);
  const master = media;
  const variant =
    master && (context.audioManifest || context.audioSelection)
      ? selectAudio(master.url, master, true, context).source
      : master?.lines.find(
          (_line, index, lines) =>
            index > 0 &&
            present(lines[index - 1], "The line before").startsWith(
              "#EXT-X-STREAM-INF:"
            )
        );
  if (master && variant && variant !== master.url)
    media = await read(reference(variant, master.url));
  if (master && media) inspected?.(master, media);
  return (
    !!media?.lines.some((line) => line.startsWith("#EXTINF:")) &&
    !media.lines.some((line) => line.startsWith("#EXT-X-ENDLIST"))
  );
}

export async function prepareSource<T extends Media>(
  media: T,
  output: SelectedChannels,
  signal: AbortSignal,
  reads?: ManifestReads,
  selection?: AudioSelectionContext
): Promise<T & Media> {
  signal.throwIfAborted();
  if (output.picture || !output.sound)
    return output.sound
      ? media
      : media.hlsSelection
        ? {
            ...media,
            source: media.hlsSelection.video,
            audioSource: undefined,
            hlsSelection: undefined,
          }
        : { ...media, audioSource: undefined };
  const separate = media.audioSource ?? media.hlsSelection?.audio;
  if (separate) {
    const credentialOrigin = media.credentialOrigin ?? media.source;
    let hls = !!media.hlsSelection || /\.m3u8(?:[?#]|$)/iu.test(separate);
    if (
      !hls &&
      media.hls &&
      /^https?:/u.test(separate) &&
      !/\.[^/]+$/u.test(new URL(separate).pathname)
    ) {
      const headers = new Headers(media.headers);
      if (new URL(separate).origin !== new URL(credentialOrigin).origin)
        stripCrossOriginHeaders(headers);
      hls = !!(await playlist(
        separate,
        Object.fromEntries(headers),
        signal,
        media.publicNetwork,
        reads
      ));
      signal.throwIfAborted();
    }
    return {
      ...media,
      credentialOrigin,
      source: separate,
      audioSource: undefined,
      hlsSelection: undefined,
      mpegts: undefined,
      hls: hls || undefined,
    };
  }
  if (!/^https?:/u.test(media.source)) return media;
  const { audioStream: _audioStream, ...audio } = await audioInput(
    media.source,
    media.headers ?? {},
    signal,
    media.publicNetwork,
    false,
    reads,
    selection
  );
  signal.throwIfAborted();
  return {
    ...media,
    credentialOrigin: media.credentialOrigin ?? media.source,
    ...audio,
    hls: media.hls || audio.hls,
  };
}

export function createSourcePreparation(signal: AbortSignal, read?: Read) {
  const reads: ManifestReads = Object.assign(
    new Map<string, Promise<Playlist | null>>(),
    { read }
  );
  return {
    select: <T extends Media>(
      media: T,
      output: SelectedChannels,
      selection?: AudioSelectionContext
    ) => prepareSource(media, output, signal, reads, selection),
    live: (
      url: string,
      context?: ClassificationContext,
      inspected?: Inspected
    ) => liveHls(url, signal, reads, context, inspected),
  };
}
