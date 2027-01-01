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

import type { Action } from "../../../shared/protocol";
import type { RemoteTextField } from "../../../shared/remote";
import { typedFor, type Typed } from "./typed";

export function RemotePage() {
  const { state, connected, tvPresentation, credentials, run } =
    useSessionGate();
  const shell = useShell();
  const { title, episode, byline, artwork, station } = useWhatPlays();
  const tvs = state?.devices?.filter((device) => device.tv) ?? [];
  const seen = useQuery({
    ...devicesQuery(credentials ?? { origin: "", token: "" }),
    enabled:
      connected &&
      !!credentials &&
      tvs.length > 1 &&
      !tvs.some((tv) => tv.online),
  });
  const lastSeen = (id: string) =>
    seen.data?.find((device) => device.id === id)?.lastSeenAt ?? 0;
  const asked = useSearch({ from: "/remote" }).tv;
  const [chosen, setChosen] = useState(asked ?? null);
  const targetId =
    tvs.find((tv) => tv.id === chosen)?.id ??
    tvs.find((tv) => tv.id === state?.controlling)?.id ??
    tvs.find((tv) => tv.online)?.id ??
    [...tvs].sort((a, b) => lastSeen(b.id) - lastSeen(a.id))[0]?.id;
  const target = tvs.find((tv) => tv.id === targetId);
  const allowed =
    !!target &&
    (target.sharing?.audio === true || target.sharing?.video === true);
  const [binding, setBinding] = useState<string | null>(null);
  useEffect(() => {
    if (
      !targetId ||
      !connected ||
      !target?.online ||
      !allowed ||
      tvPresentation
    ) {
      setBinding(null);
      return;
    }
    let current = true;
    setBinding(null);
    void run({ type: "control", deviceId: targetId }).then((ok) => {
      if (current && ok) {
        setChosen(targetId);
        setBinding(targetId);
      }
    });
    return () => {
      current = false;
    };
  }, [
    targetId,
    connected,
    target?.online,
    allowed,
    credentials?.origin,
    credentials?.token,
    tvPresentation,
    run,
  ]);
  const ready =
    connected &&
    allowed &&
    !!target?.online &&
    binding === targetId &&
    state?.controlling === targetId;
  const send = (action: Action) =>
    ready && targetId ? run(action, targetId) : Promise.resolve(false);
  const current = ready
    ? state?.queue.find((entry) => entry.id === state.currentEntryId)
    : undefined;
  const status = statusLine(playbackStatus(state, ready));
  const volumeState =
    state && target
      ? {
          ...state,
          outputs: [{ deviceId: target.id, sound: true, picture: false }],
          systemAudio: undefined,
          player: { ...state.player, volume: target.volume },
        }
      : null;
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
        {tvs.length > 1 ? (
          <Select
            value={targetId}
            onValueChange={(value) => {
              if (!value) return;
              setBinding(null);
              setChosen(value);
            }}
            disabled={!connected}
          >
            <SelectTrigger
              aria-label="TV to control"
              className="min-h-11 w-full"
            >
              <SelectValue placeholder="Choose a TV" />
            </SelectTrigger>
            <SelectList>
              {tvs.map((tv) => (
                <SelectItem
                  key={tv.id}
                  value={tv.id}
                  className="min-h-11"
                  disabled={
                    !tv.online || !(tv.sharing?.audio || tv.sharing?.video)
                  }
                >
                  {tv.name}
                  {!tv.online
                    ? ", Off"
                    : !(tv.sharing?.audio || tv.sharing?.video)
                      ? ", Private"
                      : ""}
                </SelectItem>
              ))}
            </SelectList>
          </Select>
        ) : (
          <p className="text-body min-w-0 font-medium break-words">
            {target?.name ?? "No TV connected"}
          </p>
        )}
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
          <p
            className="text-muted-foreground text-sm empty:hidden"
            role="status"
          >
            {!target
              ? "Pair a TV with this Couch to use Remote."
              : !connected
                ? "Reconnecting to Couch…"
                : !target.online
                  ? `${target.name} is off.`
                  : !allowed
                    ? `${target.name} is private. On the TV, turn on Speakers or Screen in Settings → This TV.`
                    : !ready && "Selecting TV…"}
          </p>
        </div>
      </div>
      {target && (
        <>
          <RemotePad
            connected={ready}
            onNavigate={(key) =>
              send({ type: "navigate", deviceId: target.id, key })
            }
          />
          <section
            className="grid gap-1.5"
            aria-label={`Playback on ${target.name}`}
          >
            {current && state && credentials && (
              <CouchPlayer state={state} run={send}>
                <div className="flex items-center gap-3">
                  <CoverFrame
                    shape={entryShape(current)}
                    thumbnail={artwork.thumbnail}
                    images={artwork.images}
                    className="rounded-sm [--cover-h:3rem] [--cover-w:4.75rem]"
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
                    <div role="status" className="text-meta text-soft truncate">
                      {status || episode || byline || (
                        <MediaContext
                          creator={current.creator}
                          collection={current.collection}
                          radio={station}
                          className="text-meta flex-nowrap"
                        />
                      )}
                    </div>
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
              <UpNextButton
                state={ready ? state : null}
                onClick={() => shell.openPlayer("queue", targetId)}
              />
            </div>
          </section>
        </>
      )}
      {!target && (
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
      <PlaybackTimeline
        state={state}
        connected={connected}
        times="below"
        timesClassName="text-sm"
      />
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
  useEffect(() => {
    if (!connected) setTyped((last) => last && { ...last, token: null });
  }, [connected]);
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
        await send(token, text, !!field.submit).finally(() =>
          setPending(false)
        );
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
