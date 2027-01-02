/* oxlint-disable typescript/no-non-null-assertion -- it runs for every packet that comes, and a check in place of each `!` would cost time there */
export const sampleRate = 44_100;
export const bytesPerSample = 4;
const payloadType = 96;
const timedPayloadType = 97;
const maxPacket = 4096;
const prebuffer = sampleRate / 4;
const capacity = sampleRate * 2;
const maxTick = sampleRate * 2;
const seam = sampleRate / 1000;
const quietAfter = (prebuffer * 1000) / sampleRate,
  quietAhead = sampleRate;
const lead = { min: quietAhead, max: sampleRate * 3 };
const strayFor = 2000;

export type RtpPacket = {
  sequence: number;
  timestamp: number;
  ssrc: number;
  timed: boolean;
  payload: Buffer;
};

export function parseRtp(packet: Buffer): RtpPacket | null {
  const type = packet[1]! & 0x7f;
  if (
    packet.length < 12 ||
    packet[0]! >> 6 !== 2 ||
    (type !== payloadType && type !== timedPayloadType)
  )
    return null;
  let start = 12 + (packet[0]! & 0x0f) * 4,
    end = packet.length;
  if (packet[0]! & 0x10) {
    if (start + 4 > end) return null;
    start += 4 + packet.readUInt16BE(start + 2) * 4;
  }
  if (packet[0]! & 0x20) end -= packet[end - 1]!;
  if (start >= end || (end - start) % bytesPerSample) return null;
  return {
    sequence: packet.readUInt16BE(2),
    timestamp: packet.readUInt32BE(4),
    ssrc: packet.readUInt32BE(8),
    timed: type === timedPayloadType,
    payload: packet.subarray(start, end),
  };
}

export function createFramer() {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk: Buffer): { packets: RtpPacket[]; invalid: number } | null => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    const packets: RtpPacket[] = [];
    let invalid = 0;
    while (pending.length >= 2) {
      const length = pending.readUInt16BE(0);
      if (!length || length > maxPacket) {
        pending = Buffer.alloc(0);
        return null;
      }
      if (pending.length < 2 + length) break;
      const packet = parseRtp(pending.subarray(2, 2 + length));
      pending = pending.subarray(2 + length);
      if (packet) packets.push(packet);
      else invalid++;
    }
    if (pending.length) pending = Buffer.from(pending);
    return { packets, invalid };
  };
}

