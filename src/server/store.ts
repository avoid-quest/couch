import { Identity } from "@sonn-audio/node-sendspin";
import {
  defaultLiveAudioSettings,
  isLiveAudioSettings,
  type LiveAudioSettings,
} from "../shared/audio-settings";
import type { LiveRelay } from "../shared/live-relay";
import { streamingCommunityOrigin } from "../shared/streamingcommunity";
import { setupSteps, type SetupStep } from "../shared/setup";
import { openSaved } from "./saved-order";
import { markWatched } from "./watched";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";
import type {
  Action,
  DeviceGroup,
  PlaybackPreferences,
  ProfilePlaybackPreferences,
  QueueEntry,
} from "../shared/protocol";
import { continueFrom, type HistoryItem, type WatchingProfile } from "../shared/viewing";
import { defaultDeviceName, isDeviceId, UNNAMED_COUCH, type Device } from "../shared/devices";
import { ControllerError, deviceName } from "./devices";
import { playbackMediaId, ViewingError } from "./progress";
import { isInterfaceSize, type InterfaceSize } from "../shared/appearance";
import { CHANGED_ELSEWHERE } from "./messages";
import type { PlaybackContinuation } from "./continuation";
import {
  DEFAULT_COMPRESSOR_SETTINGS,
  isCompressorPatch,
  type CompressorSettings,
} from "@avoid.quest/media/effects";
import type { SavedSoundProfile } from "../shared/sound";
import { DEFAULT_FX_SETTINGS, type FxSettings } from "../shared/fx";
import { readFxSettings } from "./fx";
import type { Tone } from "../shared/tone";

type ProgressRow = Omit<HistoryItem, "watched" | "playedBy"> & {
  watched: number;
  playedBy: string | null;
  continueAt: number | null;
};
export type ProgressSnapshot = Array<ProgressRow & { profileId: string }>;
// Every state sent to every page carries them all, and a list to choose from is no help much longer than this.
const maxGroups = 20;
type SavedSound = { volume: number; muted: number } & Tone;
const progressView = ({ playedBy, continueAt: _continueAt, ...row }: ProgressRow): HistoryItem => ({
  ...row,
  // The row remembers that it was once finished; one started again since is unfinished again.
  watched: !!row.watched && row.position < continueFrom,
  ...(playedBy ? { playedBy: JSON.parse(playedBy) } : {}),
});

/** Whether two episodes are of one series: a season's page lies under its series'. */
function isSameSeries(one: QueueEntry, other: QueueEntry) {
  const [a, b] = [one, other].map(({ collection }) => collection && `${collection.url}/`);
  return !!a && !!b && (a.startsWith(b) || b.startsWith(a));
}

function profileName(value: unknown) {
  if (typeof value !== "string") throw new ViewingError("Enter a watching profile name.");
  const name = value.trim();
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name))
    throw new ViewingError("Use a profile name with 1 to 60 characters.");
  return name;
}

