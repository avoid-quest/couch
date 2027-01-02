import { createHmac, hash, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import {
  fetchWithValidatedRedirectResult,
  parseHlsManifest,
} from "@avoid.quest/sources";
import { constVoid } from "effect/Function";

import { serve, type Listener } from "./http";
import { GuideError } from "./iptv-feeds";
import {
  logMediaDiagnostic,
  mediaAddress,
  mediaHeaders,
} from "./media-diagnostics";
import {
  publicFetch,
  publicResponseContext,
  stripCrossOriginHeaders,
} from "./public-network";
import {
  playlistText,
  playlistTurn,
  type AudioManifest,
} from "./source-preparation";
import type { WebMediaSource } from "./web-media";

type Target = { origin: string; userAgent: string; relay?: boolean };
type Media = {
  source: string;
  audioSource?: string;
  audioManifest?: AudioManifest;
  credentialOrigin?: string;
  hls?: boolean;
  hlsSelection?: WebMediaSource["hlsSelection"];
  hlsMaxHeight?: number;
  mpegts?: boolean;
  mpv?: boolean;
  publicNetwork?: boolean;
  renewal?: WebMediaSource["renewal"];
};
type Relay = {
  id: string;
  playbackId: string;
  credentialOrigin: string;
  target: Target;
  headers: Record<string, string>;
  publicNetwork?: boolean;
  audioCors?: boolean;
  audioManifest?: AudioManifest;
  createdAt: number;
  given?: string;
  segments: {
    direct?: Promise<boolean>;
    origin?: string;
    answered?: boolean;
    finished?: boolean;
    missing: Map<string, number>;
    subtitles: Set<string>;
  };
  refused?: number;
  limit?: { url: string; message: string };
  mimeType?: string;
  source: string;
  audioSource?: string;
  hlsSelection?: Media["hlsSelection"];
  hlsMaxHeight?: number;
  renewal?: Media["renewal"];
  logged: Set<string>;
  brokeOff?: () => void;
};
type Kind = "playlist" | "bytes";
type Read = {
  playbackId: string;
  at: number;
  maxAge: number;
  answer: Promise<{
    status: number;
    url: string;
    response: Response;
    text?: string;
  }>;
};

type List = { urls: string[] };
type Renewed = {
  aliases: Map<string, string>;
  lists: Map<string, List>;
  places: Map<string, { list: List; at: number }>;
};

const playlistAge = (text: string) => {
  if (/^#EXT-X-(?:STREAM-INF:|MEDIA:|ENDLIST|PLAYLIST-TYPE:VOD)/mu.test(text))
    return Infinity;
  const target = Number(
    /^#EXT-X-TARGETDURATION:(?<seconds>\d+(?:\.\d+)?)/mu.exec(text)?.[1]
  );
  return target > 0 ? target * 500 : 0;
};
const refusal = (status: number, segment = false) =>
  [401, 403, 410].includes(status) || (!segment && status === 404);
const linkExpiry = (url: string) => {
  const address = URL.parse(url);
  if (!address) return undefined;
  const named = [
    address.searchParams.get("expire"),
    address.searchParams.get("expires"),
    /\/expire\/(?<expires>\d+)(?:\/|$)/u.exec(address.pathname)?.[1],
    ...[...address.searchParams.values()].map(
      (value) => /"expires"\s*:\s*(?<expires>\d+)/u.exec(value)?.[1]
    ),
  ].find((value) => !!value && /^\d{9,11}$/u.test(value));
  return named ? Number(named) * 1000 : undefined;
};
const renewAhead = 60_000;
const variantsOf = (text: string, base: string) => {
  const lines = text.split(/\r?\n/u).map((line) => line.trim());
  return lines.flatMap((line, index) => {
    const tag = /^#EXT-X-(?<tag>STREAM-INF|MEDIA|I-FRAME-STREAM-INF):/u.exec(
      line
    )?.[1];
    if (!tag) return [];
    const next = lines[index + 1];
    const uri =
      tag === "STREAM-INF"
        ? next && !next.startsWith("#")
          ? next
          : undefined
        : /[:,]URI="(?<uri>[^"]+)"/u.exec(line)?.[1];
    const url = uri && URL.parse(uri, base)?.href;
    return url
      ? [
          {
            tag,
            key: line.replace(
              /(?<separator>[:,])(?:URI|BANDWIDTH|AVERAGE-BANDWIDTH)=(?:"[^"]*"|[^,]*)/gu,
              "$1"
            ),
            url,
          },
        ]
      : [];
  });
};

const limitMessage = (error: unknown) => {
  if (error instanceof GuideError && error.status === 413)
    return "The website sent more than Couch can read.";
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "The website took too long to send this. Try again.";
};

const hiccup = 1000;
const asksAgainWithin = 12_000;

const playlistType = (type: string | null, url: string) =>
  /mpegurl/iu.test(type ?? "") || /\.m3u8$/iu.test(new URL(url).pathname);
