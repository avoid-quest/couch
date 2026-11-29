import type { ClientSessionState } from "./session";
import {
  leaveAction,
  soundActions,
  twinName,
  type Choice,
  type ChoiceRow,
  type OutputAction,
  type Row,
} from "./where-it-plays";
import type { GroupMember, MixerGroup } from "../../shared/mixer-groups";

// What applying a Group to the playback in view would change, from the Mixer's own rows (where-it-plays.ts): a group
// asks for nothing a row wouldn't let you change, so a device's consent, an offline device and another device's
// private playback stay as they are. Core checks each change again as it checks the Mixer's.

type Channel = "picture" | "sound";
/** A device's channel, named as its row tells it from another of the same name (twinName). */
type Line = { deviceId: string; name: string; channel: Channel };
/** A channel the group turns on or off, and the programme it takes the device from. */
export type Change = Line & { on: boolean; from?: string };
/** A channel the group can't change: its row's reason in lower case ("offline", "private"), and whether it stays on. */
type Left = Line & { reason: string; stays: boolean };
export type Plan = { same: Line[]; changes: Change[]; left: Left[]; wanted: number };

/**
 * The group's plan for these rows. A channel the media lacks is neither asked nor counted, and while none of the group
 * can play here it takes nothing out, so the playback never goes silent for a group that can't replace it.
 */
export function planGroup(group: MixerGroup, rows: Row[], state: ClientSessionState): Plan {
  const plan: Plan = { same: [], changes: [], left: [], wanted: 0 };
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const source = state.liveSources?.find((item) => item.id === playback?.liveSourceId);
  const lacks = { picture: !!playback?.audioOnly, sound: source?.audio === false };
  for (const row of rows) {
    const member = group.members.find((item) => item.deviceId === row.device.id);
    for (const channel of ["picture", "sound"] as const) {
      if (lacks[channel]) continue;
      const now = row[channel];
      const want = !!member?.[channel],
        line = { deviceId: row.device.id, name: twinName(row.device, state.devices), channel };
      if (want) plan.wanted++;
      // An offline device's channel is on but plays nothing, so it doesn't count as playing as saved.
      if (want && now.on && !row.device.online)
        plan.left.push({ ...line, reason: "offline", stays: true });
      else if (want === now.on) {
        if (want) plan.same.push(line);
      } else if (!now.enabled)
        plan.left.push({ ...line, reason: (now.reason ?? "Private").toLowerCase(), stays: now.on });
      else
        plan.changes.push({
          ...line,
          on: want,
          from: want && !row.output ? takenFrom(row.device.id, state, state.playback) : undefined,
        });
    }
  }
  if (!plan.same.length && !plan.changes.some((change) => change.on)) plan.changes = [];
  return plan;
}

/** The title of the programme other than `except` a device plays now, which the group would take it from. */
function takenFrom(deviceId: string, state: ClientSessionState, except?: string | null) {
  const other = state.playbacks?.find(
    (playback) =>
      playback.id !== except &&
      playback.status !== "idle" &&
      playback.outputs.some((output) => output.deviceId === deviceId),
  );
  return other && (other.title ?? "something else");
}

/**
 * The group's plan for Choose where it plays' choice, which its preview shows before Use this group fills it
 * (groupChoice): members' channels a row can play are turned on, the rest of the choice off, and what a row can't play
 * is left out. As in planGroup, a group none of which can play here changes nothing.
 */
export function planChoice(
  group: MixerGroup,
  rows: ChoiceRow[],
  choice: Choice,
  state: ClientSessionState,
): Plan {
  const plan: Plan = { same: [], changes: [], left: [], wanted: 0 };
  for (const row of rows) {
    const member = group.members.find((item) => item.deviceId === row.device.id);
    for (const channel of ["picture", "sound"] as const) {
      const now = row[channel];
      if (now.reason === "No picture" || now.reason === "No sound") continue;
      const on = !!choice[row.device.id]?.[channel] && now.enabled,
        want = !!member?.[channel],
        line = { deviceId: row.device.id, name: twinName(row.device, state.devices), channel };
      if (want) plan.wanted++;
      if (want === on) {
        if (want) plan.same.push(line);
      } else if (!now.enabled)
        plan.left.push({ ...line, reason: (now.reason ?? "Private").toLowerCase(), stays: false });
      else
        plan.changes.push({
          ...line,
          on: want,
          from: want ? takenFrom(row.device.id, state) : undefined,
        });
    }
  }
  if (!plan.same.length && !plan.changes.some((change) => change.on)) plan.changes = [];
  return plan;
}

/**
 * The chip: "3 of 4" while some of it plays as saved, whatever else plays too; on (✓) while all of it does and applying
 * would change nothing; otherwise nothing.
 */
export function groupStatus(plan: Plan) {
  const on = plan.same.length;
  if (!on || !plan.wanted) return { on: false };
  if (on < plan.wanted) return { on: false, part: `${on} of ${plan.wanted}` };
  return { on: !plan.changes.length };
}