export function openStore(path: string, remoteControlEnabled = false) {
  // Main may save the name at the same time (app/device-name.ts).
  const db = openSaved(path, 5_000);
  db.exec(`
    CREATE TABLE IF NOT EXISTS session (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      queue TEXT NOT NULL,
      volume REAL NOT NULL
    );
    INSERT OR IGNORE INTO session VALUES (1, '[]', 80);
    CREATE TABLE IF NOT EXISTS queue_position (id INTEGER PRIMARY KEY CHECK (id = 1), entryId TEXT);
    INSERT OR IGNORE INTO queue_position VALUES (1, NULL);
    CREATE TABLE IF NOT EXISTS playback_continuation (id INTEGER PRIMARY KEY CHECK (id = 1), context TEXT);
    INSERT OR IGNORE INTO playback_continuation VALUES (1, NULL);
    CREATE TABLE IF NOT EXISTS devices (token_hash TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS watching_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
    INSERT OR IGNORE INTO watching_profiles (id, name) VALUES ('household', 'Household');
    CREATE TABLE IF NOT EXISTS watching_state (id INTEGER PRIMARY KEY CHECK (id = 1), profileId TEXT NOT NULL);
    INSERT OR IGNORE INTO watching_state VALUES (1, 'household');
    CREATE TABLE IF NOT EXISTS viewing_progress (
      profileId TEXT NOT NULL, mediaId TEXT NOT NULL, title TEXT NOT NULL,
      position REAL NOT NULL DEFAULT 0, duration REAL, watched INTEGER NOT NULL DEFAULT 0, lastPlayedAt INTEGER,
      PRIMARY KEY (profileId, mediaId)
    );
    CREATE INDEX IF NOT EXISTS viewing_history ON viewing_progress(profileId, lastPlayedAt DESC);
    CREATE INDEX IF NOT EXISTS shared_viewing_progress ON viewing_progress(mediaId, lastPlayedAt DESC);
    CREATE TABLE IF NOT EXISTS history_sources (mediaId TEXT PRIMARY KEY, entry TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS watching_preferences (profileId TEXT PRIMARY KEY, preferences TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bluetooth_output (id INTEGER PRIMARY KEY CHECK (id = 1), address TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audio_output (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, card TEXT, profile TEXT);
    CREATE TABLE IF NOT EXISTS playback_device (id INTEGER PRIMARY KEY CHECK (id = 1), audioDelay REAL NOT NULL);
    INSERT OR IGNORE INTO playback_device VALUES (1, 0);
  `);

  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(watching_profiles)")
      .all()
      .some((column) => column.name === "confirmedName")
  ) {
    db.exec("ALTER TABLE watching_profiles ADD COLUMN confirmedName INTEGER NOT NULL DEFAULT 0");
  }
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(viewing_progress)")
      .all()
      .some((column) => column.name === "playedBy")
  ) {
    db.exec("ALTER TABLE viewing_progress ADD COLUMN playedBy TEXT");
  }
  // When the episode before it was finished: from then on it stands in Continue, though nobody played it yet.
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(viewing_progress)")
      .all()
      .some((column) => column.name === "continueAt")
  )
    db.exec("ALTER TABLE viewing_progress ADD COLUMN continueAt INTEGER");
  const profileView = ({
    id,
    name,
    confirmedName,
  }: WatchingProfile & { confirmedName: number }): WatchingProfile => ({
    id,
    name,
    ...(confirmedName ? { personName: name } : {}),
  });

  let legacyPairedInstallation = false;
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(devices)")
      .all()
      .some((column) => column.name === "id")
  ) {
    db.transaction(() => {
      db.exec(`CREATE TABLE devices_named (
        token_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('controller', 'administrator')), createdAt INTEGER, lastSeenAt INTEGER
      )`);
      const devices = db
        .query<{ token_hash: string }, []>("SELECT token_hash FROM devices ORDER BY rowid")
        .all();
      legacyPairedInstallation = devices.length > 0;
      for (const [index, device] of devices.entries())
        db.query("INSERT INTO devices_named VALUES (?, ?, ?, 'controller', NULL, NULL)").run(
          device.token_hash,
          SecureRandom.uuidV4Unsafe(),
          `Remote ${index + 1}`,
        );
      db.exec("DROP TABLE devices; ALTER TABLE devices_named RENAME TO devices;");
    }).immediate();
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS controller_claims (
      code_hash TEXT PRIMARY KEY, recovery INTEGER NOT NULL CHECK (recovery IN (0, 1)),
      expiresAt INTEGER NOT NULL, consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS streamingcommunity_origin (id INTEGER PRIMARY KEY CHECK (id = 1), origin TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS installation (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL);
    INSERT OR IGNORE INTO installation (id, name) VALUES (1, '${UNNAMED_COUCH}');
    CREATE TABLE IF NOT EXISTS installation_identity (id INTEGER PRIMARY KEY CHECK (id = 1), installationId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sendspin_identity (id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS installation_live_audio (id INTEGER PRIMARY KEY CHECK (id = 1), settings TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS installation_live_chooser (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)));
    CREATE TABLE IF NOT EXISTS installation_local_relay (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)));
    CREATE TABLE IF NOT EXISTS installation_live_relay (id INTEGER PRIMARY KEY CHECK (id = 1), relay TEXT);
    CREATE TABLE IF NOT EXISTS installation_airplay (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), code TEXT NOT NULL, deviceId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS installation_airplay_ask_code (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)));
    CREATE TABLE IF NOT EXISTS installation_http (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)));
    CREATE TABLE IF NOT EXISTS installation_sharing (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)));
    CREATE TABLE IF NOT EXISTS installation_origin_domain (id INTEGER PRIMARY KEY CHECK (id = 1), domain TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS installation_appearance (id INTEGER PRIMARY KEY CHECK (id = 1), scale REAL NOT NULL CHECK (scale IN (1, 1.15, 1.3)));
    INSERT OR IGNORE INTO installation_appearance VALUES (1, 1);
    CREATE TABLE IF NOT EXISTS device_sync_delay (id TEXT PRIMARY KEY, delay REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS device_plays_on (id TEXT PRIMARY KEY, playsOn TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS device_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, outputs TEXT NOT NULL);
  `);

  // Playbacks replace the one saved queue; it becomes the first Playback once (#644 ticket 9).
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'playback'").get())
    db.transaction(() => {
      db.exec(
        "CREATE TABLE playback (id TEXT PRIMARY KEY, queue TEXT NOT NULL, cursor TEXT, continuation TEXT)",
      );
      const legacy = db
        .query<{ queue: string; cursor: string | null; context: string | null }, []>(
          "SELECT s.queue, q.entryId AS cursor, c.context FROM session s, queue_position q, playback_continuation c",
        )
        .get();
      if (legacy && legacy.queue !== "[]")
        db.query("INSERT INTO playback VALUES (?, ?, ?, ?)").run(
          SecureRandom.uuidV4Unsafe(),
          legacy.queue,
          legacy.cursor,
          legacy.context,
        );
    }).immediate();
  // Each Playback keeps the Mixer's All trim; older rows play at the Devices' levels.
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(playback)")
      .all()
      .some((column) => column.name === "mixTrim")
  )
    db.exec("ALTER TABLE playback ADD COLUMN mixTrim INTEGER NOT NULL DEFAULT 100");
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(playback)")
      .all()
      .some((column) => column.name === "compressor")
  )
    db.exec("ALTER TABLE playback ADD COLUMN compressor TEXT");
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(playback)")
      .all()
      .some((column) => column.name === "inSync")
  )
    db.exec("ALTER TABLE playback ADD COLUMN inSync INTEGER NOT NULL DEFAULT 0");
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(playback)")
      .all()
      .some((column) => column.name === "fx")
  )
    db.exec("ALTER TABLE playback ADD COLUMN fx TEXT");
  // Saved items with no end said `live`; "Live" now names only the Live mode.
  db.exec(
    `UPDATE playback SET queue = replace(queue, '"live":true', '"endless":true') WHERE queue LIKE '%"live":true%'`,
  );
  db.query("INSERT OR IGNORE INTO installation_identity VALUES (1, ?)").run(
    SecureRandom.uuidV4Unsafe(),
  );
  db.query("INSERT OR IGNORE INTO installation_sharing VALUES (1, ?)").run(
    Number(remoteControlEnabled),
  );

  const hash = (token: string) => createHash("sha256").update(token).digest("hex");
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(installation)")
      .all()
      .some((column) => column.name === "deviceId")
  ) {
    db.exec("ALTER TABLE installation ADD COLUMN deviceId TEXT");
  }
  // Every Device keeps one volume and mute; they start at the one volume Couch kept before.
  for (const table of ["devices", "installation"])
    if (
      !db
        .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
        .all()
        .some((column) => column.name === "volume")
    ) {
      const { volume } = db
        .query<{ volume: number }, []>("SELECT volume FROM session WHERE id = 1")
        .get()!;
      db.exec(
        `ALTER TABLE ${table} ADD COLUMN volume REAL NOT NULL DEFAULT ${Number(volume)}; ALTER TABLE ${table} ADD COLUMN muted INTEGER NOT NULL DEFAULT 0`,
      );
    }
  for (const table of ["devices", "installation"])
    if (
      !db
        .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
        .all()
        .some((column) => column.name === "bass")
    )
      db.exec(
        `ALTER TABLE ${table} ADD COLUMN bass INTEGER NOT NULL DEFAULT 0; ALTER TABLE ${table} ADD COLUMN treble INTEGER NOT NULL DEFAULT 0`,
      );
  // A Device is a TV as it last connected, so it stays one while it's off and across restarts.
  for (const table of ["devices", "installation"])
    if (
      !db
        .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
        .all()
        .some((column) => column.name === "tv")
    )
      db.exec(`ALTER TABLE ${table} ADD COLUMN tv INTEGER NOT NULL DEFAULT 0`);
  // Each row is a paired Device; the app window that runs this Couch is the
  // installation's Device, named by the installation name (#644 ticket 5).
  // Kept in memory: every state sent to every page asks for all of them. Write them only through
  // writeDevices, and read them back after the transaction: one that fails must leave nothing here.
  let paired:
    | Map<string, { device: Device; tokenHash: string; tv: number } & SavedSound>
    | undefined;
  const pairedDevices = () =>
    (paired ??= new Map(
      db
        .query<Device & { tokenHash: string; tv: number } & SavedSound, []>(
          "SELECT id, name, role, createdAt, lastSeenAt, token_hash AS tokenHash, volume, muted, bass, treble, tv FROM devices ORDER BY createdAt, id",
        )
        .all()
        .map(({ tokenHash, volume, muted, bass, treble, tv, ...device }) => [
          device.id,
          { device, tokenHash, volume, muted, bass, treble, tv },
        ]),
    ));
  const writeDevices = (sql: string) => {
    paired = undefined;
    return db.query(sql);
  };
  const pairedDevice = (id: string) => pairedDevices().get(id)?.device ?? null;
  // Kept in memory: every message to every page asks which Device is the host.
  let installed: { name: string; deviceId: string | null } | undefined;
  const installation = () =>
    (installed ??= db
      .query<{ name: string; deviceId: string | null }, []>(
        "SELECT name, deviceId FROM installation WHERE id = 1",
      )
      .get()!);
  const hostDevice = (): Device | null => {
    const { name, deviceId } = installation();
    return deviceId
      ? { id: deviceId, name, role: "host", createdAt: null, lastSeenAt: null }
      : null;
  };
  const device = (id: string) => (hostDevice()?.id === id ? hostDevice() : pairedDevice(id));
  const deviceForToken = (token: string) => {
    if (token.length > 128) return null;
    const tokenHash = hash(token);
    return [...pairedDevices().values()].find((row) => row.tokenHash === tokenHash)?.device ?? null;
  };
  const administratorExists = () =>
    [...pairedDevices().values()].some(({ device }) => device.role === "administrator");
  const requireDevice = (id: string) => {
    const found = pairedDevice(id);
    if (!found) throw new ControllerError("This device is no longer paired.", 404);
    return found;
  };
  /** An older Couch forgets a device without its groups, so one that isn't here any more is left out. */
  const groups = (): DeviceGroup[] =>
    db
      .query<{ id: string; name: string; outputs: string }, []>(
        "SELECT id, name, outputs FROM device_groups ORDER BY rowid",
      )
      .all()
      .map(({ id, name, outputs }): DeviceGroup => ({ id, name, outputs: JSON.parse(outputs) }))
      .map((group) => ({
        ...group,
        outputs: group.outputs.filter(({ deviceId }) => device(deviceId)),
      }))
      .filter(({ outputs }) => outputs.length > 1);
  const writeGroup = ({ id, name, outputs }: DeviceGroup) =>
    db
      .query(
        "INSERT INTO device_groups VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, outputs = excluded.outputs",
      )
      .run(id, name, JSON.stringify(outputs));
  const removeGroup = (id: string) => db.query("DELETE FROM device_groups WHERE id = ?").run(id);
  /** A Device that got another ID stays in its groups. */
  const regroup = (from: string, to: string) =>
    db.query("UPDATE device_groups SET outputs = replace(outputs, ?, ?)").run(from, to);
  db.exec(
    "CREATE TABLE IF NOT EXISTS installation_setup (id INTEGER PRIMARY KEY CHECK (id = 1), step TEXT NOT NULL)",
  );
  db.query("INSERT OR IGNORE INTO installation_setup VALUES (1, ?)").run(
    administratorExists() || legacyPairedInstallation ? "complete" : "general",
  );
  const setupStep = () =>
    db.query<{ step: SetupStep }, []>("SELECT step FROM installation_setup WHERE id = 1").get()!
      .step;
  const claimRow = (code: string) =>
    db
      .query<{ recovery: number; expiresAt: number; consumed: number }, [string]>(
        "SELECT recovery, expiresAt, consumed FROM controller_claims WHERE code_hash = ?",
      )
      .get(hash(code));
  const progressColumns =
    "mediaId, title, position, duration, watched, lastPlayedAt, playedBy, continueAt";
  const latestProgress = (mediaId: string) =>
    db
      .query<ProgressRow & { profileId: string }, [string]>(
        `SELECT profileId, ${progressColumns} FROM viewing_progress WHERE mediaId = ? ORDER BY lastPlayedAt DESC, rowid DESC LIMIT 1`,
      )
      .get(mediaId);
  const activeProfile = () =>
    profileView(
      db
        .query<WatchingProfile & { confirmedName: number }, []>(
          "SELECT p.id, p.name, p.confirmedName FROM watching_profiles p JOIN watching_state s ON s.profileId = p.id WHERE s.id = 1",
        )
        .get()!,
    );
  const availableProfileName = (value: unknown, id = "") => {
    const name = profileName(value);
    if (db.query("SELECT 1 FROM watching_profiles WHERE name = ? AND id != ?").get(name, id))
      throw new ViewingError("A watching profile already has that name.");
    return name;
  };
  const unchangedProfile = (id: string, expectedName: string) => {
    const profile = db
      .query<WatchingProfile, [string]>("SELECT id, name FROM watching_profiles WHERE id = ?")
      .get(id);
    if (!profile)
      throw new ViewingError(
        "Watching profile not found. It may have been removed on another device.",
        404,
      );
    if (profile.name !== expectedName) throw new ViewingError(CHANGED_ELSEWHERE, 409);
    return profile;
  };

  // AirPlay's password, entered once on each device: about 59 random bits, in three groups of letters
  // and digits that can't be mistaken for one another (no i, l, o, 0 or 1). UxPlay checks it with MD5
  // Digest, so it must be too long to guess over the network and slow to recover from a captured exchange.
  const airPlayAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const airPlayCode = () =>
    Array.from({ length: 3 }, () =>
      Array.from({ length: 4 }, () => airPlayAlphabet[randomInt(airPlayAlphabet.length)]).join(""),
    ).join("-");
  const airplayIdentity = () => {
    // A random, locally administered unicast MAC address, as UxPlay's -m takes it.
    const address = randomBytes(6);
    address[0] = (address[0]! & 0xfc) | 0x02;
    db.query("INSERT OR IGNORE INTO installation_airplay VALUES (1, 0, ?, ?)").run(
      airPlayCode(),
      Hex.encode(address).replace(/..(?!$)/g, "$&:"),
    );
    // A four-digit code from before AirPlay used a password is too short to be one.
    db.query("UPDATE installation_airplay SET code = ? WHERE id = 1 AND length(code) < 14").run(
      airPlayCode(),
    );
    const { askCode, ...saved } = db
      .query<{ code: string; deviceId: string; askCode: number }, []>(
        // Its own table, so an older build still reads and writes the identity. On unless saved off.
        "SELECT code, deviceId, coalesce(ask.enabled, 1) AS askCode FROM installation_airplay LEFT JOIN installation_airplay_ask_code AS ask USING (id) WHERE id = 1",
      )
      .get()!;
    return { ...saved, askCode: !!askCode };
  };
  return {
    installationId() {
      return db
        .query<{ installationId: string }, []>(
          "SELECT installationId FROM installation_identity WHERE id = 1",
        )
        .get()!.installationId;
    },
    sendspinPrivateKey() {
      const saved = db
        .query<{ key: string }, []>("SELECT key FROM sendspin_identity WHERE id = 1")
        .get();
      if (saved) return saved.key;
      const value = Identity.generate().privateB64u;
      db.query("INSERT INTO sendspin_identity VALUES (1, ?)").run(value);
      return value;
    },
    liveAudioSettings(): LiveAudioSettings {
      const saved = db
        .query<{ settings: string }, []>(
          "SELECT settings FROM installation_live_audio WHERE id = 1",
        )
        .get()?.settings;
      const value = saved ? JSON.parse(saved) : null;
      return isLiveAudioSettings(value) ? { codec: value.codec } : defaultLiveAudioSettings;
    },
    saveLiveAudioSettings(value: unknown) {
      if (!isLiveAudioSettings(value)) throw new ControllerError("Choose Automatic, PCM or Opus.");
      db.query(
        "INSERT INTO installation_live_audio VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET settings = excluded.settings",
      ).run(JSON.stringify({ codec: value.codec }));
    },
    askEveryDevice() {
      return !!db
        .query<{ enabled: number }, []>(
          "SELECT enabled FROM installation_live_chooser WHERE id = 1",
        )
        .get()?.enabled;
    },
    saveAskEveryDevice(enabled: boolean) {
      db.query(
        "INSERT INTO installation_live_chooser VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
      ).run(Number(enabled));
    },
    localRelayEnabled() {
      return !!db
        .query<{ enabled: number }, []>("SELECT enabled FROM installation_local_relay WHERE id = 1")
        .get()?.enabled;
    },
    saveLocalRelayEnabled(enabled: boolean) {
      db.query(
        "INSERT INTO installation_local_relay VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
      ).run(Number(enabled));
    },
    // The AirPlay receiver's switch, the code a new sender enters, and the address that keeps it the same receiver to senders.
    airplayEnabled() {
      return !!db
        .query<{ enabled: number }, []>("SELECT enabled FROM installation_airplay WHERE id = 1")
        .get()?.enabled;
    },
    saveAirPlayEnabled(enabled: boolean) {
      airplayIdentity();
      db.query("UPDATE installation_airplay SET enabled = ? WHERE id = 1").run(Number(enabled));
    },
    airplayIdentity,
    saveAirPlayAskCode(askCode: boolean) {
      db.query(
        "INSERT INTO installation_airplay_ask_code VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
      ).run(Number(askCode));
    },
    newAirPlayCode() {
      airplayIdentity();
      db.query("UPDATE installation_airplay SET code = ? WHERE id = 1").run(airPlayCode());
    },
    liveRelay(): LiveRelay | null | undefined {
      const row = db
        .query<{ relay: string | null }, []>(
          "SELECT relay FROM installation_live_relay WHERE id = 1",
        )
        .get();
      return row ? (row.relay ? JSON.parse(row.relay) : null) : undefined;
    },
    saveLiveRelay(relay: LiveRelay | null) {
      db.query(
        "INSERT INTO installation_live_relay VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET relay = excluded.relay",
      ).run(relay ? JSON.stringify(relay) : null);
    },
    allowLanHttp() {
      const row = db
        .query<{ enabled: number }, []>("SELECT enabled FROM installation_http WHERE id = 1")
        .get();
      return row ? !!row.enabled : null;
    },
    saveAllowLanHttp(enabled: boolean) {
      db.query(
        "INSERT INTO installation_http VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
      ).run(Number(enabled));
    },
    remoteControlEnabled() {
      return !!db
        .query<{ enabled: number }, []>("SELECT enabled FROM installation_sharing WHERE id = 1")
        .get()!.enabled;
    },
    saveRemoteControlEnabled(enabled: boolean) {
      db.query(
        "INSERT INTO installation_sharing VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
      ).run(Number(enabled));
    },
    originDomain() {
      return (
        db
          .query<{ domain: string }, []>(
            "SELECT domain FROM installation_origin_domain WHERE id = 1",
          )
          .get()?.domain ?? ""
      );
    },
    saveOriginDomain(domain: string) {
      db.query(
        "INSERT INTO installation_origin_domain VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET domain = excluded.domain",
      ).run(domain);
    },
    streamingCommunityOrigin: () =>
      db
        .query<{ origin: string }, []>("SELECT origin FROM streamingcommunity_origin WHERE id = 1")
        .get()?.origin ?? streamingCommunityOrigin,
    saveStreamingCommunityOrigin: (origin: string) => {
      db.query(
        "INSERT INTO streamingcommunity_origin VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET origin = excluded.origin",
      ).run(origin);
    },
    audioOutput() {
      return (
        db.query<{ name: string }, []>("SELECT name FROM audio_output WHERE id = 1").get()?.name ??
        null
      );
    },
    setupStep,
    advanceSetup(expected: unknown) {
      return db
        .transaction(() => {
          const current = setupStep();
          if (expected !== current || current === "complete")
            throw new ControllerError("Something changed meanwhile. Try again.", 409);
          const next = setupSteps[setupSteps.indexOf(current) + 1]!;
          db.query("UPDATE installation_setup SET step = ? WHERE id = 1").run(next);
          return next;
        })
        .immediate();
    },
    audioProfile() {
      const value = db
        .query<{ card: string | null; profile: string | null }, []>(
          "SELECT card, profile FROM audio_output WHERE id = 1",
        )
        .get();
      const bluetooth = db
        .query<{ address: string }, []>("SELECT address FROM bluetooth_output WHERE id = 1")
        .get();
      return value?.card && value.profile
        ? {
            card: value.card,
            profile: value.profile,
            ...(bluetooth ? { bluetoothAddress: bluetooth.address } : {}),
          }
        : null;
    },
    saveAudioOutput(name: string, profile?: SavedSoundProfile | null) {
      db.transaction(() => {
        db.query(
          "INSERT INTO audio_output VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,card=excluded.card,profile=excluded.profile",
        ).run(name, profile?.card ?? null, profile?.profile ?? null);
        if (profile?.bluetoothAddress)
          db.query(
            "INSERT INTO bluetooth_output VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET address=excluded.address",
          ).run(profile.bluetoothAddress);
        else db.exec("DELETE FROM bluetooth_output");
      })();
    },
    tvInterfaceSize(): InterfaceSize {
      return db
        .query<{ scale: InterfaceSize }, []>(
          "SELECT scale FROM installation_appearance WHERE id = 1",
        )
        .get()!.scale;
    },
    saveTvInterfaceSize(size: InterfaceSize) {
      if (!isInterfaceSize(size)) throw new ControllerError("Choose a supported interface size.");
      db.query("UPDATE installation_appearance SET scale = ? WHERE id = 1").run(size);
    },
    // Each Playback keeps its own Up next, cursor and Autoplay context (#644 ticket 9).
    playbackIds() {
      return db
        .query<{ id: string }, []>("SELECT id FROM playback ORDER BY rowid")
        .all()
        .map((row) => row.id);
    },
    forgetPlayback(id: string) {
      db.query("DELETE FROM playback WHERE id = ?").run(id);
    },
    playback(id: string) {
      const row = () =>
        db
          .query<
            {
              queue: string;
              cursor: string | null;
              continuation: string | null;
              mixTrim: number;
              compressor: string | null;
              fx: string | null;
              inSync: number;
            },
            [string]
          >(
            "SELECT queue, cursor, continuation, mixTrim, compressor, fx, inSync FROM playback WHERE id = ?",
          )
          .get(id);
      const save = (
        column: "queue" | "cursor" | "continuation" | "mixTrim" | "compressor" | "fx" | "inSync",
        value: string | number | null,
      ) => {
        db.query("INSERT OR IGNORE INTO playback (id, queue) VALUES (?, '[]')").run(id);
        db.query(`UPDATE playback SET ${column} = ? WHERE id = ?`).run(value, id);
      };
      return {
        queue: JSON.parse(row()?.queue ?? "[]") as QueueEntry[],
        queueCursorEntryId() {
          return row()?.cursor ?? null;
        },
        playbackContinuation(): PlaybackContinuation | null {
          const value = row()?.continuation;
          return value ? JSON.parse(value) : null;
        },
        mixTrim() {
          return row()?.mixTrim ?? 100;
        },
        saveMixTrim(level: number) {
          save("mixTrim", level);
        },
        inSync() {
          return !!row()?.inSync;
        },
        saveInSync(enabled: boolean) {
          save("inSync", Number(enabled));
        },
        compressor(): CompressorSettings {
          try {
            const value: unknown = JSON.parse(row()?.compressor ?? "null");
            return { ...DEFAULT_COMPRESSOR_SETTINGS, ...(isCompressorPatch(value) ? value : {}) };
          } catch {
            return { ...DEFAULT_COMPRESSOR_SETTINGS };
          }
        },
        saveCompressor(settings: CompressorSettings) {
          save("compressor", JSON.stringify(settings));
        },
        fx(): FxSettings {
          try {
            const value: unknown = JSON.parse(row()?.fx ?? "null");
            return readFxSettings(value) ?? DEFAULT_FX_SETTINGS;
          } catch {
            return DEFAULT_FX_SETTINGS;
          }
        },
        saveFx(settings: FxSettings) {
          save("fx", JSON.stringify(settings));
        },
        savePlaybackContinuation(context: PlaybackContinuation | null) {
          save("continuation", context ? JSON.stringify(context) : null);
        },
        saveQueueCursor(entryId: string, beforeCommit?: () => void) {
          db.transaction(() => {
            const previous = row()?.cursor ?? null;
            save("cursor", entryId);
            beforeCommit?.();
            // A live input is usable only while its capture exists, never after restart.
            const current = row();
            if (current?.cursor === entryId) {
              const queue = JSON.parse(current.queue) as QueueEntry[];
              if (!queue.some((entry) => entry.id === entryId))
                save("cursor", queue.some((entry) => entry.id === previous) ? previous : null);
            }
          })();
        },
        saveQueue(queue: readonly QueueEntry[], cursorEntryId: string | null = null) {
          db.transaction(() => {
            const retained = queue.filter((entry) => !entry.liveSourceId);
            const cursor = queue.findIndex((entry) => entry.id === cursorEntryId);
            save("queue", JSON.stringify(retained));
            save(
              "cursor",
              queue.slice(0, cursor + 1).findLast((entry) => !entry.liveSourceId)?.id ?? null,
            );
          })();
        },
      };
    },
    profiles() {
      return db
        .query<WatchingProfile & { confirmedName: number }, []>(
          "SELECT id, name, confirmedName FROM watching_profiles ORDER BY name COLLATE NOCASE, id",
        )
        .all()
        .map(profileView);
    },
    activeProfile,
    playbackPreferences(profileId: string): PlaybackPreferences {
      const row = db
        .query<{ preferences: string }, [string]>(
          "SELECT preferences FROM watching_preferences WHERE profileId = ?",
        )
        .get(profileId);
      const device = db
        .query<{ audioDelay: number }, []>("SELECT audioDelay FROM playback_device WHERE id = 1")
        .get()!;
      // Older installations also saved replayGain; local music playback is gone.
      const { replayGain: _replayGain, ...profile } = row
        ? JSON.parse(row.preferences)
        : { audioLanguage: "", subtitleLanguage: "", subtitles: "auto", speed: 1 };
      return { profile, device };
    },
    saveProfilePreferences(profileId: string, preferences: ProfilePlaybackPreferences) {
      db.query(
        "INSERT INTO watching_preferences VALUES (?, ?) ON CONFLICT(profileId) DO UPDATE SET preferences=excluded.preferences",
      ).run(profileId, JSON.stringify(preferences));
    },
    saveAudioDelay(delay: number) {
      db.query("UPDATE playback_device SET audioDelay = ? WHERE id = 1").run(delay);
    },
    createProfile(value: unknown) {
      return db
        .transaction(() => {
          const name = availableProfileName(value);
          if (
            db
              .query<{ count: number }, []>("SELECT COUNT(*) AS count FROM watching_profiles")
              .get()!.count >= 20
          )
            throw new ViewingError("You can create up to 20 watching profiles.");
          const profile = { id: SecureRandom.uuidV4Unsafe(), name };
          db.query("INSERT INTO watching_profiles (id, name) VALUES (?, ?)").run(
            profile.id,
            profile.name,
          );
          return profile;
        })
        .immediate();
    },
    renameProfile(id: string, value: unknown, expectedName: string) {
      return db
        .transaction(() => {
          unchangedProfile(id, expectedName);
          const name = availableProfileName(value, id);
          db.query("UPDATE watching_profiles SET name = ?, confirmedName = 0 WHERE id = ?").run(
            name,
            id,
          );
          return { id, name };
        })
        .immediate();
    },
    namePerson(id: string, value: unknown, expectedName: string) {
      return db
        .transaction(() => {
          unchangedProfile(id, expectedName);
          if (
            typeof value !== "string" ||
            !value.trim() ||
            value.trim().length > 60 ||
            /[\u0000-\u001f\u007f]/.test(value)
          )
            throw new ViewingError("Enter your name using 1 to 60 characters.");
          const name = value.trim();
          if (db.query("SELECT 1 FROM watching_profiles WHERE name = ? AND id != ?").get(name, id))
            throw new ViewingError("Name taken. Pick it from Existing histories.");
          db.query("UPDATE watching_profiles SET name = ?, confirmedName = 1 WHERE id = ?").run(
            name,
            id,
          );
          return { id, name, personName: name };
        })
        .immediate();
    },
    removeProfile(id: string, expectedName: string) {
      return db
        .transaction(() => {
          unchangedProfile(id, expectedName);
          if (id === "household")
            throw new ViewingError("The shared default watching profile cannot be removed.", 409);
          if (activeProfile().id === id) db.exec("UPDATE playback SET continuation = NULL");
          db.query("UPDATE watching_state SET profileId = 'household' WHERE profileId = ?").run(id);
          db.query("DELETE FROM viewing_progress WHERE profileId = ?").run(id);
          db.query("DELETE FROM watching_preferences WHERE profileId = ?").run(id);
          db.query("DELETE FROM watching_profiles WHERE id = ?").run(id);
          return activeProfile();
        })
        .immediate();
    },
    selectProfile(id: string) {
      const profile = db
        .query<WatchingProfile & { confirmedName: number }, [string]>(
          "SELECT id, name, confirmedName FROM watching_profiles WHERE id = ?",
        )
        .get(id);
      if (!profile) throw new ViewingError("Watching profile not found.", 404);
      db.transaction(() => {
        db.exec("UPDATE playback SET continuation = NULL");
        db.query("UPDATE watching_state SET profileId = ? WHERE id = 1").run(id);
      }).immediate();
      return profileView(profile);
    },
    progress(profileId: string, mediaId: string) {
      const row = db
        .query<ProgressRow, [string, string]>(
          `SELECT ${progressColumns} FROM viewing_progress WHERE profileId = ? AND mediaId = ?`,
        )
        .get(profileId, mediaId);
      return row ? progressView(row) : null;
    },
    history(profileId: string, limit = 40): HistoryItem[] {
      return db
        .query<ProgressRow, [string, number]>(
          `SELECT ${progressColumns} FROM viewing_progress WHERE profileId = ? AND lastPlayedAt IS NOT NULL ORDER BY lastPlayedAt DESC, mediaId LIMIT ?`,
        )
        .all(profileId, Math.max(1, Math.min(100, Math.floor(limit) || 40)))
        .map(progressView);
    },
    progressOwner(mediaId: string) {
      return latestProgress(mediaId)?.profileId ?? null;
    },
    sharedProgress(mediaId: string): HistoryItem | null {
      const row = latestProgress(mediaId);
      if (!row) return null;
      const { profileId: _profileId, ...progress } = row;
      return progressView(progress);
    },
    sharedProgressRows(mediaId: string): ProgressSnapshot {
      return db
        .query<ProgressRow & { profileId: string }, [string]>(
          `SELECT profileId, ${progressColumns} FROM viewing_progress WHERE mediaId = ? ORDER BY profileId`,
        )
        .all(mediaId);
    },
    sharedHistory(limit = 40, include: (mediaId: string) => boolean = () => true): HistoryItem[] {
      const items: HistoryItem[] = [];
      const maximum = Math.max(1, Math.min(100, Math.floor(limit) || 40));
      const statement = db.query<ProgressRow, []>(`SELECT ${progressColumns} FROM (
        SELECT ${progressColumns}, ROW_NUMBER() OVER (PARTITION BY mediaId ORDER BY lastPlayedAt DESC, rowid DESC) AS latest
        FROM viewing_progress WHERE lastPlayedAt IS NOT NULL
      ) WHERE latest = 1 ORDER BY lastPlayedAt DESC, mediaId`);
      for (const row of statement.iterate()) {
        if (include(row.mediaId)) items.push(progressView(row));
        if (items.length === maximum) break;
      }
      return items;
    },
    /**
     * What Continue holds, latest first, each with when it came there: what was left after its first minute, by its latest
     * play, and an episode whose turn it is.
     */
    unfinishedHistory(limit: number): { item: HistoryItem; at: number }[] {
      return db
        .query<ProgressRow & { at: number }, [number, number]>(
          `SELECT ${progressColumns}, max(coalesce(lastPlayedAt, 0), coalesce(continueAt, 0)) AS at
          FROM viewing_progress AS play
          WHERE ((position >= ? AND lastPlayedAt IS NOT NULL) OR continueAt IS NOT NULL) AND NOT EXISTS (
            SELECT 1 FROM viewing_progress AS newer WHERE newer.mediaId = play.mediaId AND
              (newer.lastPlayedAt > play.lastPlayedAt OR (newer.lastPlayedAt = play.lastPlayedAt AND newer.rowid > play.rowid))
          ) ORDER BY at DESC, mediaId LIMIT ?`,
        )
        .all(continueFrom, limit)
        .map(({ at, ...row }) => ({ item: progressView(row), at }));
    },
    /** A page of what was played after `time`, from after the row `after`, so nobody holds Core up for all of it. */
    playedSince(time: number, after: number) {
      return db
        .query<{ row: number; mediaId: string; lastPlayedAt: number }, [number, number]>(
          "SELECT rowid AS row, mediaId, lastPlayedAt FROM viewing_progress WHERE rowid > ? AND lastPlayedAt > ? ORDER BY rowid LIMIT 500",
        )
        .all(after, time);
    },
    historySource(mediaId: string): QueueEntry | null {
      const row = db
        .query<{ entry: string }, [string]>("SELECT entry FROM history_sources WHERE mediaId = ?")
        .get(mediaId);
      return row ? JSON.parse(row.entry) : null;
    },
    enrichHistorySource(
      mediaId: string,
      source: string,
      metadata: Pick<
        QueueEntry,
        "thumbnail" | "images" | "subtitle" | "description" | "collection" | "creator"
      >,
    ) {
      const row = db
        .query<{ entry: string }, [string]>(
          "SELECT entry FROM history_sources WHERE mediaId = ? AND EXISTS (SELECT 1 FROM viewing_progress WHERE mediaId = history_sources.mediaId)",
        )
        .get(mediaId);
      if (!row) return false;
      const entry: QueueEntry = JSON.parse(row.entry);
      if (entry.source !== source) return false;
      const next = JSON.stringify({
        ...entry,
        ...metadata,
        ...(entry.collection ? { collection: entry.collection } : {}),
      });
      if (next === row.entry) return false;
      db.query("UPDATE history_sources SET entry = ? WHERE mediaId = ? AND entry = ?").run(
        next,
        mediaId,
        row.entry,
      );
      return true;
    },
    /** `next` is the episode after one that was finished. Whether a film that waited in Saved is watched with it. */
    saveProgress(profileId: string, item: HistoryItem, entry?: QueueEntry, next?: QueueEntry) {
      return db.transaction(() => {
        db.query(`INSERT INTO viewing_progress (profileId, mediaId, title, position, duration, watched, lastPlayedAt, playedBy)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(profileId, mediaId) DO UPDATE SET
          title=excluded.title, position=excluded.position, duration=excluded.duration,
          watched=(viewing_progress.watched OR excluded.watched), lastPlayedAt=excluded.lastPlayedAt, playedBy=excluded.playedBy,
          continueAt=CASE WHEN excluded.watched THEN NULL ELSE viewing_progress.continueAt END`).run(
          profileId,
          item.mediaId,
          item.title,
          item.position,
          item.duration,
          Number(item.watched),
          item.lastPlayedAt,
          item.playedBy ? JSON.stringify(item.playedBy) : null,
        );
        if (entry) {
          const saved = db
            .query<{ entry: string }, [string]>(
              "SELECT entry FROM history_sources WHERE mediaId = ?",
            )
            .get(item.mediaId);
          const previous: QueueEntry | undefined = saved ? JSON.parse(saved.entry) : undefined;
          // A playing item's snapshot can predate a catalog refresh. Preserve its
          // trusted descriptive fields without changing transport or progress.
          const metadata =
            previous?.source === entry.source
              ? Object.fromEntries(
                  (["subtitle", "description", "thumbnail", "images", "creator"] as const).flatMap(
                    (key) => (previous[key] ? [[key, previous[key]]] : []),
                  ),
                )
              : {};
          db.query(
            "INSERT INTO history_sources VALUES (?, ?) ON CONFLICT(mediaId) DO UPDATE SET entry=excluded.entry WHERE history_sources.entry != excluded.entry",
          ).run(
            item.mediaId,
            JSON.stringify({
              ...entry,
              ...metadata,
              ...(!entry.collection && previous?.id === entry.id && previous.collection
                ? { collection: previous.collection }
                : {}),
            }),
          );
        }
        // A series has one place in Continue: who goes on with an episode, or finishes one, leaves the others' turns behind.
        const own = entry?.collection ? entry : next;
        if (own && (item.watched || item.position >= continueFrom))
          for (const { mediaId, entry: waiting } of db
            .query<{ mediaId: string; entry: string }, []>(
              "SELECT play.mediaId, source.entry FROM viewing_progress AS play JOIN history_sources AS source USING (mediaId) WHERE play.continueAt IS NOT NULL",
            )
            .all())
            if (mediaId !== item.mediaId && isSameSeries(own, JSON.parse(waiting)))
              db.query("UPDATE viewing_progress SET continueAt = NULL WHERE mediaId = ?").run(
                mediaId,
              );
        const nextId = next && playbackMediaId(next);
        if (next && nextId) {
          db.query(
            `INSERT INTO viewing_progress (profileId, mediaId, title, duration, continueAt) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(profileId, mediaId) DO UPDATE SET continueAt = excluded.continueAt`,
          ).run(
            latestProgress(nextId)?.profileId ?? profileId,
            nextId,
            next.title,
            next.duration ?? null,
            item.lastPlayedAt,
          );
          db.query("INSERT OR IGNORE INTO history_sources VALUES (?, ?)").run(
            nextId,
            JSON.stringify(next),
          );
        }
        if (!item.watched || !entry) return false;
        return markWatched(db, {
          ...entry,
          duration: entry.duration ?? item.duration ?? undefined,
        });
      })();
    },
    clearResume(mediaId: string) {
      db.query("UPDATE viewing_progress SET position = 0, continueAt = NULL WHERE mediaId = ?").run(
        mediaId,
      );
    },
    takeSharedProgress(mediaId: string): ProgressSnapshot {
      return db
        .transaction(() => {
          const rows = db
            .query<ProgressRow & { profileId: string }, [string]>(
              `SELECT profileId, ${progressColumns} FROM viewing_progress WHERE mediaId = ? ORDER BY profileId`,
            )
            .all(mediaId);
          if (rows.length) db.query("DELETE FROM viewing_progress WHERE mediaId = ?").run(mediaId);
          return rows;
        })
        .immediate();
    },
    restoreSharedProgress(rows: ProgressSnapshot, expected: ProgressSnapshot = []) {
      db.transaction(() => {
        if (!rows.length) throw new ViewingError("It's too late to undo this.", 410);
        const current = db
          .query<ProgressRow & { profileId: string }, [string]>(
            `SELECT profileId, ${progressColumns} FROM viewing_progress WHERE mediaId = ? ORDER BY profileId`,
          )
          .all(rows[0]!.mediaId);
        if (JSON.stringify(current) !== JSON.stringify(expected))
          throw new ViewingError("It changed meanwhile, so Undo can't bring it back.", 409);
        db.query("DELETE FROM viewing_progress WHERE mediaId = ?").run(rows[0]!.mediaId);
        const restore = db.query(
          `INSERT INTO viewing_progress (profileId, mediaId, title, position, duration, watched, lastPlayedAt, playedBy, continueAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const row of rows) {
          if (!db.query("SELECT 1 FROM watching_profiles WHERE id = ?").get(row.profileId))
            throw new ViewingError(
              "A watching profile changed after removal. Check the current history.",
              409,
            );
          restore.run(
            row.profileId,
            row.mediaId,
            row.title,
            row.position,
            row.duration,
            row.watched,
            row.lastPlayedAt,
            row.playedBy,
            row.continueAt,
          );
        }
      }).immediate();
    },
    // The app window that runs this Couch keeps its sound with the installation; "host" until it has an ID.
    deviceSound(id: string): { volume: number; muted: boolean; tone?: Tone } {
      const row =
        id === (installation().deviceId ?? "host")
          ? db
              .query<SavedSound, []>(
                "SELECT volume, muted, bass, treble FROM installation WHERE id = 1",
              )
              .get()
          : pairedDevices().get(id);
      const { volume = 0, muted, bass = 0, treble = 0 } = row ?? {};
      return { volume, muted: !!muted, ...(bass || treble ? { tone: { bass, treble } } : {}) };
    },
    saveDeviceSound(
      id: string,
      { volume, muted, tone }: { volume?: number; muted?: boolean; tone?: Tone },
    ) {
      const sql =
        "SET volume = coalesce(?, volume), muted = coalesce(?, muted), bass = coalesce(?, bass), treble = coalesce(?, treble)";
      const values = [
        volume ?? null,
        muted === undefined ? null : Number(muted),
        tone?.bass ?? null,
        tone?.treble ?? null,
      ];
      if (id === (installation().deviceId ?? "host"))
        db.query(`UPDATE installation ${sql} WHERE id = 1`).run(...values);
      else writeDevices(`UPDATE devices ${sql} WHERE id = ?`).run(...values, id);
    },
    deviceTv(id: string) {
      const row =
        id === (installation().deviceId ?? "host")
          ? db.query<{ tv: number }, []>("SELECT tv FROM installation WHERE id = 1").get()
          : pairedDevices().get(id);
      return !!row?.tv;
    },
    saveDeviceTv(id: string, tv: boolean) {
      if (id === (installation().deviceId ?? "host"))
        db.query("UPDATE installation SET tv = ? WHERE id = 1").run(Number(tv));
      // Each page that connects says it anew.
      else if (pairedDevices().get(id)?.tv !== Number(tv))
        writeDevices("UPDATE devices SET tv = ? WHERE id = ?").run(Number(tv), id);
    },
    // A speaker's Sendspin static delay as it last reported it; its player keeps the value itself.
    deviceSyncDelay: (id: string) =>
      db
        .query<{ delay: number }, [string]>("SELECT delay FROM device_sync_delay WHERE id = ?")
        .get(id)?.delay,
    saveDeviceSyncDelay(id: string, delay: number) {
      db.query(
        "INSERT INTO device_sync_delay VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET delay = excluded.delay",
      ).run(id, delay);
    },
    // The Device each Device chose for its Play (PlaysOn).
    playsOn: () =>
      new Map(
        db
          .query<{ id: string; playsOn: string }, []>("SELECT id, playsOn FROM device_plays_on")
          .all()
          .map((row) => [row.id, row.playsOn]),
      ),
    savePlaysOn(id: string, playsOn: string | null) {
      if (playsOn === null) db.query("DELETE FROM device_plays_on WHERE id = ?").run(id);
      else
        db.query(
          "INSERT INTO device_plays_on VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET playsOn = excluded.playsOn",
        ).run(id, playsOn);
    },
    groups,
    saveGroup({ id, name, outputs }: Extract<Action, { type: "saveGroup" }>["group"]) {
      const all = groups();
      const before = all.find((group) => group.id === id);
      const group = {
        name: name === undefined ? before?.name : deviceName(name),
        outputs: outputs ?? before?.outputs,
      };
      if (!group.name || !group.outputs)
        throw new ControllerError("Somebody removed this group meanwhile.", 404);
      if (outputs?.some(({ deviceId }) => !device(deviceId)))
        throw new ControllerError("One of these devices was removed. Choose again.", 404);
      if (!before && all.length >= maxGroups)
        throw new ControllerError(`Couch holds ${maxGroups} groups. Remove one first.`);
      writeGroup({ id, name: group.name, outputs: group.outputs });
    },
    removeGroup,
    /** Pairs the Device whose ID is `id`; code-authorized token replacement grants Controller access. */
    pair(id: unknown, name?: unknown) {
      if (!isDeviceId(id))
        throw new ControllerError("Update Couch on this device, then pair again.");
      if (id === installation().deviceId)
        throw new ControllerError("This device already runs this Couch.", 409);
      const label = name === undefined || name === "" ? defaultDeviceName(id) : deviceName(name);
      const token = SecureRandom.uuidV4Unsafe() + SecureRandom.uuidV4Unsafe();
      const now = Date.now();
      db.transaction(() => {
        if (pairedDevice(id))
          writeDevices(
            "UPDATE devices SET token_hash = ?, name = ?, role = 'controller', lastSeenAt = ? WHERE id = ?",
          ).run(hash(token), label, now, id);
        else {
          const role = db.query("SELECT 1 FROM devices LIMIT 1").get()
            ? "controller"
            : "administrator";
          writeDevices(
            "INSERT INTO devices (token_hash, id, name, role, createdAt, lastSeenAt) VALUES (?, ?, ?, ?, ?, ?)",
          ).run(hash(token), id, label, role, now, now);
        }
      }).immediate();
      return token;
    },
    /**
     * A connected Device presents its stable ID. Legacy pairings and Devices
     * whose ID changed take the presented ID after token authentication. Returns
     * whether anything changed.
     */
    identify(token: string | null, id: unknown) {
      if (!isDeviceId(id)) return false;
      if (token === null) {
        const before = installation().deviceId;
        if (before === id || pairedDevice(id)) return false;
        if (before) regroup(before, id);
        db.query("UPDATE installation SET deviceId = ? WHERE id = 1").run(id);
        installed = undefined;
        return true;
      }
      const current = deviceForToken(token);
      if (!current || current.id === id || device(id)) return false;
      writeDevices("UPDATE devices SET id = ? WHERE id = ?").run(id, current.id);
      regroup(current.id, id);
      return true;
    },
    device,
    hostDevice,
    devices(): Device[] {
      const host = hostDevice();
      return [
        ...(host ? [host] : []),
        ...[...pairedDevices().values()].map(({ device }) => device),
      ];
    },
    renameDevice(id: string, value: unknown) {
      const name = deviceName(value);
      requireDevice(id);
      writeDevices("UPDATE devices SET name = ? WHERE id = ?").run(name, id);
      return pairedDevice(id)!;
    },
    setDeviceRole(id: string, role: unknown) {
      if (role !== "controller" && role !== "administrator")
        throw new ControllerError("Choose a role.");
      db.transaction(() => {
        requireDevice(id);
        writeDevices("UPDATE devices SET role = ? WHERE id = ?").run(role, id);
      }).immediate();
      return pairedDevice(id)!;
    },
    revokeDevice(id: string) {
      db.transaction(() => {
        requireDevice(id);
        for (const group of groups()) {
          const outputs = group.outputs.filter(({ deviceId }) => deviceId !== id);
          if (outputs.length === group.outputs.length) continue;
          if (outputs.length > 1) writeGroup({ ...group, outputs });
          else removeGroup(group.id);
        }
        writeDevices("DELETE FROM devices WHERE id = ?").run(id);
        db.query("DELETE FROM device_sync_delay WHERE id = ?").run(id);
        db.query("DELETE FROM device_plays_on WHERE id = ?").run(id);
      }).immediate();
    },
    deviceForToken,
    touchDevice(id: string) {
      const now = Date.now(),
        device = pairedDevice(id);
      if (device && (device.lastSeenAt ?? 0) <= now - 60_000)
        writeDevices("UPDATE devices SET lastSeenAt = ? WHERE id = ?").run(now, id);
    },
    administratorExists,
    controllerClaim(code: string) {
      const row = claimRow(code);
      return row ? { expiresAt: row.expiresAt, consumed: !!row.consumed } : null;
    },
    createControllerClaim(code: string, recovery: boolean) {
      return db
        .transaction(() => {
          if (!recovery)
            db.query(
              "DELETE FROM controller_claims WHERE recovery = 0 AND consumed = 0 AND code_hash != ?",
            ).run(hash(code));
          // Reconfiguring a recovery code must never extend its first expiry or revive it.
          db.query(
            "INSERT OR IGNORE INTO controller_claims (code_hash, recovery, expiresAt) VALUES (?, ?, ?)",
          ).run(hash(code), Number(recovery), Date.now() + 600_000);
          const row = claimRow(code)!;
          return { expiresAt: row.expiresAt, consumed: !!row.consumed };
        })
        .immediate();
    },
    consumeControllerClaim(id: string, code: string): Device {
      db.transaction(() => {
        const claimant = pairedDevice(id);
        if (!claimant) throw new ControllerError("Pair this device first.", 401);
        if (claimant.role !== "controller")
          throw new ControllerError("This device is already an admin.", 409);
        const claim = claimRow(code);
        if (!claim || claim.consumed || claim.expiresAt <= Date.now())
          throw new ControllerError(
            "That code is wrong or too old. Enter the one Couch shows now.",
            401,
          );
        if (!claim.recovery && administratorExists())
          throw new ControllerError("This Couch already has an admin.", 409);
        writeDevices("UPDATE devices SET role = 'administrator' WHERE id = ?").run(id);
        db.query("UPDATE controller_claims SET consumed = 1 WHERE code_hash = ?").run(hash(code));
      }).immediate();
      return pairedDevice(id)!;
    },
    installationName() {
      return db.query<{ name: string }, []>("SELECT name FROM installation WHERE id = 1").get()!
        .name;
    },
    renameInstallation(value: unknown) {
      const name = deviceName(value);
      db.query("UPDATE installation SET name = ? WHERE id = 1").run(name);
      installed = undefined;
      return name;
    },
    /** The app wrote the name itself (app/device-name.ts). */
    installationRenamed() {
      installed = undefined;
    },
    close() {
      db.close();
    },
  };
}

export type Store = ReturnType<typeof openStore>;