const playlistTag = /^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT):/u;
const forwarded = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "cache-control",
  "last-modified",
  "etag",
];
const mediaExtension = (url: string) => {
  try {
    return (
      // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and other endings would pass
      /\.(?<extension>aac|ac3|eac3|flac|m4a|m4s|m4v|mp3|mp4|mpeg|mpg|mts|m2ts|ts|ogg|opus|oga|ogv|wav|webm|vtt|srt|key|m3u8)$/i
        .exec(new URL(url).pathname)?.[1]
        ?.toLowerCase() ?? "ts"
    );
  } catch {
    return "ts";
  }
};

const height = (line: string) =>
  Number(/RESOLUTION=\d+x(?<height>\d+)/u.exec(line)?.[1] ?? 0);
const unreadable = () =>
  new Response("The media destination could not be read.", { status: 502 });
const dropped = (response: Response) =>
  response.body?.cancel().catch(constVoid);
const isFinished = ({ segments }: Relay, url: string) =>
  segments.finished && !segments.subtitles.has(url);
const settleRenewal = (relay: Relay, status: number, file: boolean) => {
  if (refusal(status, !file) && relay.renewal) {
    relay.renewal.spent = true;
    if (file) relay.renewal.dead = true;
  }
};
const endRenewal = (relay: Relay, status: number, file: boolean) => {
  if (file && refusal(status) && relay.renewal?.spent)
    relay.renewal.dead = true;
};
const partCame = (relay: Relay, ok: boolean, file: boolean) => {
  if (!file && ok && relay.renewal) relay.renewal.stale = undefined;
};
const passedOn = (upstream: Response) => {
  const headers = new Headers();
  for (const name of forwarded) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.append("Cache-Control", "no-transform");
  return new Response(upstream.body, { status: upstream.status, headers });
};
const capVariants = (lines: string[], maxHeight: number) => {
  const variants = lines.filter((line) =>
    line.startsWith("#EXT-X-STREAM-INF:")
  );
  if (!variants.some((line) => height(line) && height(line) <= maxHeight))
    return lines;
  let dropping = false;
  return lines.filter((line) => {
    if (line.startsWith("#EXT-X-STREAM-INF:"))
      dropping = height(line) > maxHeight;
    else if (dropping && line.trim() && !line.startsWith("#")) {
      dropping = false;
      return false;
    }
    return !dropping;
  });
};

