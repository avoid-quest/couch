import type { APIRoute } from "astro";

export const prerender = false;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const noStore = { "Cache-Control": "no-store" };
const passedOn = [
  "content-type",
  "user-agent",
  "x-umami-cache",
  "x-umami-website-id",
  "x-umami-hostname",
];

async function eventFrom(request: Request): Promise<string | undefined> {
  try {
    const event: unknown = await request.json();
    if (!isRecord(event) || !isRecord(event.payload)) return;
    event.payload.ip = request.headers.get("cf-connecting-ip") ?? undefined;
    return JSON.stringify(event);
  } catch {}
}

async function forward(
  path: string,
  { method, headers }: Request,
  body?: string
) {
  const isScript = path === "script.js";
  const upstream = await fetch(`https://umami.net-work.studio/${path}`, {
    method,
    headers: [...headers].filter(
      ([name, value]) => value && passedOn.includes(name)
    ),
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    throw new Error("Unexpected redirect");
  }
  return new Response(method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type":
        upstream.headers.get("Content-Type") ??
        (isScript ? "application/javascript" : "application/json"),
      ...(isScript && upstream.ok
        ? { "Cache-Control": "public, max-age=3600" }
        : noStore),
    },
  });
}

export const ALL: APIRoute = async ({ params: { path }, request }) => {
  const isScript = path === "script.js";
  if (!isScript && path !== "api/send")
    return new Response("Not found", { status: 404 });
  const methods = isScript ? ["GET", "HEAD"] : ["POST"];
  if (!methods.includes(request.method))
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: methods.join(", ") },
    });
  const event = isScript ? undefined : await eventFrom(request);
  if (!isScript && event === undefined)
    return new Response("Invalid event", { status: 400, headers: noStore });
  try {
    return await forward(path, request, event);
  } catch {
    return new Response("Upstream unavailable", {
      status: 502,
      headers: noStore,
    });
  }
};