export function createAudioIngress(
  options: { now?: () => number; wall?: () => number } = {}
) {
  const now = options.now ?? (() => performance.now());
  const wall = options.wall ?? (() => Date.now());
  const frame = createFramer();
  let packets: { at: number; payload: Buffer }[] = [];
  let ssrc: number | undefined,
    stamped = false,
    timed = false,
    last = 0,
    latest: number | undefined,
    unwrapped = 0,
    next: number | undefined;
  let startedAt: number | undefined,
    emitted = 0;
  let wallOffset = 0,
    drift = 0,
    senderEnd: number | undefined,
    placedEnd = 0,
    arrivedAt = 0,
    strayedAt: number | undefined;
  const stats = { packets: 0, invalid: 0, late: 0, resyncs: 0 };
  const resync = (at: number) => {
    packets = [];
    next = timed ? at : at - prebuffer;
    stats.resyncs++;
  };
  const sender = (timestamp: number, offset: number) => {
    const current = Math.round(((now() + offset) * sampleRate) / 1000),
      // oxlint-disable-next-line unicorn/prefer-math-trunc -- wraps at 32 bits, as the timestamps of RTP do
      time = current + ((timestamp - current) | 0);
    return {
      time,
      usable: time >= current + lead.min && time <= current + lead.max,
      under: time < current + lead.min,
    };
  };

  // oxlint-disable-next-line complexity -- its steps belong together, and their order is the point
  const place = (packet: RtpPacket) => {
    const samples = packet.payload.length / bytesPerSample;
    const pipeline = packet.ssrc !== ssrc || packet.timed !== stamped,
      offset = pipeline ? wall() - now() : wallOffset,
      time = packet.timed ? sender(packet.timestamp, offset) : undefined,
      usable = !!time?.usable && (pipeline || timed);
    if (timed && !pipeline && time!.under) {
      strayedAt ??= now();
      if (now() - strayedAt > strayFor) return false;
      stats.late++;
      return true;
    }
    if (ssrc !== undefined && usable !== timed) return false;
    if (pipeline) {
      if (ssrc !== undefined) {
        packets = [];
        next = undefined;
        stats.resyncs++;
      }
      ssrc = packet.ssrc;
      stamped = packet.timed;
      timed = usable;
      latest = undefined;
      wallOffset = offset;
      drift = 0;
      senderEnd = undefined;
      strayedAt = undefined;
      unwrapped = packet.timestamp;
      // oxlint-disable-next-line unicorn/prefer-math-trunc -- wraps at 32 bits, as the timestamps of RTP do
    } else unwrapped += (packet.timestamp - last) | 0;
    if (timed) unwrapped = time!.time;
    last = packet.timestamp;
    const step = latest === undefined ? 1 : (packet.sequence - latest) & 0xffff,
      inOrder = step > 0 && step < 0x8000;
    if (inOrder) latest = packet.sequence;
    if (timed) {
      arrivedAt = now();
      strayedAt = undefined;
      if (senderEnd !== undefined && Math.abs(unwrapped - senderEnd) <= seam)
        drift = unwrapped - placedEnd;
      senderEnd = unwrapped + samples;
      placedEnd = unwrapped - drift + samples;
    }
    const at = unwrapped - drift,
      end = at + samples;
    next ??= timed ? at : at - prebuffer;
    if (end > next + capacity || (!timed && end <= next && inOrder)) resync(at);
    if (end <= next) {
      stats.late++;
      return true;
    }
    let index = packets.length;
    while (index && packets[index - 1]!.at > at) index--;
    if (packets[index - 1]?.at === at) return true;
    packets.splice(index, 0, { at, payload: Buffer.from(packet.payload) });
    stats.packets++;
    return true;
  };
  const pull = (samples: number) => {
    const output = Buffer.alloc(samples * bytesPerSample);
    if (next === undefined) return output;
    const until = next + samples;
    for (const packet of packets) {
      if (packet.at >= until) break;
      const from = Math.max(packet.at, next),
        to = Math.min(
          packet.at + packet.payload.length / bytesPerSample,
          until
        );
      if (to > from)
        packet.payload.copy(
          output,
          (from - next) * bytesPerSample,
          (from - packet.at) * bytesPerSample,
          (to - packet.at) * bytesPerSample
        );
    }
    packets = packets.filter(
      (packet) => packet.at + packet.payload.length / bytesPerSample > until
    );
    next = until;
    return output;
  };
  const received = () =>
    packets.at(-1)
      ? packets.at(-1)!.at + packets.at(-1)!.payload.length / bytesPerSample
      : next!;
  const none = { pcm: Buffer.alloc(0), at: 0 };
  const tickTimed = (time: number) => {
    if (next === undefined) return none;
    const quiet =
      time - arrivedAt > quietAfter
        ? Math.round(((time + wallOffset) * sampleRate) / 1000) -
          drift +
          quietAhead
        : -Infinity;
    if (quiet - next > maxTick) next = quiet - maxTick;
    const due = Math.max(received(), quiet) - next;
    if (due <= 0) return none;
    const at = ((next + drift) * 1000) / sampleRate - wallOffset;
    return { pcm: pull(due), at };
  };

  return {
    stats,
    push(chunk: Buffer) {
      const framed = frame(chunk);
      if (!framed) return false;
      stats.invalid += framed.invalid;
      for (const packet of framed.packets) place(packet);
      return true;
    },
    place,
    timed: () => timed,
    tick() {
      const time = now();
      if (timed) return tickTimed(time);
      startedAt ??= time;
      let due = Math.floor(((time - startedAt) * sampleRate) / 1000) - emitted;
      if (due > maxTick) {
        emitted += due - maxTick;
        due = maxTick;
      }
      if (due <= 0) return none;
      const at = startedAt + (emitted * 1000) / sampleRate;
      emitted += due;
      return { pcm: pull(due), at };
    },
    buffered: () => (next === undefined ? 0 : Math.max(0, received() - next)),
  };
}
