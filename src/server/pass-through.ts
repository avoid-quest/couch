import { fetchWithValidatedRedirectResult, parseHlsManifest } from "@avoid.quest/sources";
import { createHmac, hash, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { publicFetch, publicResponseContext, stripCrossOriginHeaders } from "./public-network";
import { GuideError } from "./iptv-feeds";
import { serve, type Listener } from "./http";
import { logMediaDiagnostic, mediaAddress, mediaHeaders } from "./media-diagnostics";
import type { WebMediaSource } from "./web-media";
import { playlistText, playlistTurn, type AudioManifest } from "./source-preparation";

// Pass-through (#644 Delivery): a Device that can't fetch a source itself because of its
// Origin, CORS or headers gets the bytes through Core. Every source is probed for the
// destination's access; a web provider's playlists always go through Core, and its files
// and segments go direct only over HTTPS on the public internet. `relay` sends everything
// through Core: Core's own decoder, or a Device that failed on a direct address.
// Playlists are rewritten, other bytes stream through with their Range. Nothing is transcoded.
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
// refused: the last error status the source answered, which a browser reports as an unsupported format.
// limit: the playlist that met a limit of Couch's own, and what to tell people about it.
// mimeType: what the source's server calls its sound, if it names one.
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
  // The address it gave the Device, its own or Core's.
  given?: string;
  // Shared by every request on this route: one probe of the first segment decides them all.
  // origin: the probed segment's, the only one a web provider's segments may be read from directly.
  // missing: a finished item's segments that the source fails to send, and when the Device last asked for each.
  // subtitles: the subtitles' playlists and their segments.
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
  // Hears that a playlist's answer broke off, too late for an error status.
  brokeOff?: () => void;
};
type Kind = "playlist" | "bytes";
// One upstream read of a playlist, shared by every route of its Playback: Core's sound decoder and
// every screen get the same text, so one provider session serves them all (Twitch: the same ads).
// text: the playlist, when the source answered one.
type Read = {
  playbackId: string;
  at: number;
  maxAge: number;
  answer: Promise<{ status: number; url: string; response: Response; text?: string }>;
};

// Upstream addresses a renewal replaced, for one Playback. A finished playlist can name 32,000 of 1.3 kB, anew every
// six hours, so only its current ones are kept whole; an older one is known by its digest, as a place in the list.
// lists: by the playlist's current address.
type List = { urls: string[] };
type Renewed = {
  aliases: Map<string, string>;
  lists: Map<string, List>;
  places: Map<string, { list: List; at: number }>;
};