/**
 * The Mixer's changes that apply a plan, one per device, in turn: devices gaining a channel first, so the playback
 * never empties on the way. Each is the action its row would send, with the unmute its sound brings; a device that
 * keeps nothing here leaves as its row's last channel takes it out, a channel the media lacks included. Each names
 * the item the plan was for, so Core refuses it on any other.
 */
export function applySteps(plan: Plan, rows: Row[], playbackId: string) {
  const ids = [...new Set(plan.changes.map((change) => change.deviceId))];
  const gains = (id: string) => plan.changes.some((change) => change.deviceId === id && change.on);
  return ids
    .sort((a, b) => Number(gains(b)) - Number(gains(a)))
    .map((id) => {
      const row = rows.find((item) => item.device.id === id)!;
      const changes = plan.changes.filter((change) => change.deviceId === id);
      const picture = changes.find((change) => change.channel === "picture"),
        sound = changes.find((change) => change.channel === "sound");
      const leaves =
        !!row.output &&
        !gains(id) &&
        (["picture", "sound"] as const).every(
          (channel) => !row[channel].on || changes.some((change) => change.channel === channel),
        );
      const action: OutputAction = leaves
        ? leaveAction(id, row.output)
        : {
            type: "output",
            deviceId: id,
            ...(picture ? { picture: picture.on } : {}),
            ...(sound ? { level: sound.on ? row.device.volume || 50 : 0 } : {}),
          };
      // What Undo puts back: these changes, and a channel the leave took that the media hides (a radio's picture).
      const hidden = (["picture", "sound"] as const)
        .filter(
          (channel) =>
            leaves && row.output![channel] && !changes.some((change) => change.channel === channel),
        )
        .map((channel) => ({ deviceId: id, name: row.device.name, channel, on: false }));
      return {
        changes,
        undone: [...changes, ...hidden],
        gains: gains(id),
        actions: soundActions(row, { ...action, playbackId }),
      };
    });
}

/**
 * What puts back a group's applied changes, from the rows as they are now: each channel it changed, turned back exactly
 * (a hidden radio picture included), devices regaining a channel first. Unlike Apply, nothing here leaves whole.
 */
export function undoSteps(applied: Change[], rows: Row[], playbackId: string) {
  const inverse = applied.map((change) => ({ ...change, on: !change.on }));
  const gains = (id: string) => inverse.some((change) => change.deviceId === id && change.on);
  return [...new Set(inverse.map((change) => change.deviceId))]
    .sort((a, b) => Number(gains(b)) - Number(gains(a)))
    .flatMap((id) => {
      const row = rows.find((item) => item.device.id === id);
      if (!row) return [];
      const changes = inverse.filter((change) => change.deviceId === id);
      const picture = changes.find((change) => change.channel === "picture"),
        sound = changes.find((change) => change.channel === "sound");
      const action: OutputAction = {
        type: "output",
        deviceId: id,
        ...(picture ? { picture: picture.on } : {}),
        ...(sound ? { level: sound.on ? row.device.volume || 50 : 0 } : {}),
      };
      return [{ changes, actions: soundActions(row, { ...action, playbackId }) }];
    });
}

/** "Bedroom TV sound", "Speakers picture and sound": each device once, its channels together. */
export function channelNames(lines: Line[]) {
  const named = new Map<string, { name: string; channels: Channel[] }>();
  for (const line of lines) {
    const entry = named.get(line.deviceId) ?? { name: line.name, channels: [] };
    entry.channels.push(line.channel);
    named.set(line.deviceId, entry);
  }
  return [...named.values()].map(({ name, channels }) => `${name} ${channels.join(" and ")}`);
}

/** "A, B and C". */
export const listed = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** The group the Mixer saves from a playback's rows: each device with what it plays here. */
export const membersOf = (rows: Row[]): GroupMember[] =>
  rows
    .filter((row) => row.picture.on || row.sound.on)
    .map((row) => ({ deviceId: row.device.id, picture: row.picture.on, sound: row.sound.on }));

/**
 * A group as Choose where it plays' choice: each member's channels its row can play now, and the rest it leaves out
 * ("Bedroom TV sound (offline)"). What the item lacks is no one's to leave out, so it isn't said.
 */
export function groupChoice(group: MixerGroup, rows: ChoiceRow[]) {
  const choice: Choice = {},
    left: string[] = [];
  for (const member of group.members) {
    const row = rows.find((item) => item.device.id === member.deviceId);
    if (!row) continue;
    const picture = member.picture && row.picture.enabled,
      sound = member.sound && row.sound.enabled;
    if (picture || sound) choice[member.deviceId] = { picture, sound };
    for (const channel of ["picture", "sound"] as const) {
      const reason = row[channel].reason;
      if (member[channel] && reason && reason !== "No picture" && reason !== "No sound")
        left.push(`${row.device.name} ${channel} (${reason.toLowerCase()})`);
    }
  }
  return { choice, left };
}
