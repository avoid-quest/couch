import { expect, test } from "bun:test";

import {
  bytesPerSample,
  createAudioIngress,
  parseRtp,
  sampleRate,
} from "../src/server/airplay-audio";
import { present } from "./values.fixture";

const rtp = (
  sequence: number,
  timestamp: number,
  samples: number,
  value: number,
  { ssrc = 0x1234, payloadType = 96, padding = 0, csrc = 0, extension = 0 } = {}
) => {
  const header = Buffer.alloc(
    12 + csrc * 4 + (extension ? 4 + extension * 4 : 0)
  );
  header[0] = 0x80 | (padding ? 0x20 : 0) | (extension ? 0x10 : 0) | csrc;
  header[1] = payloadType;
  header.writeUInt16BE(sequence & 0xffff, 2);
  header.writeUInt32BE(timestamp >>> 0, 4);
  header.writeUInt32BE(ssrc, 8);
  if (extension) header.writeUInt16BE(extension, 12 + csrc * 4 + 2);
  const payload = Buffer.alloc(samples * bytesPerSample);
  for (let offset = 0; offset < payload.length; offset += 2)
    payload.writeInt16BE(value, offset);
  const pad = padding
    ? Buffer.concat([Buffer.alloc(padding - 1), Buffer.from([padding])])
    : Buffer.alloc(0);
  return Buffer.concat([header, payload, pad]);
};
const framed = (packet: Buffer) => {
  const length = Buffer.alloc(2);
  length.writeUInt16BE(packet.length);
  return Buffer.concat([length, packet]);
};
const values = (pcm: Buffer) =>
  Array.from({ length: pcm.length / bytesPerSample }, (_, index) =>
    pcm.readInt16BE(index * bytesPerSample)
  );
const clock = () => {
  let time = 0;
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
  };
};
const packet = 441;

test("parses RTP L16 with CSRCs, an extension and padding, and refuses anything else", () => {
  expect(
    values(
      present(
        parseRtp(rtp(7, 100, 2, 5, { csrc: 2, extension: 1, padding: 4 }))
      ).payload
    )
  ).toEqual([5, 5]);
  expect(parseRtp(rtp(7, 100, 2, 5))).toMatchObject({
    sequence: 7,
    timestamp: 100,
    ssrc: 0x1234,
    timed: false,
  });
  expect(parseRtp(rtp(7, 100, 2, 5, { payloadType: 97 }))).toMatchObject({
    timed: true,
  });
  expect(parseRtp(rtp(7, 100, 2, 5, { payloadType: 98 }))).toBeNull();
  expect(
    parseRtp(Buffer.concat([rtp(7, 100, 2, 5), Buffer.from([1, 2])]))
  ).toBeNull();
  const version = rtp(7, 100, 2, 5);
  version[0] = 0x40;
  expect(parseRtp(version)).toBeNull();
  expect(parseRtp(Buffer.alloc(8))).toBeNull();
});

test("reads frames in any chunking and rejects broken framing without buffering it", () => {
  const time = clock(),
    ingress = createAudioIngress({ now: time.now });
  const bytes = Buffer.concat([
    framed(rtp(0, 0, packet, 1)),
    framed(rtp(1, packet, packet, 2)),
  ]);
  ingress.tick();
  for (let offset = 0; offset < bytes.length; offset += 7)
    expect(ingress.push(bytes.subarray(offset, offset + 7))).toBe(true);
  expect(ingress.stats.packets).toBe(2);
  expect(ingress.push(Buffer.from([0xff, 0xff, 0]))).toBe(false);
  expect(ingress.push(Buffer.from([0, 0]))).toBe(false);
  expect(ingress.push(framed(Buffer.from("not rtp at all")))).toBe(true);
  expect(ingress.stats.invalid).toBe(1);
});

