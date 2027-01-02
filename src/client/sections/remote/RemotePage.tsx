import {
  ButtonLink,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { SendHorizontal } from "lucide-react";
import { useEffect, useState } from "react";

import { unpaired } from "@/api/client";
import { devicesQuery } from "@/api/devices";
import { entryShape } from "@/art-shape";
import { ContentLink } from "@/components/ContentLink";
import { CouchPlayer } from "@/components/CouchPlayer";
import { CoverFrame, MediaArtwork } from "@/components/MediaArtwork";
import { MediaContext } from "@/components/MediaContext";
import { PageHeader } from "@/components/PageHeader";
import {
  PlaybackTimeline,
  PlaybackTransport,
  PlaybackVolume,
  useEndTime,
} from "@/components/PlaybackTransport";
import { RemotePad } from "@/components/RemotePad";
import { SelectList } from "@/components/SelectList";
import { queueItemLocation } from "@/detail-navigation";
import { metaLine } from "@/media-caption";
import { playbackStatus, statusLine } from "@/playback-status";
import { chapterAt } from "@/sections/now/player-presentation";
import { UpNextButton } from "@/sections/now/UpNextButton";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { useShell } from "@/sections/shell/AppShell";
import { usePlaybackClock } from "@/session/playback-clock";
import type { ClientSessionState } from "@/session/session";
import { useSessionGate } from "@/session/session-context";
import { useStateFor } from "@/state-for";

import type { Action } from "../../../shared/protocol";
import type { RemoteTextField } from "../../../shared/remote";
import { typedFor, type Typed } from "./typed";

function Timeline({
  state,
  connected,
}: {
  state: ClientSessionState;
  connected: boolean;
}) {
  const { position } = usePlaybackClock();
  const says = metaLine(
    chapterAt(state.player.chapters, position).name,
    useEndTime(state)
  );
  return (
    <div className="relative">
      <PlaybackTimeline state={state} connected={connected} times="below" />
      <p className="text-body text-muted-foreground pointer-events-none absolute inset-x-16 bottom-0 truncate text-center">
        {says}
      </p>
    </div>
  );
}

function RemoteText({
  field,
  connected,
  send,
}: {
  field: RemoteTextField | null;
  connected: boolean;
  send: (token: string, text: string, submit: boolean) => Promise<boolean>;
}) {
  const [typed, setTyped] = useState<Typed | null>(null);
  const [pending, setPending] = useState(false);
  const own = typedFor(typed, field);
  if (own !== typed) setTyped(own);
  else if (!connected && !field && typed?.token)
    setTyped({ ...typed, token: null });
  if (!field) return null;
  const { kind, token } = field;
  const text = own?.text ?? field.value;
  return (
    <form
      className="w-full"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        await send(token, text, field.submit).finally(() => setPending(false));
      }}
    >
      <InputGroup className="min-h-11">
        <InputGroupInput
          aria-label={`Type in ${field.label} on the TV`}
          placeholder={field.label}
          value={text}
          maxLength={field.maxLength}
          onChange={(event) =>
            setTyped({ kind, token, text: event.target.value })
          }
          enterKeyHint="send"
          autoComplete="off"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="submit"
            size="icon-sm"
            className="min-h-11 min-w-11"
            aria-label="Send"
            disabled={pending}
          >
            <SendHorizontal aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

type TvDevice = NonNullable<ClientSessionState["devices"]>[number];

const pickTvId = (
  tvs: TvDevice[],
  chosen: string | null,
  controlling: string | undefined,
  lastSeen: (id: string) => number
) =>
  tvs.find((tv) => tv.id === chosen)?.id ??
  tvs.find((tv) => tv.id === controlling)?.id ??
  tvs.find((tv) => tv.online)?.id ??
  [...tvs].toSorted((a, b) => lastSeen(b.id) - lastSeen(a.id))[0]?.id;

const tvStatusMessage = ({
  target,
  connected,
  allowed,
  ready,
}: {
  target?: TvDevice;
  connected: boolean;
  allowed: boolean;
  ready: boolean;
}) => {
  if (!target) return "Pair a TV with this Couch to use Remote.";
  if (!connected) return "Reconnecting to Couch…";
  if (!target.online) return `${target.name} is off.`;
  if (!allowed)
    return `${target.name} is private. On the TV, turn on Speakers or Screen in Settings → This TV.`;
  return !ready ? "Selecting TV…" : undefined;
};

function RemoteTvSelect({
  tvs,
  targetId,
  target,
  connected,
  onChoose,
}: {
  tvs: TvDevice[];
  targetId?: string;
  target?: TvDevice;
  connected: boolean;
  onChoose: (id: string) => void;
}) {
  if (tvs.length <= 1)
    return (
      <p className="text-body min-w-0 font-medium break-words">
        {target?.name ?? "No TV connected"}
      </p>
    );
  return (
    <Select
      value={targetId}
      onValueChange={(value) => {
        if (value) onChoose(value);
      }}
      disabled={!connected}
    >
      <SelectTrigger aria-label="TV to control" className="min-h-11 w-full">
        <SelectValue placeholder="Choose a TV" />
      </SelectTrigger>
      <SelectList>
        {tvs.map((tv) => {
          const isPrivate = !(tv.sharing?.audio || tv.sharing?.video);
          return (
            <SelectItem
              key={tv.id}
              value={tv.id}
              className="min-h-11"
              disabled={!tv.online || isPrivate}
            >
              {tv.name}
              {!tv.online ? ", Off" : isPrivate ? ", Private" : ""}
            </SelectItem>
          );
        })}
      </SelectList>
    </Select>
  );
}

function RemotePlayback({
  target,
  state,
  ready,
  hasCredentials,
  send,
  onOpenQueue,
}: {
  target: TvDevice;
  state: ClientSessionState | null;
  ready: boolean;
  hasCredentials: boolean;
  send: (action: Action) => Promise<boolean>;
  onOpenQueue: () => void;
}) {
  const { title, episode, byline, artwork, station } = useWhatPlays();
  const current = ready
    ? state?.queue.find((entry) => entry.id === state.currentEntryId)
    : undefined;
  const status = statusLine(playbackStatus(state, ready));
  const volumeState = state
    ? {
        ...state,
        outputs: [{ deviceId: target.id, sound: true, picture: false }],
        systemAudio: undefined,
        player: { ...state.player, volume: target.volume },
      }
    : null;
  return (
    <section className="grid gap-1.5" aria-label={`Playback on ${target.name}`}>
      {current && state && hasCredentials && (
        <CouchPlayer state={state} run={send}>
          <div className="flex items-center gap-3">
            <CoverFrame
              shape={entryShape(current)}
              thumbnail={artwork.thumbnail}
              images={artwork.images}
              className="cover-h-12 cover-w-19 rounded-sm"
            >
              <MediaArtwork {...artwork} />
            </CoverFrame>
            <div className="min-w-0 flex-1">
              <h2 className="text-body truncate">
                <ContentLink
                  href={queueItemLocation(current)}
                  className="no-underline hover:underline"
                >
                  {title}
                </ContentLink>
              </h2>
              <output className="text-meta text-soft block truncate">
                {status || episode || byline || (
                  <MediaContext
                    creator={current.creator}
                    collection={current.collection}
                    radio={station}
                    className="text-meta flex-nowrap"
                  />
                )}
              </output>
            </div>
            <PlaybackTransport
              state={state}
              connected={ready}
              run={send}
              asksHere={false}
            />
          </div>
          <Timeline state={state} connected={ready} />
        </CouchPlayer>
      )}
      <div className="flex items-center gap-2">
        {volumeState && (
          <PlaybackVolume
            targetDeviceId={target.id}
            state={volumeState}
            connected={ready && target.sharing?.audio === true}
            run={(action) =>
              send(
                action.type === "volume" || action.type === "mute"
                  ? { ...action, deviceId: target.id }
                  : action
              )
            }
            className="flex-1"
          />
        )}
        <UpNextButton state={ready ? state : null} onClick={onOpenQueue} />
      </div>
    </section>
  );
}

const isTvShared = (target: TvDevice | undefined) =>
  !!target &&
  (target.sharing?.audio === true || target.sharing?.video === true);

const shouldLoadSeenDevices = (
  connected: boolean,
  hasCredentials: boolean,
  tvs: TvDevice[]
) =>
  connected && hasCredentials && tvs.length > 1 && !tvs.some((tv) => tv.online);

function useRemoteTarget() {
  const { state, connected, tvPresentation, credentials, run } =
    useSessionGate();
  const tvs = state?.devices?.filter((device) => device.tv) ?? [];
  const seen = useQuery({
    ...devicesQuery(credentials ?? unpaired),
    enabled: shouldLoadSeenDevices(connected, !!credentials, tvs),
  });
  const lastSeen = (id: string) =>
    seen.data?.find((device) => device.id === id)?.lastSeenAt ?? 0;
  const asked = useSearch({ from: "/remote" }).tv;
  const [chosen, setChosen] = useState(asked ?? null);
  const targetId = pickTvId(tvs, chosen, state?.controlling, lastSeen);
  const target = tvs.find((tv) => tv.id === targetId);
  const allowed = isTvShared(target);
  const mayControl =
    connected && !!target?.online && allowed && !tvPresentation;
  const [isBound, setIsBound] = useStateFor(
    mayControl ? targetId : null,
    () => false
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core hands this device the TV, and takes it back with the page.
  useEffect(() => {
    if (!targetId || !mayControl) return;
    let current = true;
    void run({ type: "control", deviceId: targetId }).then((ok) => {
      if (!current || !ok) return;
      setChosen(targetId);
      setIsBound(true);
    });
    return () => {
      current = false;
    };
  }, [targetId, mayControl, run, setIsBound]);
  const ready = mayControl && isBound && state?.controlling === targetId;
  const send = (action: Action) =>
    ready && targetId ? run(action, targetId) : Promise.resolve(false);
  return {
    state,
    connected,
    tvPresentation,
    credentials,
    tvs,
    targetId,
    target,
    allowed,
    ready,
    setChosen,
    send,
  };
}

export function RemotePage() {
  const shell = useShell();
  const {
    state,
    connected,
    tvPresentation,
    credentials,
    tvs,
    targetId,
    target,
    allowed,
    ready,
    setChosen,
    send,
  } = useRemoteTarget();
  if (tvPresentation)
    return (
      <>
        <PageHeader title="Remote" hidden />
        <p>Open Remote on a paired phone or computer to control this TV.</p>
      </>
    );
  return (
    <div data-remote-page className="mx-auto grid w-full max-w-sm gap-5">
      <PageHeader title="Remote" hidden />
      <div className="grid gap-1">
        <RemoteTvSelect
          tvs={tvs}
          targetId={targetId}
          target={target}
          connected={connected}
          onChoose={setChosen}
        />
        <div className="flex min-h-11 items-center">
          {target && (
            <RemoteText
              key={target.id}
              field={(ready && state?.textField) || null}
              connected={ready}
              send={(token, text, submit) =>
                send({ type: "text", deviceId: target.id, token, text, submit })
              }
            />
          )}
          <output className="text-muted-foreground block text-sm empty:hidden">
            {tvStatusMessage({ target, connected, allowed, ready })}
          </output>
        </div>
      </div>
      {target ? (
        <>
          <RemotePad
            connected={ready}
            onNavigate={(key) =>
              send({ type: "navigate", deviceId: target.id, key })
            }
          />
          <RemotePlayback
            target={target}
            state={state}
            ready={ready}
            hasCredentials={!!credentials}
            send={send}
            onOpenQueue={() => shell.openPlayer("queue", targetId)}
          />
        </>
      ) : (
        <ButtonLink
          variant="secondary"
          className="justify-self-start"
          render={<Link to="/settings/couch/devices" />}
        >
          Open Devices
        </ButtonLink>
      )}
    </div>
  );
}