// A master, or a media playlist that won't change (VOD, ENDLIST), is read once for the item. An
// endless one at most every half target duration: a client that reloads and sees no change asks
// again after half the target duration (RFC 8216 §6.3.4), so a screen waits no longer for news.
const playlistAge = (text: string) => {
  if (/^#EXT-X-(?:STREAM-INF:|MEDIA:|ENDLIST|PLAYLIST-TYPE:VOD)/m.test(text)) return Infinity;
  const target = Number(/^#EXT-X-TARGETDURATION:(\d+(?:\.\d+)?)/m.exec(text)?.[1]);
  return target > 0 ? target * 500 : 0;
};
// A refused address may be a link that expired, so Core resolves the item again once. A 404
// counts only when a fresh read repeats it (playlistOf); a segment's 404 is one an endless
// playlist dropped, not an expired link.
const refusal = (status: number, segment = false) =>
  [401, 403, 410].includes(status) || (!segment && status === 404);
// The expiry a link names, in ms: googlevideo's expire= (or /expire/<s>/ in its playlists'
// paths), or "expires" in a token parameter (Twitch's usher).
const linkExpiry = (url: string) => {
  const address = URL.parse(url);
  if (!address) return undefined;
  const named = [
    address.searchParams.get("expire"),
    address.searchParams.get("expires"),
    /\/expire\/(\d+)(?:\/|$)/.exec(address.pathname)?.[1],
    ...[...address.searchParams.values()].map((value) => /"expires"\s*:\s*(\d+)/.exec(value)?.[1]),
  ].find((value) => !!value && /^\d{9,11}$/.test(value));
  return named ? Number(named) * 1000 : undefined;
};
// Core renews this long before a link's expiry: resolving a page takes seconds, and a hung one gives
// up after 30 s (the resolution's own timeout), so a second try still fits before the link fails.
const renewAhead = 60_000;
// The masters' variants and renditions, each with what identifies it across two resolutions of
// one item: its tag without its address and bandwidth, which a provider may re-measure.
const variantsOf = (text: string, base: string) => {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  return lines.flatMap((line, index) => {
    const tag = /^#EXT-X-(STREAM-INF|MEDIA|I-FRAME-STREAM-INF):/.exec(line)?.[1];
    if (!tag) return [];
    const uri =
      tag === "STREAM-INF"
        ? lines[index + 1] && !lines[index + 1]!.startsWith("#")
          ? lines[index + 1]
          : undefined
        : /[:,]URI="([^"]+)"/.exec(line)?.[1];
    const url = uri && URL.parse(uri, base)?.href;
    return url
      ? [
          {
            tag,
            key: line.replace(/([:,])(?:URI|BANDWIDTH|AVERAGE-BANDWIDTH)=("[^"]*"|[^,]*)/g, "$1"),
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

// hls.js takes a 5xx for a hiccup and asks for the segment for 15 s before it plays another quality; after a 404 it
// does at once. So Core reads a failed segment of a finished item once more, a second later as hls.js would, and
// then calls it missing. hls.js asks for that one again only when it has nothing else to play, after 8 s at most (its
// fragLoadPolicy), plus the time a slow source takes to answer. Later than that somebody went back to it.
const hiccup = 1000;
const asksAgainWithin = 12_000;

const playlistType = (type: string | null, url: string) =>
  /mpegurl/i.test(type ?? "") || /\.m3u8$/i.test(new URL(url).pathname);
// Tags whose URI is another playlist; every other URI is a segment, key or map.
const playlistTag = /^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT):/;
const forwarded = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "cache-control",
  "last-modified",
  "etag",
];
// Native HLS decoders check segment extensions before reading bytes. Preserve a
// media suffix outside the encoded upstream query (which may end in a token).
const mediaExtension = (url: string) => {
  try {
    return (
      /\.(aac|ac3|eac3|flac|m4a|m4s|m4v|mp3|mp4|mpeg|mpg|mts|m2ts|ts|ogg|opus|oga|ogv|wav|webm|vtt|srt|key|m3u8)$/i
        .exec(new URL(url).pathname)?.[1]
        ?.toLowerCase() ?? "ts"
    );
  } catch {
    return "ts";
  } // Malformed unsigned requests still fail capability validation.
};

// Variants taller than the chosen quality leave the master; those without a RESOLUTION
// (audio only) stay, and a master with nothing at or below it stays whole.
const capVariants = (lines: string[], maxHeight: number) => {
  const height = (line: string) => Number(/RESOLUTION=\d+x(\d+)/.exec(line)?.[1] ?? 0);
  const variants = lines.filter((line) => line.startsWith("#EXT-X-STREAM-INF:"));
  if (!variants.some((line) => height(line) && height(line) <= maxHeight)) return lines;
  let dropping = false;
  return lines.filter((line) => {
    if (line.startsWith("#EXT-X-STREAM-INF:")) dropping = height(line) > maxHeight;
    else if (dropping && line.trim() && !line.startsWith("#")) {
      dropping = false;
      return false;
    }
    return !dropping;
  });
};

// A server can mislabel an extensionless playlist. Inspect a small prefix before
// giving bytes to a decoder, which otherwise may follow the original HLS URIs.
async function sniffPlaylist(
  response: Response,
): Promise<{ response: Response; playlist: boolean }> {
  if (!response.body) return { response, playlist: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0,
    ended = false;
  while (size < 32) {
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
  const replay = new Response(body, { status: response.status, headers: response.headers });
  Object.defineProperty(replay, "url", { value: response.url });
  return { response: replay, playlist: /^\uFEFF?#EXTM3U/.test(prefix.toString("utf8")) };
}

// Keep source credentials on their original origin, including when a playlist
// names another host, port or scheme. Provider context may follow CDN children.
// A renewed item's fresh headers (cookies, authorization) replace the ones it was prepared with.
const relayHeaders = (relay: Relay, url: string) => {
  const headers = new Headers(relay.renewal?.headers ?? relay.headers);
  if (!headers.has("user-agent")) headers.set("user-agent", relay.target.userAgent);
  headers.set("accept-encoding", "identity");
  if (new URL(url).origin !== relay.credentialOrigin) stripCrossOriginHeaders(headers);
  return Object.fromEntries(headers);
};

// Asks as the Device would, with its Origin and User-Agent. hls.js and mpegts.js read with
// CORS, so they also need the source to share it. A source Core can't fetch either stays
// direct, so the Device reports the source's own error. An HTTPS page can't load http://
// media at all (mixed content), so Core relays those whenever it can fetch them (#644 ticket 8).
async function probe(
  url: string,
  relay: Relay,
  cors: boolean,
  signal: AbortSignal,
  publicRequest: typeof fetch,
) {
  if (relay.publicNetwork) return probePublic(url, relay, cors, signal, publicRequest);
  const ask = (headers: Record<string, string>) =>
    fetch(url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }).then(
      async (response) => {
        await response.body?.cancel().catch(() => {});
        const type = response.headers.get("content-type") ?? "";
        if (response.ok && url === relay.source && /^(?:audio\/|application\/ogg\b)/i.test(type))
          relay.mimeType = type;
        return response;
      },
      () => null,
    );
  const mixed = relay.target.origin.startsWith("https:") && url.startsWith("http:");
  const response = await ask(
    mixed
      ? relayHeaders(relay, url)
      : { origin: relay.target.origin, "user-agent": relay.target.userAgent },
  );
  const playlist = playlistType(response?.headers.get("content-type") ?? null, url);
  if (!response) return { direct: !relay.audioCors, playlist };
  if (mixed) return { direct: !relay.audioCors && !response.ok, playlist };
  if (!response.ok)
    return { direct: !relay.audioCors && !(await ask(relayHeaders(relay, url)))?.ok, playlist };
  const sameOrigin =
    new URL(url).origin === relay.target.origin &&
    (!response.url || new URL(response.url).origin === relay.target.origin);
  const shared = ["*", relay.target.origin].includes(
    response.headers.get("access-control-allow-origin") ?? "",
  );
  return { direct: sameOrigin || shared || !(cors || playlist), playlist };
}

// A web provider's file is direct only over HTTPS, when Core's pinned request, asking as the
// Device would, reached a public address that answered and allows the Device to read it.
// Its playlists never are: Core reads each one and checks every address in it. A provider
// that needs Core's headers or cookies refuses this request, so it stays relayed.
async function probePublic(
  url: string,
  relay: Relay,
  cors: boolean,
  signal: AbortSignal,
  publicRequest: typeof fetch,
) {
  const named = playlistType(null, url);
  // Core follows each redirect itself: publicFetch upgrades a googlevideo hop to http://, which
  // the Device would follow as it is and then block as mixed content. Every hop must be HTTPS.
  const result = await fetchWithValidatedRedirectResult({
    url,
    httpsOnly: true,
    maxRedirects: 20,
    invalidUrlReason: "invalid-url",
    validateUrl: (next) => ({ ok: true, url: next }),
    fetchImpl: publicRequest,
    init: {
      headers: { origin: relay.target.origin, "user-agent": relay.target.userAgent },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    },
  }).catch(() => null);
  if (!result?.ok || !result.response.ok) {
    if (result?.ok) await result.response.body?.cancel().catch(() => {});
    return { direct: false, playlist: named };
  }
  const { response, resolvedUrl: address } = result;
  // A mislabelled playlist is found by its first bytes, as the relay does.
  const sniffed = await sniffPlaylist(response).catch(() => null);
  await sniffed?.response.body?.cancel().catch(() => {});
  const playlist =
    !!sniffed?.playlist || playlistType(response.headers.get("content-type"), address);
  const shared = ["*", relay.target.origin].includes(
    response.headers.get("access-control-allow-origin") ?? "",
  );
  return {
    direct: !!sniffed && !playlist && (shared || !cors),
    playlist,
  };
}

// Relay addresses are signed for one Playback, so Core relays only what it resolved for the
// current Playback and the playlists it relayed; it is never an open proxy. Only Devices
// that were sent a load command learn them, like subtitle paths.
// `current` says whether a transport still plays, in whichever Playback (#644 ticket 9).
// `stuck` hears of the load, by the address it gave, whose Device needs a segment that the source fails to send.
export function createPassThrough(
  current: (playbackId: string) => boolean,
  publicRequest: typeof fetch = publicFetch,
  stuck?: (playbackId: string, source: string) => void,
) {
  const key = randomBytes(32);
  const relays = new Map<string, Relay>();
  const linesPerTurn = 32; // About half a millisecond of work.
  // A media playlist's segments, init files and keys, in order.
  const resourcesOf = async (text: string, base: string) => {
    const named = text
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("#") || /^#EXT-X-(?:MAP|KEY):/.test(line));
    const resources: string[] = [];
    for (let at = 0; at < named.length; at += linesPerTurn) {
      await playlistTurn();
      const part = named.slice(at, at + linesPerTurn).join("\n");
      resources.push(...parseHlsManifest(part, base).resources);
    }
    return resources;
  };
  let internal: Promise<Listener> | undefined;
  let closed = false;
  const sign = (playbackId: string, relayId: string, kind: string, url: string) =>
    `${relayId}-${createHmac("sha256", key).update(`${playbackId}\n${relayId}\n${kind}\n${url}`).digest("base64url")}.${kind === "playlist" ? "m3u8" : mediaExtension(url)}`;
  const link = (relay: Relay, kind: Kind, url: string) =>
    `${relay.target.origin}/api/relay/${relay.playbackId}/${kind}/${sign(relay.playbackId, relay.id, kind, url)}?${new URLSearchParams({ url })}`;
  const relayOf = (playbackId: string, source: string) => {
    const relayId = URL.parse(source)?.pathname.split("/")[5]?.split("-", 1)[0];
    const relay = relayId ? relays.get(relayId) : undefined;
    return relay?.playbackId === playbackId ? relay : undefined;
  };
  const reads = new Map<string, Read>();
  // Per Playback: every link Core gave keeps working.
  const renewed = new Map<string, Renewed>();
  const renewedAddress = (playbackId: string, url: string) => {
    const known = renewed.get(playbackId);
    if (!known) return url;
    // A place may lead to a list that ended, whose address another list renews: a key that both name.
    for (let hops = 0; hops < 64; hops++) {
      const place = known.places.get(hash("sha256", url, "base64url"));
      const next = known.aliases.get(url) ?? place?.list.urls[place.at];
      if (!next || next === url) break;
      url = next;
    }
    return url;
  };
  const forget = () => {
    for (const [key, read] of reads)
      if (
        (!current(read.playbackId) && Date.now() - read.at > 60_000) ||
        Date.now() - read.at > read.maxAge + 60_000
      )
        reads.delete(key);
    for (const playbackId of renewed.keys()) if (!current(playbackId)) renewed.delete(playbackId);
  };
  // hls.js gives up on a playlist that hasn't answered in 10 s (its playlistLoadPolicy), so one
  // slow read never holds every screen's reload longer than that. It asks three times, though, and
  // joins the same read: a long video's playlist, megabytes once, has all 30 s to arrive.
  const shared = (
    playbackId: string,
    url: string,
    publicNetwork: boolean | undefined,
    headers: Record<string, string>,
    expiring?: () => void,
  ) => {
    const key = `${playbackId}\n${url}`;
    const saved = reads.get(key);
    if (saved && Date.now() - saved.at < saved.maxAge) return saved.answer;
    forget();
    const late = new AbortController();
    const deadline = setTimeout(
      () => late.abort(new DOMException("This playlist is late.", "TimeoutError")),
      10_000,
    );
    const read: Read = {
      playbackId,
      at: Date.now(),
      maxAge: Infinity, // Until it answers, every request waits for this one read.
      answer: (async () => {
        const expiry = linkExpiry(url);
        if (expiry !== undefined && expiry - Date.now() < renewAhead) expiring?.();
        const signal = AbortSignal.any([late.signal, AbortSignal.timeout(30_000)]);
        const response = await (publicNetwork ? publicRequest : fetch)(url, { headers, signal });
        if (Number(response.headers.get("content-length")) > 1024 * 1024) clearTimeout(deadline);
        const answer = { status: response.status, url: response.url || url, response };
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return answer;
        }
        // Media that says so ends here unread; any other answer is a playlist by its first bytes.
        const type = response.headers.get("content-type") ?? "";
        const named = playlistType(type, answer.url);
        const sniffed =
          named || /^\s*(?:audio|video|image)\//i.test(type)
            ? { response, playlist: named }
            : await sniffPlaylist(response);
        if (!sniffed.playlist) {
          await sniffed.response.body?.cancel().catch(() => {});
          return answer;
        }
        const text = await playlistText(sniffed.response, signal);
        return { ...answer, text };
      })().finally(() => clearTimeout(deadline)),
    };
    reads.set(key, read);
    read.answer.then(
      (answer) => {
        read.at = Date.now();
        read.maxAge = answer.text === undefined ? 0 : playlistAge(answer.text);
      },
      () => {
        if (reads.get(key) === read) reads.delete(key);
      },
    );
    return read.answer;
  };
  // Core resolves the item again, once at a time for every route of its resolution, and maps each
  // old address (the master, its variants and renditions, a file, a finished playlist's segments,
  // init files and keys) onto the new one. Each address renews the item once, so an address and the
  // expiry it names never renew it twice; a renewal that leaves its address as it was, or as close
  // to expiry, is the last, except an endless stream's segment: the stream's next playlist read
  // names new ones. Until one of its segments answers, a segment its playlists named before that
  // renewal is passed on refused, and one they named since spends it: a fresh resolution didn't
  // cure that refusal. One that fails (the provider or network) may be tried once more.
  const renew = (relay: Relay, trigger: string, segment = false): Promise<boolean> => {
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
    renewal.pending = (async () => {
      const previous = renewal.current;
      const fresh = await renewal.renew(AbortSignal.timeout(30_000));
      renewal.headers = fresh.headers ?? {};
      // Every playlist of the item is read afresh: one whose address stayed the same may name
      // addresses that changed (a master's signed variants, a finished playlist's segments).
      const cached = [...reads].filter(([, read]) => read.playbackId === relay.playbackId);
      for (const [key] of cached) reads.delete(key);
      const old = new Map<string, Awaited<Read["answer"]> & { text: string }>();
      for (const [key, read] of cached) {
        const answer = await read.answer.catch(() => undefined);
        if (answer?.text !== undefined)
          old.set(key.slice(relay.playbackId.length + 1), { ...answer, text: answer.text });
      }
      const read = (url: string) =>
        shared(relay.playbackId, url, relay.publicNetwork, relayHeaders(relay, url)).catch(
          () => undefined,
        );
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
          const position = was.filter((item) => item.tag === variant.tag).indexOf(variant);
          pairs.push([
            variant.url,
            (same.find((item) => item.key === variant.key) ?? same[position])?.url,
          ]);
        }
      }
      for (const [from, to] of pairs) if (from && to && from !== to) aliases.set(from, to);
      // A finished media playlist keeps its segments in order: each old one maps to the fresh
      // one in its place, so a picture paused past its links' expiry continues where it was.
      const finished = new Set<string>();
      for (const [url, answer] of old) {
        if (playlistAge(answer.text) !== Infinity || variantsOf(answer.text, answer.url).length)
          continue;
        const address = aliases.get(url) ?? url;
        const next = await read(address);
        const from = await resourcesOf(answer.text, answer.url),
          to = next?.text === undefined ? [] : await resourcesOf(next.text, next.url);
        const same = from.length === to.length;
        const list = lists.get(url) ?? { urls: from };
        for (const [at, segment] of from.entries()) {
          if (at % 250 === 0) await playlistTurn();
          finished.add(segment);
          if (!same) continue;
          places.set(hash("sha256", segment, "base64url"), { list, at });
        }
        // A list that changed its length ends here: its places would name other pieces of a later one.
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
              (answer) => parseHlsManifest(answer.text, answer.url).resources,
            ),
          )
        : undefined;
      if (!endless && (now === trigger || (linkExpiry(now) ?? Infinity) - Date.now() < renewAhead))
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
  // Whether a refused address now reads from a renewed one: this request renewed the item, or
  // another just did. A renewed item refused again is spent.
  const renewedFor = async (relay: Relay, url: string, address: string, segment = false) =>
    (await renew(relay, address, segment)) || renewedAddress(relay.playbackId, url) !== address;
  // A playlist through the shared read; a refusal renews the link once and reads again.
  const playlistOf = async (relay: Relay, url: string) => {
    let address = url;
    const read = () => {
      const current = (address = renewedAddress(relay.playbackId, url));
      return shared(
        relay.playbackId,
        current,
        relay.publicNetwork,
        relayHeaders(relay, current),
        () => void renew(relay, current),
      );
    };
    let answer = await read();
    // A 404 is a refusal only when a fresh read repeats it.
    if (answer.status === 404) answer = await read();
    if (!refusal(answer.status)) return answer;
    if (await renewedFor(relay, url, address)) {
      answer = await read();
      if (refusal(answer.status) && relay.renewal) relay.renewal.spent = true;
    }
    // A source Core can't renew (radio, Live TV) may have expired its master's addresses, and a
    // spent renewal leaves the item dead: the next load resolves it and reads them afresh.
    if (refusal(answer.status) && (!relay.renewal || relay.renewal.spent)) {
      if (relay.renewal) relay.renewal.dead = true;
      for (const [key, saved] of reads)
        if (saved.playbackId === relay.playbackId) reads.delete(key);
    }
    return answer;
  };

  // asked: the address the Device has of this playlist.
  async function rewrite(text: string, base: string, relay: Relay, asked: string) {
    await playlistTurn();
    let lines = text.split(/\r?\n/);
    await playlistTurn();
    const master = lines.some((line) => /^#EXT-X-(?:STREAM-INF|MEDIA):/.test(line));
    if (master && relay.hlsMaxHeight) lines = capVariants(lines, relay.hlsMaxHeight);
    // Public providers never hand a player an unchecked URI, including keys, maps,
    // low-latency parts and renditions. Variable substitution and content steering
    // can introduce destinations after rewriting, so fail closed on those features.
    if (
      relay.publicNetwork &&
      (/#EXT-X-(?:DEFINE|CONTENT-STEERING):/.test(text) || text.includes("{$"))
    )
      throw new Error("This playlist uses unsupported external destinations.");
    const absolute = (uri: string) => {
      try {
        const url = new URL(uri, base);
        if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
      } catch {
        /* Reject malformed public media references. */
      }
      if (relay.publicNetwork)
        throw new Error("This playlist contains an unsupported destination.");
      return null;
    };
    const first = master ? null : lines.find((line) => line.trim() && !line.startsWith("#"));
    const relayed = relay.audioCors || relay.target.relay;
    const finished = !master && playlistAge(text) === Infinity;
    if (finished) relay.segments.finished = true;
    const isSubtitles = finished && relay.segments.subtitles.has(asked);
    // Segments stay direct when the Device may read them (Twitch's allow every Origin).
    if (!relayed && first && absolute(first.trim()) && !relay.segments.direct) {
      const url = absolute(first.trim())!;
      relay.segments.origin = new URL(url).origin;
      relay.segments.direct = probe(
        url,
        relay,
        true,
        AbortSignal.timeout(5000),
        publicRequest,
      ).then((answer) => (relay.segments.answered = answer.direct));
    }
    const segments = relayed ? false : ((await relay.segments.direct) ?? !relay.publicNetwork);
    // A web provider's segments elsewhere than the probed origin stay relayed.
    const direct = (url: string) =>
      segments && (!relay.publicNetwork || new URL(url).origin === relay.segments.origin);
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
      // Players end a line at these too, and would read an address behind one that nobody checked.
      if (relay.publicNetwork && /[\r\0\u2028\u2029]/.test(line))
        throw new Error("This playlist contains an unsupported line break.");
      if (!line.startsWith("#")) return line ? to(line, master) : line;
      // One URI a line, as HLS has it: thousands would each become a long link within one turn.
      if (relay.publicNetwork && /[:,]\s*[\w-]*URI\s*=/.test(line.replace(/([:,]URI=)"[^"]+"/, "")))
        throw new Error("This playlist contains an unsupported destination attribute.");
      return line.replace(
        /([:,]URI=)"([^"]+)"/g,
        (_, name: string, uri: string) =>
          `${name}"${to(uri, playlistTag.test(line), isSubtitles || line.includes("TYPE=SUBTITLES"))}"`,
      );
    };
    // Each piece is made when the Device takes it: none waits in memory, and none is made once it has left.
    // A later piece that can't be relayed breaks the answer off. hls.js then drops all of it; FFmpeg plays what came
    // before, which was checked.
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
      headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" },
    });
  }

  const api = {
    // Native decoders always reach a literal loopback address, independently of
    // the UI listener's COUCH_HOST/TLS configuration. This listener serves only
    // the same signed, active playback capabilities as the public relay route.
    async coreOrigin(): Promise<string> {
      if (closed) throw new Error("The media relay is closed.");
      internal ??= serve({
        hostname: "127.0.0.1",
        port: 0,
        maxRequestBodySize: 0,
        fetch: (request) =>
          request.method === "GET" && new URL(request.url).pathname.startsWith("/api/relay/")
            ? api.serve(request)
            : Promise.resolve(new Response(null, { status: 404 })),
        websocket: { maxPayload: 0, open() {}, message() {}, close() {} },
      });
      const listener = await internal;
      if (closed) throw new Error("The media relay is closed.");
      return `http://127.0.0.1:${listener.port}`;
    },
    async close() {
      closed = true;
      relays.clear();
      await (await internal)?.stop();
    },
    // Core's own playlist reads while it prepares a Playback (the master its sound is chosen from)
    // share the relay's reads, so Core and the screens start from one provider session.
    reader:
      (playbackId: string) =>
      (url: string, headers: Record<string, string>, publicNetwork: boolean) =>
        shared(playbackId, renewedAddress(playbackId, url), publicNetwork, headers).then(
          ({ status, url: answered, text, response: { ok } }) => {
            // An answer that isn't a playlist reads as one Core can't use (415).
            const response =
              text === undefined
                ? new Response(null, { status: ok ? 415 : status })
                : new Response(text, {
                    status,
                    headers: { "content-type": "application/vnd.apple.mpegurl" },
                  });
            Object.defineProperty(response, "url", { value: answered });
            return response;
          },
        ),
    // The reporting window names its loaded capability, not another Core or screen relay.
    refused(playbackId: string, source: string) {
      const relay = relayOf(playbackId, source);
      return relay?.playbackId === playbackId ? relay.refused : undefined;
    },
    // What to tell people when a load met one of Couch's own limits, which its Device reads as a refusal.
    limit: (playbackId: string, source: string) => relayOf(playbackId, source)?.limit?.message,
    // Once it plays, a limit it met on the way explains no later error.
    plays(playbackId: string, source: string) {
      const relay = relayOf(playbackId, source);
      if (relay) relay.limit = undefined;
    },
    // Whether a Device's load reads anything straight from its source: a source or audio
    // address of its own, or a relayed playlist whose segments it reads directly.
    direct(playbackId: string, sources: Array<string | undefined>) {
      return sources.some((source) => {
        const address = source ? URL.parse(source) : null;
        if (!address || !/^https?:$/.test(address.protocol)) return false;
        if (!address.pathname.startsWith("/api/relay/")) return true;
        return !!relayOf(playbackId, source!)?.segments.answered;
      });
    },
    // Whether a page may read a load's sound for Web Audio: it was prepared for that, or all of it comes through Core.
    readable(playbackId: string, { source, audioSource }: Pick<Media, "source" | "audioSource">) {
      return (
        [...relays.values()].some(
          (relay) => relay.audioCors && relay.playbackId === playbackId && relay.given === source,
        ) || !api.direct(playbackId, [source, audioSource])
      );
    },
    // Chooses Direct or Pass-through for each stream this Device will fetch, and says whether the source is HLS.
    async prepare<T extends Media>(
      playbackId: string,
      media: T,
      headers: Record<string, string>,
      target: Target | null,
      signal: AbortSignal,
      audioCors = false,
    ): Promise<T> {
      signal.throwIfAborted();
      if (closed) throw new Error("The media relay is closed.");
      if (media.audioManifest && !target)
        target = { origin: await api.coreOrigin(), userAgent: "Couch", relay: true };
      if (!target || (media.mpv && !media.publicNetwork && !media.audioManifest)) {
        if (media.publicNetwork)
          throw new Error("Public media requires a protected playback route.");
        return media;
      }
      // Core and Devices can prepare the same Playback with different upstream
      // headers. One capability per preparation keeps every child on its route.
      // The single source-header map authorizes only the main source's origin;
      // a separate audio URL or redirected playlist cannot expand that trust.
      const relay: Relay = {
        id: randomBytes(16).toString("hex"),
        playbackId,
        credentialOrigin: new URL(media.credentialOrigin ?? media.source).origin,
        // A native player (mpv) would fetch outside Core's pinned request, so it reads only the relay.
        target: media.mpv && media.publicNetwork ? { ...target, relay: true } : target,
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
        // A renewed item's late preparation reads its current address.
        const url = renewedAddress(playbackId, resolved);
        // A web provider's playlist always goes through Core, and its extractor already knows
        // the transport; nothing at all is probed for a target the relay must serve.
        const named =
          (resolved === media.source && !!(media.hls || media.hlsSelection)) ||
          playlistType(null, url);
        const answer =
          relay.publicNetwork && (named || relay.target.relay)
            ? { direct: false, playlist: named }
            : await probe(url, relay, !!media.mpegts || audioCors, signal, publicRequest);
        // Web Audio needs readable audio, including every HLS child; a native media element alone does not.
        return {
          url:
            answer.direct && !relay.target.relay && !(audioCors && answer.playlist)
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
      // Quality changes prepare a new transport before it becomes current.
      for (const [id, saved] of relays)
        if (!current(saved.playbackId) && Date.now() - saved.createdAt > 60_000) relays.delete(id);
      relay.given = source;
      if (audioCors || source !== media.source || audioSource !== media.audioSource)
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
    // GET /api/relay/<playbackId>/<kind>/<signature>?url=<source>
    async serve(request: Request): Promise<Response> {
      const address = new URL(request.url);
      const [playbackId = "", kind = "", signature = ""] = address.pathname.split("/").slice(3);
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
        return new Response(null, { status: 404 });
      const range = request.headers.get("range");
      // The same Playback can have a loopback decoder and multiple browser origins.
      // Keep child links on the origin serving this request, not the last prepared Device.
      const destination: Relay = {
        ...relay,
        target: { ...relay.target, origin: address.origin },
      };
      if (kind === "playlist" && url === relay.source && relay.audioManifest) {
        try {
          return await rewrite(relay.audioManifest.text, relay.audioManifest.url, destination, url);
        } catch {
          return new Response("The media destination could not be read.", { status: 502 });
        }
      }
      const sentHeaders = { ...relayHeaders(relay, url), ...(range ? { range } : {}) };
      const diagnostic = (status: number, response?: Response, failure = false) => {
        const stream =
          url === relay.source ? "main" : url === relay.audioSource ? "audio" : "child";
        const entry = `${stream}:${status}:${failure}`;
        // First answer and distinct failures, bounded per route; never log every range or HLS segment.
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
              : /^bytes=\d{0,16}-\d{0,16}$/.test(sentRange)
                ? sentRange
                : "other",
          headers: mediaHeaders(context?.headers ?? sentHeaders),
        });
      };
      destination.brokeOff = () => diagnostic(502, undefined, true);
      // The last answer stands: a refusal is forgotten once the source answers again.
      const answered = (status: number) =>
        (relay.refused = status >= 400 && status <= 599 && status !== 416 ? status : undefined);
      const playlistResponse = async (text: string, base: string) => {
        // YouTube refreshes child signatures on each master request. Build one
        // standard HLS variant from the exact pair Core selected, retaining
        // its quality and language without comparing fresh signed URLs.
        const selection = url === relay.source ? relay.hlsSelection : undefined;
        if (selection)
          text = `#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="${selection.audio}"\n#EXT-X-STREAM-INF:BANDWIDTH=${selection.bandwidth},AUDIO="audio"\n${selection.video}\n`;
        if (relay.publicNetwork && !/^\uFEFF?#EXTM3U\r?\n/.test(text))
          throw new Error("Invalid HLS playlist.");
        return rewrite(text, base, destination, url);
      };
      let upstream: Response;
      try {
        if (kind === "playlist") {
          const answer = await playlistOf(relay, url);
          diagnostic(answer.status, answer.response);
          answered(answer.status);
          if (!answer.response.ok) return new Response(null, { status: answer.status });
          if (answer.text === undefined) throw new Error("Invalid HLS playlist.");
          if (relay.limit?.url === url) relay.limit = undefined;
          return await playlistResponse(answer.text, answer.url);
        }
        // A file of the item renews like a playlist when it is refused, and a segment when its
        // link is (401, 403, 410): a finished playlist's segments map onto the renewed ones.
        const file = url === relay.source || url === relay.audioSource;
        let address = url;
        const read = () => {
          address = renewedAddress(playbackId, url);
          const expiry = file ? linkExpiry(address) : undefined;
          if (expiry !== undefined && expiry - Date.now() < renewAhead) void renew(relay, address);
          return (relay.publicNetwork ? publicRequest : fetch)(address, {
            headers: { ...relayHeaders(relay, address), ...(range ? { range } : {}) },
            signal: request.signal,
          });
        };
        upstream = await read();
        // A file's 404 is a refusal only when a fresh read repeats it.
        if (file && upstream.status === 404) {
          await upstream.body?.cancel().catch(() => {});
          upstream = await read();
        }
        // An endless stream's segment keeps its refused address: the player reads new ones.
        if (
          refusal(upstream.status, !file) &&
          (await renewedFor(relay, url, address, !file)) &&
          (file || renewedAddress(playbackId, url) !== address)
        ) {
          await upstream.body?.cancel().catch(() => {});
          upstream = await read();
          if (refusal(upstream.status, !file) && relay.renewal) {
            relay.renewal.spent = true;
            if (file) relay.renewal.dead = true;
          }
        } else if (file && refusal(upstream.status) && relay.renewal?.spent)
          relay.renewal.dead = true;
        if (!file && upstream.ok && relay.renewal) relay.renewal.stale = undefined;
        const asked = relay.segments.missing.get(url);
        // Subtitles have no other quality, and hls.js ends the film at once over a 404 of theirs.
        const mayMiss = !file && relay.segments.finished && !relay.segments.subtitles.has(url);
        const missing = () => mayMiss && upstream.status >= 500;
        if (missing() && asked === undefined) {
          await upstream.body?.cancel().catch(() => {});
          await sleep(hiccup, undefined, { signal: request.signal });
          upstream = await read();
        }
        diagnostic(upstream.status, upstream);
        answered(upstream.status);
        if (missing()) {
          await upstream.body?.cancel().catch(() => {});
          relay.segments.missing.set(url, Date.now());
          if (asked !== undefined && Date.now() - asked < asksAgainWithin && relay.given)
            stuck?.(playbackId, relay.given);
          return new Response(null, { status: 404 });
        }
        relay.segments.missing.delete(url);
        let playlist = playlistType(upstream.headers.get("content-type"), upstream.url || url);
        if (relay.publicNetwork && upstream.ok && !playlist) {
          const sniffed = await sniffPlaylist(upstream);
          upstream = sniffed.response;
          playlist = sniffed.playlist;
        }
        if (upstream.ok && playlist)
          return await playlistResponse(
            await playlistText(upstream, request.signal),
            upstream.url || url,
          );
      } catch (error) {
        const message = limitMessage(error);
        if (message) relay.limit = { url, message };
        if (!request.signal.aborted) diagnostic(502, undefined, true);
        return new Response("The media destination could not be read.", { status: 502 });
      }
      const headers = new Headers();
      for (const name of forwarded) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      // Media goes on as it comes. Some servers call a live stream text, and compressing one holds its sound back.
      headers.append("Cache-Control", "no-transform");
      return new Response(upstream.body, { status: upstream.status, headers });
    },
  };
  return api;
}
