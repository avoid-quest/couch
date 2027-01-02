import { timingSafeEqual } from "node:crypto";

import { SecureRandom } from "effect/crypto";

import type {
  LiveMetadata,
  LivePeer,
  LiveSignalMessage,
  LiveSource,
} from "../shared/live-input";
import { present } from "../shared/present";
import type {
  Action,
  PlaybackCommand,
  ServerMessage,
} from "../shared/protocol";
import type { Forwarder } from "./live-forward";

type Load = Extract<PlaybackCommand, { type: "load" }>;
type Receiver<Socket> = {
  socket: Socket;
  deviceId: string;
  picture: boolean;
  sound: boolean;
  volume: number;
  relay?: string;
};
type Publication<Socket> = {
  source: LiveSource;
  startedAt: number;
  owner?: Socket;
  uploadToken?: string;
  relayed: Set<string>;
  uploadId?: string;
  uplink?: string;
  direct?: boolean;
};
type Peer<Socket> = LivePeer & {
  publisher?: Socket;
  receiver: Socket;
  sourceId: string;
  playbackId: string;
  loadId: string;
  volume: number;
  relay?: string;
  forwarded?: boolean;
};
const metadata = (value: LiveMetadata) => ({
  title: value.title?.trim() || undefined,
  description: value.description?.trim() || undefined,
});

