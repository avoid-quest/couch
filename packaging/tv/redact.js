export const host = (source) => {
  try {
    return new URL(source).hostname || "unknown";
  } catch {
    return "unknown";
  }
};

export function redact(value, limit = 300) {
  return (
    String(value instanceof Error ? value.message : value)
      .replace(
        // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
        /(?<=[\w#])(?:\x1b\[[0-?]*[ -/]*[@-~])+(?:[a-z]:[\\/]|\\\\|~\/|\.{1,2}\/|\/[^/\s]+\/)[\s\S]*/gi,
        "[path]"
      )
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, "")
      // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
      .replace(/\b[a-z][a-z\d+.-]*:\/\/[^ ]+/gi, host)
      // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
      .replace(/\b(?:data|blob):[^ ]+/gi, "[url]")
      .replace(
        // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
        /\b(?:authorization|cookie|set-cookie)(?:\\?["'])?\s*[:=][\s\S]*/gi,
        "[credentials]"
      )
      // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
      .replace(/\bBearer\s+[^ ]+/gi, "[credentials]")
      .replace(
        // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
        /\b[\w-]*(?:password|passwd|token|secret|key|signature|sig|pins?|credentials?)(?:\\?["'])?\s*[:=]\s*(?:\\"(?:\\\\(?:\\["\\]|[^"\\])|[^\\])*\\"|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^ ]+)/gi,
        "[credentials]"
      )
      .replace(
        // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
        /(?<quote>["'])(?:[a-z]:[\\/]|\\\\|~?\/|\.{1,2}\/)[\s\S]*\k<quote>/gi,
        "[path]"
      )
      .replace(
        // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
        /(?<![\w#])(?:[a-z]:[\\/]|\\\\|~?\/|\.{1,2}\/)[\s\S]+/gi,
        "[path]"
      )
      // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
      .replace(/\b(?:[\da-f]{2}[:_-]){5}[\da-f]{2}\b/gi, "[address]")
      .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
      .slice(0, limit)
  );
}