test("plays the sender's samples in timestamp order on Core's clock, a quarter second behind", () => {
  const time = clock(),
    ingress = createAudioIngress({ now: time.now });
  ingress.tick();
  ingress.push(framed(rtp(1, 1000 + packet, packet, 2)));
  ingress.push(framed(rtp(0, 1000, packet, 1)));
  time.advance(250);
  const first = values(ingress.tick().pcm);
  expect(first.length).toBe(sampleRate / 4);
  expect(first.slice(0, -packet).every((value) => value === 0)).toBe(true);
  expect(first.slice(-packet).every((value) => value === 1)).toBe(true);
  time.advance(10);
  expect(values(ingress.tick().pcm).every((value) => value === 2)).toBe(true);
  expect(ingress.stats.late).toBe(0);
});

test("emits exactly the elapsed samples, filling loss and pauses with silence", () => {
  const time = clock(),
    ingress = createAudioIngress({ now: time.now });
  ingress.tick();
  let emitted = 0,
    nonzero = 0;
  for (let index = 0; index < 100; index++) {
    if (index % 10 !== 3)
      ingress.push(framed(rtp(index, index * packet, packet, 1000)));
    time.advance(10);
    const { pcm } = ingress.tick();
    emitted += pcm.length / bytesPerSample;
    nonzero += values(pcm).filter((value) => value !== 0).length;
  }
  expect(nonzero).toBe((75 - 8) * packet);
  time.advance(1500);
  const paused = values(ingress.tick().pcm);
  emitted += paused.length;
  expect(emitted).toBe(Math.floor((2500 * sampleRate) / 1000));
  expect(paused.filter((value) => value !== 0).length).toBe((25 - 2) * packet);
  expect(paused.slice(25 * packet).every((value) => value === 0)).toBe(true);
});

test("follows 32-bit timestamp wrap and a new stream from another pipeline", () => {
  const time = clock(),
    ingress = createAudioIngress({ now: time.now });
  ingress.tick();
  const start = 2 ** 32 - packet;
  ingress.push(framed(rtp(0, start, packet, 1)));
  ingress.push(framed(rtp(1, start + packet, packet, 2)));
  expect(ingress.stats.resyncs).toBe(0);
  expect(ingress.buffered()).toBe(sampleRate / 4 + 2 * packet);
  ingress.push(framed(rtp(0, 77, packet, 5, { ssrc: 0x9999 })));
  expect(ingress.stats.resyncs).toBe(1);
  time.advance(260);
  expect(values(ingress.tick().pcm).includes(5)).toBe(true);
});

test("never buffers more than two seconds ahead, and skips a stalled event loop instead of catching up without limit", () => {
  const time = clock(),
    ingress = createAudioIngress({ now: time.now });
  ingress.tick();
  for (let index = 0; index < 1000; index++)
    ingress.push(framed(rtp(index, index * packet, packet, 1)));
  expect(ingress.buffered()).toBeLessThanOrEqual(sampleRate * 2);
  time.advance(60_000);
  expect(ingress.tick().pcm.length).toBe(sampleRate * 2 * bytesPerSample);
});

const wallClock = (wallAtZero: number) => {
  const time = clock();
  return { ...time, wall: () => wallAtZero + time.now() };
};
const senderTime = (wallMs: number) =>
  Math.round((wallMs * sampleRate) / 1000) % 2 ** 32;
const end = ({ pcm, at }: { pcm: Buffer; at: number }) =>
  at + (pcm.length / bytesPerSample / sampleRate) * 1000;

test("hands a sender-timed stream on as it arrives, stamped when the sender means it heard", () => {
  const time = wallClock(1_800_000_000_000),
    ingress = createAudioIngress(time);
  const first = senderTime(time.wall() + 1750);
  const starts = [0, packet - 1, 2 * packet, 4 * packet, 5 * packet + 1];
  for (const [index, start] of starts.entries())
    ingress.push(
      framed(rtp(index, first + start, packet, 1000, { payloadType: 97 }))
    );
  expect(ingress.timed()).toBe(true);
  const heard = ingress.tick();
  expect(heard.at).toBeCloseTo(1750, 1);
  const samples = values(heard.pcm);
  expect(samples.length).toBe(6 * packet);
  expect(samples.filter((value) => value === 0).length).toBe(packet);
  expect(
    samples.slice(3 * packet, 4 * packet).every((value) => value === 0)
  ).toBe(true);
  time.advance(1000);
  const quiet = ingress.tick();
  expect(values(quiet.pcm).every((value) => value === 0)).toBe(true);
  expect(quiet.at).toBeCloseTo(end(heard), 1);
  expect(end(quiet)).toBeCloseTo(2000, 0);
  ingress.push(
    framed(
      rtp(9, senderTime(time.wall() + 1750), packet, 7, { payloadType: 97 })
    )
  );
  const resumed = ingress.tick();
  expect(resumed.at).toBeCloseTo(end(quiet), 1);
  expect(
    values(resumed.pcm)
      .slice(-packet)
      .every((value) => value === 7)
  ).toBe(true);
  expect(end(resumed)).toBeCloseTo(2750 + (packet * 1000) / sampleRate, 0);
});