export function createLiveInputs<Socket>(options: {
  deviceOf: (socket: Socket) => string;
  nameOf: (id: string) => string;
  send: (socket: Socket, message: ServerMessage) => void;
  ended: (source: LiveSource, publisherName?: string) => void;
  changed: () => void;
  forwarder?: Pick<
    Forwarder,
    "available" | "uplink" | "downlink" | "signal" | "close"
  >;
  reroute?: (sourceId: string) => void;
}) {
  const sources = new Map<string, Publication<Socket>>();
  const peers = new Map<string, Peer<Socket>>();
  const forwards = (publication: Publication<Socket>) =>
    !!publication.owner &&
    !publication.direct &&
    !!options.forwarder?.available();
  const uplinkOf = (peerId: string) =>
    [...sources.values()].find((publication) => publication.uplink === peerId);
  const closeUplink = (publication: Publication<Socket>) => {
    if (publication.uplink) options.forwarder?.close(publication.uplink);
    publication.uplink = undefined;
  };
  const announcements = new Set<string>();
  let announcing: ReturnType<typeof setImmediate> | undefined;
  const announce = (sourceId: string) => {
    announcements.add(sourceId);
    announcing ??= setImmediate(() => {
      announcing = undefined;
      const changed = [...announcements];
      announcements.clear();
      for (const changedId of changed) {
        const publication = sources.get(changedId);
        const own = [...peers.values()].filter(
          (peer) => peer.sourceId === changedId
        );
        if (publication && !own.some((peer) => peer.forwarded))
          closeUplink(publication);
        if (publication?.owner)
          options.send(publication.owner, {
            type: "livePeers",
            sourceId: changedId,
            upload: !!publication.uploadId,
            uploadId: publication.uploadId,
            peers: [
              ...(publication.uplink
                ? [
                    {
                      peerId: publication.uplink,
                      deviceId: "",
                      picture: publication.source.video,
                      sound: publication.source.audio,
                    },
                  ]
                : []),
              ...own
                .filter((peer) => !peer.relay && !peer.forwarded)
                .map(({ peerId, deviceId, picture, sound }) => ({
                  peerId,
                  deviceId,
                  picture,
                  sound,
                })),
            ],
          });
      }
    });
  };
  const dropPeer = (peer: Peer<Socket>) => {
    peers.delete(peer.peerId);
    if (peer.forwarded) options.forwarder?.close(peer.peerId);
  };
  const removePeer = (peer: Peer<Socket>) => {
    dropPeer(peer);
    options.send(peer.receiver, { type: "player", command: { type: "stop" } });
  };
  const end = (sourceId: string, publisherName?: string) => {
    const publication = sources.get(sourceId);
    if (!publication) return;
    sources.delete(sourceId);
    announcements.delete(sourceId);
    options.ended(publication.source, publisherName);
    for (const peer of [...peers.values()])
      if (peer.sourceId === sourceId) removePeer(peer);
    closeUplink(publication);
    if (publication.owner)
      options.send(publication.owner, {
        type: "livePeers",
        sourceId,
        upload: false,
        peers: [],
      });
    options.changed();
  };
  const join = (
    receiver: Receiver<Socket>,
    publication: Publication<Socket>,
    playbackId: string,
    load: Load,
    forwarded: boolean
  ) => {
    const peer: Peer<Socket> = {
      peerId: SecureRandom.uuidV4Unsafe(),
      deviceId: receiver.deviceId,
      picture: receiver.picture,
      sound: receiver.sound,
      publisher: forwarded && !receiver.relay ? undefined : publication.owner,
      receiver: receiver.socket,
      sourceId: publication.source.id,
      playbackId,
      loadId: load.playbackId,
      volume: receiver.volume,
      relay: receiver.relay,
      forwarded: forwarded && !receiver.relay,
    };
    peers.set(peer.peerId, peer);
    return peer;
  };
  const playRelayed = (peer: Peer<Socket>, source: string, load: Load) => {
    options.send(peer.receiver, {
      type: "player",
      command: { ...load, source, hls: true, paused: load.paused ?? false },
    });
    options.send(peer.receiver, {
      type: "player",
      command: { type: "volume", volume: peer.volume },
    });
  };
  const playLive = (
    peer: Peer<Socket>,
    publication: Publication<Socket>,
    load: Load
  ) => {
    if (peer.forwarded) {
      const forwarder = present(options.forwarder, "Couch's forwarding relay");
      if (!publication.uplink) {
        publication.uplink = SecureRandom.uuidV4Unsafe();
        forwarder.uplink(
          publication.uplink,
          peer.sourceId,
          publication.source.video,
          publication.source.audio
        );
      }
      forwarder.downlink(peer.peerId, peer.sourceId, peer.picture, peer.sound);
    }
    options.send(peer.receiver, {
      type: "player",
      command: {
        ...load,
        source: "",
        hls: undefined,
        liveSourceId: peer.sourceId,
        livePeerId: peer.peerId,
        liveOutput: {
          picture: peer.picture,
          sound: peer.sound,
          volume: peer.volume,
        },
        paused: load.paused ?? false,
      },
    });
  };
  return {
    sources: () =>
      [...sources.values()].map((publication) => publication.source),
    source: (sourceId: string) => sources.get(sourceId)?.source,
    position: (sourceId: string) => {
      const publication = sources.get(sourceId);
      return publication
        ? (performance.now() - publication.startedAt) / 1000
        : 0;
    },
    publish(
      socket: Socket,
      action: Extract<Action, { type: "publishLive" }>
    ): LiveSource {
      if (sources.has(action.sourceId))
        throw new Error("That live source already exists.");
      for (const [sourceId, publication] of sources)
        if (publication.owner === socket) end(sourceId);
      const deviceId = options.deviceOf(socket);
      const label =
        action.kind === "microphone"
          ? "Audio input"
          : action.kind === "system-audio"
            ? "System audio"
            : "Screen";
      const source: LiveSource = {
        id: action.sourceId,
        deviceId,
        name: action.name?.trim() || `${options.nameOf(deviceId)} · ${label}`,
        kind: action.kind,
        audio: action.audio,
        video: action.video,
        ...(action.intent ? { intent: action.intent } : {}),
        ...(action.audioDelivery
          ? { audioDelivery: action.audioDelivery }
          : {}),
      };
      source.startedAt = Date.now();
      if (action.intent === "live")
        source.metadata = metadata(action.metadata ?? {});
      sources.set(source.id, {
        source,
        startedAt: performance.now(),
        owner: socket,
        uploadToken: action.uploadToken,
        relayed: new Set(),
      });
      options.changed();
      return source;
    },
    updateMetadata(socket: Socket, sourceId: string, patch: LiveMetadata) {
      const publication = sources.get(sourceId);
      if (!publication) throw new Error("That isn't shared anymore.");
      if (publication.owner !== socket)
        throw new Error("Only the window that shares this can change it.");
      publication.source.metadata = metadata({
        ...publication.source.metadata,
        ...patch,
      });
      options.changed();
      return publication.source;
    },
    host(source: LiveSource) {
      if (sources.has(source.id))
        throw new Error("That live source already exists.");
      sources.set(source.id, {
        source,
        startedAt: performance.now(),
        relayed: new Set(),
      });
      options.changed();
    },
    unhost(sourceId: string) {
      const publication = sources.get(sourceId);
      if (publication && !publication.owner) end(sourceId);
    },
    hosted: (sourceId: string) => {
      const publication = sources.get(sourceId);
      return !!publication && !publication.owner;
    },
    acceptsUpload(
      sourceId: string,
      deviceId: string,
      key: string,
      uploadId?: string
    ) {
      const publication = sources.get(sourceId);
      if (!publication?.uploadToken || publication.source.deviceId !== deviceId)
        return false;
      if (
        publication.source.audioDelivery === "pcm" &&
        (!uploadId || publication.uploadId !== uploadId)
      )
        return false;
      const expected = Buffer.from(publication.uploadToken),
        supplied = Buffer.from(key);
      return (
        expected.length === supplied.length &&
        timingSafeEqual(expected, supplied)
      );
    },
    acceptsUploadFailure(socket: Socket, sourceId: string, uploadId: string) {
      const publication = sources.get(sourceId);
      if (!publication) return false;
      if (publication.owner !== socket)
        throw new Error("Only the window that shares this can stop it.");
      return publication.uploadId === uploadId;
    },
    upload(sourceId: string, upload: boolean) {
      const publication = sources.get(sourceId);
      if (!publication || !!publication.uploadId === upload) return;
      publication.uploadId = upload ? SecureRandom.uuidV4Unsafe() : undefined;
      announce(sourceId);
    },
    end(socket: Socket, sourceId: string) {
      const source = sources.get(sourceId);
      if (!source) return;
      if (source.owner !== socket)
        throw new Error("Only the window that shares this can stop it.");
      end(sourceId);
    },
    route(
      playbackId: string,
      sourceId: string,
      load: Load | undefined,
      receivers: Receiver<Socket>[]
    ) {
      const publication = sources.get(sourceId);
      const wanted = publication && load ? receivers : [];
      const forwarded = !!publication && forwards(publication);
      const changed = new Set<string>();
      for (const peer of [...peers.values()])
        if (
          peer.playbackId === playbackId &&
          (!wanted.some(
            (receiver) =>
              receiver.socket === peer.receiver &&
              receiver.picture === peer.picture &&
              receiver.sound === peer.sound &&
              receiver.relay === peer.relay
          ) ||
            !!peer.forwarded !== (forwarded && !peer.relay) ||
            peer.loadId !== load?.playbackId ||
            peer.sourceId !== sourceId)
        ) {
          removePeer(peer);
          changed.add(peer.sourceId);
        }
      if (publication && load)
        for (const receiver of wanted) {
          const existing = [...peers.values()].find(
            (peer) =>
              peer.playbackId === playbackId &&
              peer.receiver === receiver.socket
          );
          if (existing) {
            if (existing.volume !== receiver.volume) {
              existing.volume = receiver.volume;
              options.send(receiver.socket, {
                type: "player",
                command: { type: "volume", volume: receiver.volume },
              });
            }
            continue;
          }
          const peer = join(receiver, publication, playbackId, load, forwarded);
          if (peer.relay) playRelayed(peer, peer.relay, load);
          else {
            playLive(peer, publication, load);
            changed.add(sourceId);
          }
        }
      for (const id of changed) announce(id);
    },
    receive(socket: Socket, message: LiveSignalMessage) {
      const peer = peers.get(message.peerId);
      const uplink = peer ? undefined : uplinkOf(message.peerId);
      if (uplink) {
        if (uplink.owner !== socket)
          throw new Error("This connection has no live peer permission.");
        options.forwarder?.signal(message.peerId, message.signal);
        return;
      }
      if (!peer) return;
      if (peer.publisher !== socket && peer.receiver !== socket)
        throw new Error("This connection has no live peer permission.");
      if (peer.forwarded) {
        options.forwarder?.signal(message.peerId, message.signal);
        return;
      }
      const other = peer.publisher === socket ? peer.receiver : peer.publisher;
      if (other) options.send(other, message);
    },
    forwarded(peerId: string, signal: LiveSignalMessage["signal"]) {
      const peer = peers.get(peerId),
        owner = peer ? peer.receiver : uplinkOf(peerId)?.owner;
      if (owner) options.send(owner, { type: "liveSignal", peerId, signal });
    },
    unreachable(socket: Socket | undefined, peerId: string) {
      const uplink = peers.has(peerId) ? undefined : uplinkOf(peerId);
      if (uplink) {
        if (socket !== undefined && uplink.owner !== socket)
          throw new Error("This connection has no live peer permission.");
        uplink.direct = true;
        closeUplink(uplink);
        options.reroute?.(uplink.source.id);
        return;
      }
      const peer = peers.get(peerId);
      if (!peer) return;
      if (
        socket !== undefined &&
        peer.publisher !== socket &&
        peer.receiver !== socket
      )
        throw new Error("This connection has no live peer permission.");
      sources.get(peer.sourceId)?.relayed.add(peer.deviceId);
      dropPeer(peer);
      announce(peer.sourceId);
      return peer;
    },
    relayed: (sourceId: string, deviceId: string) => {
      const publication = sources.get(sourceId);
      return (
        !!publication &&
        (!publication.owner || publication.relayed.has(deviceId))
      );
    },
    receivers: (playbackId: string) =>
      [...peers.values()]
        .filter((peer) => peer.playbackId === playbackId)
        .map((peer) => peer.receiver),
    closePlayback(playbackId: string, deviceId?: string) {
      const changed = new Set<string>();
      for (const peer of [...peers.values()])
        if (
          peer.playbackId === playbackId &&
          (!deviceId || peer.deviceId === deviceId)
        ) {
          removePeer(peer);
          changed.add(peer.sourceId);
        }
      for (const sourceId of changed) announce(sourceId);
    },
    disconnect(socket: Socket, publisherName?: string) {
      for (const [sourceId, publication] of [...sources])
        if (publication.owner === socket) end(sourceId, publisherName);
      const changed = new Set<string>();
      for (const peer of [...peers.values()])
        if (peer.receiver === socket) {
          dropPeer(peer);
          changed.add(peer.sourceId);
        }
      for (const sourceId of changed) announce(sourceId);
    },
    close() {
      clearImmediate(announcing);
      announcing = undefined;
      announcements.clear();
      for (const sourceId of [...sources.keys()]) end(sourceId);
    },
  };
}
