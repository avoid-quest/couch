import { afterEach, expect, mock, test } from "bun:test";

import { ControllerError } from "../src/server/devices";
import {
  createSubtitles,
  sourceSubtitle,
  subtitleSizeLimit,
} from "../src/server/subtitles";
import type { PlayerState } from "../src/shared/protocol";
import { standIn, statusOf } from "./values.fixture";

const upstream = "https://subtitles.example/captions.srt";
const address = () => new URL(sourceSubtitle(upstream), "http://couch.local");
const request = mock<typeof fetch>();
const subtitles = createSubtitles(
  () => undefined,
  () => {},
  request
);
afterEach(() => request.mockReset());
const cue = "1\n00:00:00,000 --> 00:00:01,000\nCiao\n";

test("source subtitles convert SRT and reject a changed signed URL before fetching", async () => {
  request.mockResolvedValue(new Response(cue));
  const response = await subtitles.serve(address());
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(`WEBVTT\n\n${cue.replaceAll(",", ".")}`);
  const changed = address();
  changed.searchParams.set("url", "https://other.example/captions.srt");
  expect(await statusOf(subtitles.serve(changed))).toBe(404);
  expect(request).toHaveBeenCalledTimes(1);
});

test("source subtitles reject a local upstream before contacting its redirect server", async () => {
  const protectedSubtitles = createSubtitles(
    () => undefined,
    () => {}
  );
  let sourceRequests = 0,
    destinationRequests = 0;
  const destination = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      destinationRequests++;
      return new Response(cue);
    },
  });
  const source = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      sourceRequests++;
      return new Response(null, {
        status: 302,
        headers: { Location: destination.url.href },
      });
    },
  });
  try {
    const response = await protectedSubtitles.serve(
      new URL(sourceSubtitle(source.url.href), "http://couch.local")
    );
    expect(response.status).toBe(502);
    expect(sourceRequests).toBe(0);
    expect(destinationRequests).toBe(0);
  } finally {
    void source.stop(true);
    void destination.stop(true);
  }
});

test("source subtitles stop a chunked download at the byte limit before decoding", async () => {
  let canceled = false;
  const chunk = new TextEncoder().encode("é".repeat(subtitleSizeLimit / 4));
  let pulls = 0;
  request.mockResolvedValue(
    new Response(
      new ReadableStream({
        pull(controller) {
          pulls++;
          controller.enqueue(chunk);
        },
        cancel() {
          canceled = true;
        },
      })
    )
  );
  expect(await statusOf(subtitles.serve(address()))).toBe(502);
  expect(canceled).toBe(true);
  expect(pulls).toBeLessThanOrEqual(4);
});

const refuse = (): void => {
  throw new ControllerError("This device is no longer paired.", 401);
};
test("who may not add a subtitle file is refused before it is read, and again once it is", async () => {
  const attach = mock();
  const own = createSubtitles(
    () => standIn<PlayerState>({ status: "playing" }),
    attach
  );
  const send = async (authorize: () => void) => {
    const upload = new Request(
      "http://couch/api/subtitles?playbackId=film&name=film.srt",
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: cue,
      }
    );
    const { status } = await own.handle(upload, authorize);
    return { status, isRead: upload.bodyUsed };
  };
  expect(await send(refuse)).toEqual({ status: 401, isRead: false });
  const allow = mock(refuse).mockImplementationOnce(() => {});
  expect(await send(allow)).toEqual({ status: 401, isRead: true });
  expect(attach).not.toHaveBeenCalled();
  expect(await send(() => {})).toEqual({ status: 200, isRead: true });
});