test("places a sender-timed timestamp at the time nearest now, across the 32-bit wrap", () => {
  const time = wallClock(((2 ** 32 * 1000) / sampleRate) * 40_000 - 1750),
    ingress = createAudioIngress(time);
  const first = (senderTime(time.wall() + 1750) - 50 + 2 ** 32) % 2 ** 32;
  ingress.push(framed(rtp(0, first, packet, 3, { payloadType: 97 })));
  ingress.push(
    framed(rtp(1, (first + packet) % 2 ** 32, packet, 4, { payloadType: 97 }))
  );
  const { pcm, at } = ingress.tick();
  expect(at).toBeCloseTo(1750 - (50 * 1000) / sampleRate, 1);
  expect(values(pcm)).toEqual([
    ...Array.from({ length: packet }, () => 3),
    ...Array.from({ length: packet }, () => 4),
  ]);
});

test("never covers a sender-timed stream that keeps arriving with silence, at the least lead it may have", () => {
  const time = wallClock(1_800_000_000_000),
    ingress = createAudioIngress(time);
  const first = senderTime(time.wall() + 1010);
  let nonzero = 0;
  for (let index = 0; index < 100; index++) {
    ingress.push(
      framed(rtp(index, first + index * packet, packet, 1, { payloadType: 97 }))
    );
    time.advance(10);
    nonzero += values(ingress.tick().pcm).filter((value) => value !== 0).length;
  }
  expect(ingress.timed()).toBe(true);
  expect(nonzero).toBe(100 * packet);
  expect(ingress.stats.late).toBe(0);
});

const sources = (time: ReturnType<typeof wallClock>) => {
  const list = [createAudioIngress(time)];
  let sequence = 0;
  return {
    list,
    current: () => present(list.at(-1)),
    send(ms: number, value: number, samples = packet) {
      const parsed = present(
        parseRtp(
          rtp(sequence++, senderTime(time.wall() + ms), samples, value, {
            payloadType: 97,
          })
        )
      );
      if (present(list.at(-1)).place(parsed)) return;
      list.push(createAudioIngress(time));
      present(list.at(-1)).place(parsed);
    },
  };
};

test("plays a sender whose time isn't ahead by what a sender's is by its arrival, a quarter second behind", () => {
  const time = wallClock(1_800_000_000_000),
    stream = sources(time);
  time.advance(5_000);
  for (const ms of [0, -3_600_000, 3_600_000]) {
    const ingress = createAudioIngress(time);
    expect(
      ingress.place(
        present(
          parseRtp(
            rtp(0, senderTime(time.wall() + ms), packet, 1, { payloadType: 97 })
          )
        )
      )
    ).toBe(true);
    expect(ingress.timed()).toBe(false);
    ingress.tick();
    time.advance(250 + 10);
    const { pcm, at } = ingress.tick();
    expect(at).toBeGreaterThanOrEqual(0);
    expect(
      values(pcm)
        .slice(-packet)
        .every((value) => value === 1)
    ).toBe(true);
  }
  stream.send(0, 1);
  expect(stream.current().timed()).toBe(false);
});