async function sniffPlaylist(
  response: Response
): Promise<{ response: Response; playlist: boolean }> {
  if (!response.body) return { response, playlist: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0,
    ended = false;
  while (size < 32) {
    // oxlint-disable-next-line no-await-in-loop -- a body comes in one part after another
    const next = await reader.read();
    if (next.done) {
      ended = true;
      break;
    }
    chunks.push(next.value);
    size += next.value.length;
  }
  const prefix = Buffer.concat(chunks);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (prefix.length) controller.enqueue(prefix);
      if (ended) controller.close();
    },
    async pull(controller) {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  const replay = new Response(body, {
    status: response.status,
    headers: response.headers,
  });
  Object.defineProperty(replay, "url", { value: response.url });
  return {
    response: replay,
    playlist: /^\uFEFF?#EXTM3U/u.test(prefix.toString("utf8")),
  };
}

const relayHeaders = (relay: Relay, url: string) => {
  const headers = new Headers(relay.renewal?.headers ?? relay.headers);
  if (!headers.has("user-agent"))
    headers.set("user-agent", relay.target.userAgent);
  headers.set("accept-encoding", "identity");
  if (new URL(url).origin !== relay.credentialOrigin)
    stripCrossOriginHeaders(headers);
  return Object.fromEntries(headers);
};

async function probePublic(
  url: string,
  relay: Relay,
  cors: boolean,
  signal: AbortSignal,
  publicRequest: typeof fetch
) {
  const named = playlistType(null, url);
  const result = await fetchWithValidatedRedirectResult({
    url,
    httpsOnly: true,
    maxRedirects: 20,
    invalidUrlReason: "invalid-url",
    validateUrl: (next) => ({ ok: true, url: next }),
    fetchImpl: publicRequest,
    init: {
      headers: {
        origin: relay.target.origin,
        "user-agent": relay.target.userAgent,
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    },
  }).catch(() => null);
  if (!result?.ok || !result.response.ok) {
    if (result?.ok) await result.response.body?.cancel().catch(constVoid);
    return { direct: false, playlist: named };
  }
  const { response, resolvedUrl: address } = result;
  const sniffed = await sniffPlaylist(response).catch(() => null);
  await sniffed?.response.body?.cancel().catch(constVoid);
  const playlist =
    !!sniffed?.playlist ||
    playlistType(response.headers.get("content-type"), address);
  const shared = ["*", relay.target.origin].includes(
    response.headers.get("access-control-allow-origin") ?? ""
  );
  return {
    direct: !!sniffed && !playlist && (shared || !cors),
    playlist,
  };
}

async function probe(
  url: string,
  relay: Relay,
  cors: boolean,
  signal: AbortSignal,
  publicRequest: typeof fetch
) {
  if (relay.publicNetwork)
    return probePublic(url, relay, cors, signal, publicRequest);
  const ask = (headers: Record<string, string>) =>
    fetch(url, {
      headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }).then(
      async (response) => {
        // oxlint-disable-next-line promise/no-nesting -- the next step waits for this one, and goes on also when this one failed
        await response.body?.cancel().catch(constVoid);
        const type = response.headers.get("content-type") ?? "";
        if (
          response.ok &&
          url === relay.source &&
          // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign belong to a word, and application/ogg would end elsewhere
          /^(?:audio\/|application\/ogg\b)/i.test(type)
        )
          relay.mimeType = type;
        return response;
      },
      () => null
    );
  const mixed =
    relay.target.origin.startsWith("https:") && url.startsWith("http:");
  const response = await ask(
    mixed
      ? relayHeaders(relay, url)
      : { origin: relay.target.origin, "user-agent": relay.target.userAgent }
  );
  const playlist = playlistType(
    response?.headers.get("content-type") ?? null,
    url
  );
  if (!response) return { direct: !relay.audioCors, playlist };
  if (mixed) return { direct: !relay.audioCors && !response.ok, playlist };
  if (!response.ok) {
    const again = relay.audioCors ? null : await ask(relayHeaders(relay, url));
    return { direct: !relay.audioCors && !again?.ok, playlist };
  }
  const sameOrigin =
    new URL(url).origin === relay.target.origin &&
    (!response.url || new URL(response.url).origin === relay.target.origin);
  const shared = ["*", relay.target.origin].includes(
    response.headers.get("access-control-allow-origin") ?? ""
  );
  return { direct: sameOrigin || shared || !(cors || playlist), playlist };
}

export function createPassThrough(
  current: (playbackId: string) => boolean,
  publicRequest: typeof fetch = publicFetch,
  stuck?: (playbackId: string, source: string) => void
) {
  const key = randomBytes(32);
  const relays = new Map<string, Relay>();
  const linesPerTurn = 32;
  const resourcesOf = async (text: string, base: string) => {
    const named = text
      .split(/\r?\n/u)
      .filter(
        (line) => !line.startsWith("#") || /^#EXT-X-(?:MAP|KEY):/u.test(line)
      );
    const resources: string[] = [];
    for (let at = 0; at < named.length; at += linesPerTurn) {
      // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long playlist
      await playlistTurn();
      const part = named.slice(at, at + linesPerTurn).join("\n");
      resources.push(...parseHlsManifest(part, base).resources);
    }
    return resources;
  };
  let internal: Promise<Listener> | undefined;
  let closed = false;
  const sign = (
    playbackId: string,
    relayId: string,
    kind: string,
    url: string
  ) =>
    `${relayId}-${createHmac("sha256", key).update(`${playbackId}\n${relayId}\n${kind}\n${url}`).digest("base64url")}.${kind === "playlist" ? "m3u8" : mediaExtension(url)}`;
  const link = (relay: Relay, kind: Kind, url: string) =>
    `${relay.target.origin}/api/relay/${relay.playbackId}/${kind}/${sign(relay.playbackId, relay.id, kind, url)}?${new URLSearchParams({ url })}`;
  const relayOf = (playbackId: string, source: string) => {
    const relayId = URL.parse(source)?.pathname.split("/")[5]?.split("-", 1)[0];
    const relay = relayId ? relays.get(relayId) : undefined;
    return relay?.playbackId === playbackId ? relay : undefined;
  };
  const reads = new Map<string, Read>();
  const renewed = new Map<string, Renewed>();
  const renewedAddress = (playbackId: string, url: string) => {
    const known = renewed.get(playbackId);
    if (!known) return url;
    let address = url;
    for (let hops = 0; hops < 64; hops++) {
      const place = known.places.get(hash("sha256", address, "base64url"));
      const next = known.aliases.get(address) ?? place?.list.urls[place.at];
      if (!next || next === address) break;
      address = next;
    }
    return address;
  };
  const forget = () => {
    for (const [readKey, read] of reads)
      if (
        (!current(read.playbackId) && Date.now() - read.at > 60_000) ||
        Date.now() - read.at > read.maxAge + 60_000
      )
        reads.delete(readKey);
    for (const playbackId of renewed.keys())
      if (!current(playbackId)) renewed.delete(playbackId);
  };
  const shared = (
    playbackId: string,
    url: string,
    publicNetwork: boolean | undefined,
    headers: Record<string, string>,
    expiring?: () => void
  ) => {
    const readKey = `${playbackId}\n${url}`;
    const saved = reads.get(readKey);
    if (saved && Date.now() - saved.at < saved.maxAge) return saved.answer;
    forget();
    const late = new AbortController();
    const deadline = setTimeout(
      () =>
        late.abort(new DOMException("This playlist is late.", "TimeoutError")),
      10_000
    );
    const read: Read = {
      playbackId,
      at: Date.now(),
      maxAge: Infinity,
      answer: (async () => {
        const expiry = linkExpiry(url);
        if (expiry !== undefined && expiry - Date.now() < renewAhead)
          expiring?.();
        const signal = AbortSignal.any([
          late.signal,
          AbortSignal.timeout(30_000),
        ]);
        const response = await (publicNetwork ? publicRequest : fetch)(url, {
          headers,
          signal,
        });
        if (Number(response.headers.get("content-length")) > 1024 * 1024)
          clearTimeout(deadline);
        const answer = {
          status: response.status,
          url: response.url || url,
          response,
        };
        if (!response.ok) {
          await response.body?.cancel().catch(constVoid);
          return answer;
        }
        const type = response.headers.get("content-type") ?? "";
        const named = playlistType(type, answer.url);
        const sniffed =
          named || /^\s*(?:audio|video|image)\//iu.test(type)
            ? { response, playlist: named }
            : await sniffPlaylist(response);
        if (!sniffed.playlist) {
          await sniffed.response.body?.cancel().catch(constVoid);
          return answer;
        }
        const text = await playlistText(sniffed.response, signal);
        return { ...answer, text };
      })().finally(() => clearTimeout(deadline)),
    };
    reads.set(readKey, read);
    read.answer.then(
      (answer) => {
        read.at = Date.now();
        read.maxAge = answer.text === undefined ? 0 : playlistAge(answer.text);
      },
      () => {
        if (reads.get(readKey) === read) reads.delete(readKey);
      }
    );
    return read.answer;
  };
  const renew = (
    relay: Relay,
    trigger: string,
    segment = false
  ): Promise<boolean> => {
    const renewal = relay.renewal;
    if (!renewal || renewal.spent) return Promise.resolve(false);
    if (renewal.pending) return renewal.pending;
    if (segment && renewal.stale) {
      if (!renewal.stale.has(trigger)) renewal.spent = true;
      return Promise.resolve(false);
    }
    const tried = (renewal.tried ??= new Set());
    if (tried.has(trigger)) return Promise.resolve(false);
    tried.add(trigger);
    // oxlint-disable-next-line complexity -- each step reads what the one before it left, and others read in between
    renewal.pending = (async () => {
      const previous = renewal.current;
      const fresh = await renewal.renew(AbortSignal.timeout(30_000));
      renewal.headers = fresh.headers ?? {};
      const cached = [...reads].filter(
        ([, read]) => read.playbackId === relay.playbackId
      );
      for (const [readKey] of cached) reads.delete(readKey);
      const old = new Map<string, Awaited<Read["answer"]> & { text: string }>();
      for (const [readKey, read] of cached) {
        // oxlint-disable-next-line no-await-in-loop -- reads one playlist at a time
        const answer = await read.answer.catch(() => undefined);
        if (answer?.text !== undefined)
          old.set(readKey.slice(relay.playbackId.length + 1), {
            ...answer,
            text: answer.text,
          });
      }
      const read = (url: string) =>
        shared(
          relay.playbackId,
          url,
          relay.publicNetwork,
          relayHeaders(relay, url)
        ).catch(() => undefined);
      const known: Renewed = renewed.get(relay.playbackId) ?? {
        aliases: new Map(),
        lists: new Map(),
        places: new Map(),
      };
      const { aliases, lists, places } = known;
      const pairs: Array<[string | undefined, string | undefined]> = [
        [previous.source, fresh.source],
        [previous.audioSource, fresh.audioSource],
        [previous.hlsSelection?.video, fresh.hlsSelection?.video],
        [previous.hlsSelection?.audio, fresh.hlsSelection?.audio],
      ];
      const before = old.get(previous.source);
      const after = before && (await read(fresh.source));
      if (before && after?.text) {
        const was = variantsOf(before.text, before.url),
          next = variantsOf(after.text, after.url);
        for (const variant of was) {
          const same = next.filter((item) => item.tag === variant.tag);
          const position = was
            .filter((item) => item.tag === variant.tag)
            .indexOf(variant);
          pairs.push([
            variant.url,
            (same.find((item) => item.key === variant.key) ?? same[position])
              ?.url,
          ]);
        }
      }
      for (const [from, to] of pairs)
        if (from && to && from !== to) aliases.set(from, to);
      const finished = new Set<string>();
      for (const [url, answer] of old) {
        if (
          playlistAge(answer.text) !== Infinity ||
          variantsOf(answer.text, answer.url).length
        )
          continue;
        const address = aliases.get(url) ?? url;
        // oxlint-disable-next-line no-await-in-loop -- reads one playlist at a time
        const next = await read(address);
        // oxlint-disable-next-line no-await-in-loop -- reads one playlist at a time
        const from = await resourcesOf(answer.text, answer.url),
          to =
            next?.text === undefined
              ? []
              : // oxlint-disable-next-line no-await-in-loop -- reads one playlist at a time
                await resourcesOf(next.text, next.url);
        const same = from.length === to.length;
        const list = lists.get(url) ?? { urls: from };
        for (const [at, part] of from.entries()) {
          // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long playlist
          if (at % 250 === 0) await playlistTurn();
          finished.add(part);
          if (!same) continue;
          places.set(hash("sha256", part, "base64url"), { list, at });
        }
        lists.delete(url);
        if (!same) continue;
        list.urls = to;
        lists.set(address, list);
      }
      renewed.set(relay.playbackId, known);
      renewal.current = {
        source: fresh.source,
        audioSource: fresh.audioSource,
        hlsSelection: fresh.hlsSelection,
      };
      renewal.failed = undefined;
      const now = renewedAddress(relay.playbackId, trigger);
      const endless = now === trigger && segment && !finished.has(trigger);
      renewal.stale = endless
        ? new Set(
            [...old.values()].flatMap(
              (answer) => parseHlsManifest(answer.text, answer.url).resources
            )
          )
        : undefined;
      if (
        !endless &&
        (now === trigger ||
          (linkExpiry(now) ?? Infinity) - Date.now() < renewAhead)
      )
        renewal.spent = true;
      return true;
    })()
      .catch(() => {
        if (renewal.failed) renewal.spent = true;
        renewal.failed = true;
        tried.delete(trigger);
        return false;
      })
      .finally(() => (renewal.pending = undefined));
    return renewal.pending;
  };
  const renewedFor = async (
    relay: Relay,
    url: string,
    address: string,
    segment = false
  ) =>
    (await renew(relay, address, segment)) ||
    renewedAddress(relay.playbackId, url) !== address;
  const playlistOf = async (relay: Relay, url: string) => {
    let address = url;
    const read = () => {
      const latest = (address = renewedAddress(relay.playbackId, url));
      return shared(
        relay.playbackId,
        latest,
        relay.publicNetwork,
        relayHeaders(relay, latest),
        () => void renew(relay, latest)
      );
    };
    let answer = await read();
    if (answer.status === 404) answer = await read();
    if (!refusal(answer.status)) return answer;
    if (await renewedFor(relay, url, address)) {
      answer = await read();
      if (refusal(answer.status) && relay.renewal) relay.renewal.spent = true;
    }
    if (refusal(answer.status) && (!relay.renewal || relay.renewal.spent)) {
      if (relay.renewal) relay.renewal.dead = true;
      for (const [readKey, saved] of reads)
        if (saved.playbackId === relay.playbackId) reads.delete(readKey);
    }
    return answer;
  };

  async function rewrite(
    text: string,
    base: string,
    relay: Relay,
    asked: string
  ) {
    await playlistTurn();
    let lines = text.split(/\r?\n/u);
    await playlistTurn();
    const master = lines.some((line) =>
      /^#EXT-X-(?:STREAM-INF|MEDIA):/u.test(line)
    );
    if (master && relay.hlsMaxHeight)
      lines = capVariants(lines, relay.hlsMaxHeight);
    if (
      relay.publicNetwork &&
      (/#EXT-X-(?:DEFINE|CONTENT-STEERING):/u.test(text) || text.includes("{$"))
    )
      throw new Error("This playlist uses unsupported external destinations.");
    const absolute = (uri: string) => {
      try {
        const url = new URL(uri, base);
        if (/^https?:$/u.test(url.protocol) && !url.username && !url.password)
          return url.href;
      } catch {}
      if (relay.publicNetwork)
        throw new Error("This playlist contains an unsupported destination.");
      return null;
    };
    const first = master
      ? null
      : lines.find((line) => line.trim() && !line.startsWith("#"));
    const relayed = relay.audioCors || relay.target.relay;
    const finished = !master && playlistAge(text) === Infinity;
    if (finished) relay.segments.finished = true;
    const isSubtitles = finished && relay.segments.subtitles.has(asked);
    const firstUrl = !relayed && first ? absolute(first.trim()) : null;
    if (firstUrl && !relay.segments.direct) {
      relay.segments.origin = new URL(firstUrl).origin;
      relay.segments.direct = probe(
        firstUrl,
        relay,
        true,
        AbortSignal.timeout(5000),
        publicRequest
      ).then((answer) => (relay.segments.answered = answer.direct));
    }
    const segments = relayed
      ? false
      : ((await relay.segments.direct) ?? !relay.publicNetwork);
    const direct = (url: string) =>
      segments &&
      (!relay.publicNetwork || new URL(url).origin === relay.segments.origin);
    const to = (uri: string, playlist: boolean, subtitles = isSubtitles) => {
      const url = absolute(uri);
      if (subtitles && url) relay.segments.subtitles.add(url);
      return !url
        ? uri
        : playlist
          ? link(relay, "playlist", url)
          : direct(url)
            ? url
            : link(relay, "bytes", url);
    };
    const rewritten = (raw: string) => {
      const line = raw.trim();
      if (relay.publicNetwork && /[\r\0\u2028\u2029]/u.test(line))
        throw new Error("This playlist contains an unsupported line break.");
      if (!line.startsWith("#")) return line ? to(line, master) : line;
      if (
        relay.publicNetwork &&
        /[:,]\s*[\w-]*URI\s*=/u.test(line.replace(/(?:[:,]URI=)"[^"]+"/u, ""))
      )
        throw new Error(
          "This playlist contains an unsupported destination attribute."
        );
      return line.replace(
        /(?<name>[:,]URI=)"(?<uri>[^"]+)"/gu,
        (_, name: string, uri: string) =>
          `${name}"${to(uri, playlistTag.test(line), isSubtitles || line.includes("TYPE=SUBTITLES"))}"`
      );
    };
    let at = 0;
    const piece = () => {
      const part = lines.slice(at, (at += linesPerTurn));
      return Buffer.from(part.map((line) => `${rewritten(line)}\n`).join(""));
    };
    const opening = piece();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(opening),
      async pull(controller) {
        if (at >= lines.length) return controller.close();
        await playlistTurn();
        try {
          controller.enqueue(piece());
        } catch (error) {
          relay.brokeOff?.();
          throw error;
        }
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": "no-store",
      },
    });
  }

  const askedOf = (request: Request) => {
    const address = new URL(request.url);
    const [playbackId = "", kind = "", signature = ""] = address.pathname
      .split("/")
      .slice(3);
    const url = address.searchParams.get("url") ?? "";
    const relayId = signature.split("-", 1)[0] ?? "";
    const relay = relays.get(relayId);
    const expected = Buffer.from(sign(playbackId, relayId, kind, url));
    const given = Buffer.from(signature);
    if (
      !relay ||
      relay.playbackId !== playbackId ||
      !current(playbackId) ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected)
    )
      return undefined;
    const destination: Relay = {
      ...relay,
      target: { ...relay.target, origin: address.origin },
    };
    return { relay, playbackId, kind, url, destination };
  };
  type Asked = NonNullable<ReturnType<typeof askedOf>>;
  const exchangeOf = (
    request: Request,
    { relay, playbackId, url, destination }: Asked
  ) => {
    const range = request.headers.get("range");
    const ranged = (headers: Record<string, string>) => ({
      ...headers,
      ...(range ? { range } : {}),
    });
    const sentHeaders = ranged(relayHeaders(relay, url));
    const diagnostic = (
      status: number,
      response?: Response,
      failure = false
    ) => {
      const stream =
        url === relay.source
          ? "main"
          : url === relay.audioSource
            ? "audio"
            : "child";
      const entry = `${stream}:${status}:${failure}`;
      if (
        (stream === "child" && status < 400) ||
        relay.logged.has(entry) ||
        relay.logged.size >= 12
      )
        return;
      relay.logged.add(entry);
      const context = response && publicResponseContext(response);
      const sentRange = (context?.headers ?? sentHeaders).range ?? null;
      logMediaDiagnostic("response", playbackId, {
        route: relay.id.slice(0, 8),
        fetcher: "Core",
        consumer: relay.target.userAgent === "Couch" ? "Core" : "Device",
        stream,
        status,
        outcome: failure ? "transport-or-playlist-error" : "upstream",
        routeAgeSeconds: Math.round((Date.now() - relay.createdAt) / 1000),
        ...mediaAddress(url),
        responseHost: mediaAddress(response?.url || url).host,
        range:
          sentRange === null
            ? null
            : /^bytes=\d{0,16}-\d{0,16}$/u.test(sentRange)
              ? sentRange
              : "other",
        headers: mediaHeaders(context?.headers ?? sentHeaders),
      });
    };
    destination.brokeOff = () => diagnostic(502, undefined, true);
    const answered = (status: number) =>
      (relay.refused =
        status >= 400 && status <= 599 && status !== 416 ? status : undefined);
    const playlistResponse = async (text: string, base: string) => {
      const selection = url === relay.source ? relay.hlsSelection : undefined;
      const list = selection
        ? `#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="${selection.audio}"\n#EXT-X-STREAM-INF:BANDWIDTH=${selection.bandwidth},AUDIO="audio"\n${selection.video}\n`
        : text;
      if (relay.publicNetwork && !/^\uFEFF?#EXTM3U\r?\n/u.test(list))
        throw new Error("Invalid HLS playlist.");
      return rewrite(list, base, destination, url);
    };
    const failed = (error: unknown) => {
      const message = limitMessage(error);
      if (message) relay.limit = { url, message };
      if (!request.signal.aborted) diagnostic(502, undefined, true);
      return unreadable();
    };
    return { ranged, diagnostic, answered, playlistResponse, failed };
  };

  const passOwnPlaylist = async (
    { url, destination }: Asked,
    manifest: AudioManifest
  ) => {
    try {
      return await rewrite(manifest.text, manifest.url, destination, url);
    } catch {
      return unreadable();
    }
  };

  const passPlaylist = async (request: Request, asked: Asked) => {
    const { relay, url } = asked;
    const { diagnostic, answered, playlistResponse, failed } = exchangeOf(
      request,
      asked
    );
    try {
      const answer = await playlistOf(relay, url);
      diagnostic(answer.status, answer.response);
      answered(answer.status);
      if (!answer.response.ok)
        return new Response(null, { status: answer.status });
      if (answer.text === undefined) throw new Error("Invalid HLS playlist.");
      if (relay.limit?.url === url) relay.limit = undefined;
      return await playlistResponse(answer.text, answer.url);
    } catch (error) {
      return failed(error);
    }
  };

  const missesAgain = (relay: Relay, url: string, before?: number) => {
    relay.segments.missing.set(url, Date.now());
    if (
      before !== undefined &&
      Date.now() - before < asksAgainWithin &&
      relay.given
    )
      stuck?.(relay.playbackId, relay.given);
  };

  const passBytes = async (request: Request, asked: Asked) => {
    const { relay, playbackId, url } = asked;
    const { ranged, diagnostic, answered, playlistResponse, failed } =
      exchangeOf(request, asked);
    let upstream: Response;
    try {
      const file = url === relay.source || url === relay.audioSource;
      let upstreamUrl = url;
      const read = () => {
        upstreamUrl = renewedAddress(playbackId, url);
        const expiry = file ? linkExpiry(upstreamUrl) : undefined;
        if (expiry !== undefined && expiry - Date.now() < renewAhead)
          void renew(relay, upstreamUrl);
        return (relay.publicNetwork ? publicRequest : fetch)(upstreamUrl, {
          headers: ranged(relayHeaders(relay, upstreamUrl)),
          signal: request.signal,
        });
      };
      upstream = await read();
      if (file && upstream.status === 404) {
        await dropped(upstream);
        upstream = await read();
      }
      if (
        refusal(upstream.status, !file) &&
        (await renewedFor(relay, url, upstreamUrl, !file)) &&
        (file || renewedAddress(playbackId, url) !== upstreamUrl)
      ) {
        await dropped(upstream);
        upstream = await read();
        settleRenewal(relay, upstream.status, file);
      } else endRenewal(relay, upstream.status, file);
      partCame(relay, upstream.ok, file);
      const before = relay.segments.missing.get(url);
      const mayMiss = !file && isFinished(relay, url);
      const missing = () => mayMiss && upstream.status >= 500;
      if (missing() && before === undefined) {
        await dropped(upstream);
        await sleep(hiccup, undefined, { signal: request.signal });
        upstream = await read();
      }
      diagnostic(upstream.status, upstream);
      answered(upstream.status);
      if (missing()) {
        await dropped(upstream);
        missesAgain(relay, url, before);
        return new Response(null, { status: 404 });
      }
      relay.segments.missing.delete(url);
      let playlist = playlistType(
        upstream.headers.get("content-type"),
        upstream.url || url
      );
      if (relay.publicNetwork && upstream.ok && !playlist) {
        const sniffed = await sniffPlaylist(upstream);
        upstream = sniffed.response;
        playlist = sniffed.playlist;
      }
      if (upstream.ok && playlist)
        return await playlistResponse(
          await playlistText(upstream, request.signal),
          upstream.url || url
        );
    } catch (error) {
      return failed(error);
    }
    return passedOn(upstream);
  };

  const api = {
    async coreOrigin(): Promise<string> {
      if (closed) throw new Error("The media relay is closed.");
      internal ??= serve({
        hostname: "127.0.0.1",
        port: 0,
        maxRequestBodySize: 0,
        fetch: (request) =>
          request.method === "GET" &&
          new URL(request.url).pathname.startsWith("/api/relay/")
            ? api.serve(request)
            : Promise.resolve(new Response(null, { status: 404 })),
        websocket: {
          maxPayload: 0,
          open: constVoid,
          message: constVoid,
          close: constVoid,
        },
      });
      const listener = await internal;
      if (closed) throw new Error("The media relay is closed.");
      return `http://127.0.0.1:${listener.port}`;
    },
    async close() {
      closed = true;
      relays.clear();
      const listener = await internal;
      await listener?.stop();
    },
    reader:
      (playbackId: string) =>
      (url: string, headers: Record<string, string>, publicNetwork: boolean) =>
        shared(
          playbackId,
          renewedAddress(playbackId, url),
          publicNetwork,
          headers
        ).then(({ status, url: answered, text, response: { ok } }) => {
          const response =
            text === undefined
              ? new Response(null, { status: ok ? 415 : status })
              : new Response(text, {
                  status,
                  headers: { "content-type": "application/vnd.apple.mpegurl" },
                });
          Object.defineProperty(response, "url", { value: answered });
          return response;
        }),
    refused(playbackId: string, source: string) {
      const relay = relayOf(playbackId, source);
      return relay?.playbackId === playbackId ? relay.refused : undefined;
    },
    limit: (playbackId: string, source: string) =>
      relayOf(playbackId, source)?.limit?.message,
    plays(playbackId: string, source: string) {
      const relay = relayOf(playbackId, source);
      if (relay) relay.limit = undefined;
    },
    direct(playbackId: string, sources: Array<string | undefined>) {
      return sources.some((source) => {
        if (!source) return false;
        const address = URL.parse(source);
        if (!address || !/^https?:$/u.test(address.protocol)) return false;
        if (!address.pathname.startsWith("/api/relay/")) return true;
        return !!relayOf(playbackId, source)?.segments.answered;
      });
    },
    readable(
      playbackId: string,
      { source, audioSource }: Pick<Media, "source" | "audioSource">
    ) {
      return (
        [...relays.values()].some(
          (relay) =>
            relay.audioCors &&
            relay.playbackId === playbackId &&
            relay.given === source
        ) || !api.direct(playbackId, [source, audioSource])
      );
    },
    // oxlint-disable-next-line complexity -- what is allowed comes first, then both routes at once, then what changed meanwhile
    async prepare<T extends Media>(
      playbackId: string,
      media: T,
      headers: Record<string, string>,
      player: Target | null,
      signal: AbortSignal,
      audioCors = false
    ): Promise<T> {
      signal.throwIfAborted();
      if (closed) throw new Error("The media relay is closed.");
      const target: Target | null =
        media.audioManifest && !player
          ? {
              origin: await api.coreOrigin(),
              userAgent: "Couch",
              relay: true,
            }
          : player;
      if (
        !target ||
        (media.mpv && !media.publicNetwork && !media.audioManifest)
      ) {
        if (media.publicNetwork)
          throw new Error("Public media requires a protected playback route.");
        return media;
      }
      const relay: Relay = {
        id: randomBytes(16).toString("hex"),
        playbackId,
        credentialOrigin: new URL(media.credentialOrigin ?? media.source)
          .origin,
        target:
          media.mpv && media.publicNetwork
            ? { ...target, relay: true }
            : target,
        headers,
        publicNetwork: media.publicNetwork,
        audioCors,
        audioManifest: media.audioManifest,
        createdAt: Date.now(),
        segments: { missing: new Map(), subtitles: new Set() },
        source: media.source,
        audioSource: media.audioSource,
        hlsSelection: media.hlsSelection,
        hlsMaxHeight: media.hlsMaxHeight,
        renewal: media.renewal,
        logged: new Set(),
      };
      const route = async (resolved: string) => {
        const url = renewedAddress(playbackId, resolved);
        const named =
          (resolved === media.source && !!(media.hls || media.hlsSelection)) ||
          playlistType(null, url);
        const answer =
          relay.publicNetwork && (named || relay.target.relay)
            ? { direct: false, playlist: named }
            : await probe(
                url,
                relay,
                !!media.mpegts || audioCors,
                signal,
                publicRequest
              );
        return {
          url:
            answer.direct &&
            !relay.target.relay &&
            !(audioCors && answer.playlist)
              ? url
              : link(relay, answer.playlist ? "playlist" : "bytes", resolved),
          playlist: answer.playlist,
        };
      };
      const [main, audio] = await Promise.all([
        media.audioManifest
          ? { url: link(relay, "playlist", media.source), playlist: true }
          : route(media.source),
        media.audioSource ? route(media.audioSource) : undefined,
      ]);
      signal.throwIfAborted();
      if (closed) throw new Error("The media relay is closed.");
      const source = main.url,
        audioSource = audio?.url;
      for (const [id, saved] of relays)
        if (!current(saved.playbackId) && Date.now() - saved.createdAt > 60_000)
          relays.delete(id);
      relay.given = source;
      if (
        audioCors ||
        source !== media.source ||
        audioSource !== media.audioSource
      )
        relays.set(relay.id, relay);
      return {
        ...media,
        audioManifest: undefined,
        publicNetwork: undefined,
        renewal: undefined,
        hlsSelection: undefined,
        hlsMaxHeight: undefined,
        mimeType: relay.mimeType,
        source,
        ...(audioSource ? { audioSource } : {}),
        ...(main.playlist ? { hls: true } : {}),
      };
    },
    serve(request: Request): Promise<Response> {
      const asked = askedOf(request);
      if (!asked) return Promise.resolve(new Response(null, { status: 404 }));
      const { relay, kind, url } = asked;
      if (kind !== "playlist") return passBytes(request, asked);
      return url === relay.source && relay.audioManifest
        ? passOwnPlaylist(asked, relay.audioManifest)
        : passPlaylist(request, asked);
    },
  };
  return api;
}
