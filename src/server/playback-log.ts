import { redact } from "../../packaging/tv/redact.js";
import { logFailure, logLine } from "./log";
import { mediaAddress } from "./media-diagnostics";
import { reportPlaybackFailure } from "./sentry";

const hostOf = (url = "") => {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
};
const sourceHosts = (message: string) =>
  // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
  message.replace(/\bhttps?:\/\/[^ ]+/gi, (url) => hostOf(url));

export function safePlaybackError(message: string, limit = 300) {
  return sourceHosts(message)
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .slice(0, limit);
}

export function ffmpegErrorLog() {
  let log = "",
    partial = "",
    token = "",
    discarding = false;
  const append = (added: string, final = false) => {
    let text = added;
    if (discarding) {
      const end = text.indexOf(" ");
      if (end < 0) return;
      text = text.slice(end);
      discarding = false;
    }
    const pending = token + text;
    const end = final ? pending.length : pending.lastIndexOf(" ") + 1;
    token = pending.slice(end);
    let safe = sourceHosts(pending.slice(0, end));
    if (token.length > 4000) {
      token = "";
      discarding = true;
      safe += "[diagnostic omitted]";
    }
    const lines = (partial + safe).split("\n");
    partial = (lines.pop() ?? "").slice(-4000);
    for (const line of lines) {
      if (!line.includes("Parsed_ashowinfo"))
        log = (log + line + "\n").slice(-4000);
    }
  };
  return {
    write: (text: string) => append(text),
    last: () => {
      append("", true);
      return safePlaybackError(
        (log + partial).trim().split("\n").at(-1) ?? "",
        200
      );
    },
  };
}

export function logPlaybackError(
  id: string,
  where: string,
  source: string | undefined,
  message: string,
  report = true
) {
  if (report)
    reportPlaybackFailure(
      where,
      mediaAddress(source?.replace(/^web:/u, "") ?? "").host,
      safePlaybackError(message)
    );
  logLine(
    `player error ${id.slice(0, 8)} ${where} host=${hostOf(source)}: ${safePlaybackError(message)}`.replace(
      /[\p{Cc}\u2028\u2029]/gu,
      " "
    )
  );
}

export function logCrash(where: string, error: unknown) {
  const stack = String((error instanceof Error && error.stack) || error);
  const lines = stack
    .replace(/\S*[\\/](?=[^\\/\s]+:\d+:\d+)/gu, "")
    .split("\n");
  logFailure(
    `Couch: ${where} failed:`,
    lines
      .map((line) => redact(line))
      .join(" ")
      .slice(0, 1000)
  );
}