test("a far-future sender time neither silences the sender, nor holds its sound, nor runs faster than real time", () => {
  const time = wallClock(1_800_000_000_000),
    stream = sources(time);
  for (let index = 0; index < 10; index++) {
    stream.send(1750, 1);
    time.advance(10);
    stream.current().tick();
  }
  expect(stream.current().timed()).toBe(true);
  stream.send(3_600_000, 9);
  expect(stream.list.length).toBe(2);
  let last = Buffer.alloc(0);
  for (let index = 0; index < 100; index++) {
    stream.send(1750, 2);
    time.advance(10);
    last = stream.current().tick().pcm;
  }
  expect(stream.list.length).toBe(2);
  expect(values(last).length).toBeGreaterThan(0);
  expect(values(last).every((value) => value === 2)).toBe(true);

  const steady = sources(time);
  let emitted = 0;
  steady.current().tick();
  for (let index = 0; index < 300; index++) {
    steady.send(3_600_000, 3);
    time.advance(10);
    emitted += steady.current().tick().pcm.length / bytesPerSample;
    expect(steady.current().buffered()).toBeLessThanOrEqual(
      sampleRate / 4 + packet
    );
  }
  expect(steady.list.length).toBe(1);
  expect(emitted).toBe(300 * packet);

  const racing = sources(time);
  let out = 0,
    ahead = 1750;
  const started = time.now();
  for (let index = 0; index < 100; index++) {
    racing.send(ahead, 4, 10);
    ahead += 1990 - 20;
    time.advance(20);
    for (const ingress of racing.list)
      out += ingress.tick().pcm.length / bytesPerSample;
  }
  expect(out).toBeLessThanOrEqual(
    ((time.now() - started + 3000) * sampleRate) / 1000
  );
});

test("a sender clock that steps back plays on without a gap, at the sender's time", () => {
  const time = wallClock(1_800_000_000_000),
    stream = sources(time);
  let before = { pcm: Buffer.alloc(0), at: 0 };
  for (let index = 0; index < 20; index++) {
    stream.send(1750, 1);
    time.advance(10);
    before = stream.current().tick();
  }
  let until = end(before),
    played = 0;
  for (let index = 0; index < 100; index++) {
    stream.send(1250, 2);
    time.advance(10);
    const tick = stream.current().tick();
    if (!tick.pcm.length) continue;
    expect(tick.at).toBeCloseTo(until, 1);
    expect(values(tick.pcm).every((value) => value === 2)).toBe(true);
    until = end(tick);
    played += tick.pcm.length / bytesPerSample;
  }
  expect(stream.list.length).toBe(1);
  expect(stream.current().stats.late).toBe(50);
  expect(played).toBe(50 * packet);
  for (let index = 0; index <= 200; index++) {
    stream.send(1250 - 30_000, 3);
    time.advance(10);
    stream.current().tick();
  }
  expect(stream.list.length).toBe(1);
  stream.send(1250 - 30_000, 3);
  expect(stream.list.length).toBe(2);
  let heard = 0;
  stream.current().tick();
  for (let index = 0; index < 50; index++) {
    stream.send(1250 - 30_000, 3);
    time.advance(10);
    heard += values(stream.current().tick().pcm).filter(
      (value) => value === 3
    ).length;
  }
  expect(heard).toBe((50 - 25) * packet);
});

test("a sender-timed stream drops what arrives late after a stall and plays on at the sender's time", () => {
  const time = wallClock(1_800_000_000_000),
    stream = sources(time);
  for (let index = 0; index < 20; index++) {
    stream.send(1750, 1);
    time.advance(10);
    stream.current().tick();
  }
  for (let index = 0; index < 80; index++) {
    time.advance(10);
    stream.current().tick();
  }
  for (let index = 0; index < 80; index++) stream.send(950 + index * 10, 2);
  let heard = 0;
  for (let index = 0; index < 300; index++) {
    stream.send(1750, 3);
    time.advance(10);
    heard += values(stream.current().tick().pcm).filter(
      (value) => value === 3
    ).length;
  }
  expect(stream.list.length).toBe(1);
  expect(stream.current().timed()).toBe(true);
  expect(stream.current().stats.late).toBeGreaterThan(0);
  expect(heard).toBeGreaterThan(100 * packet);
});
