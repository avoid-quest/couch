export const host = (source) => {
  try {
    return new URL(source).hostname || "unknown";
  } catch {
    return "unknown";
  }
};

export function redact(value, limit = 300) {
  return String(value instanceof Error ? value.message : value)
    .replace(
      /(?<=[\w#])(?:\x1b\[[0-?]*[ -/]*[@-~])+(?:[a-z]:[\\/]|\\\\|~\/|\.{1,2}\/|\/[^/\s]+\/)[\s\S]*/gi,
      "[path]"
    )
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\b[a-z][a-z\d+.-]*:\/\/[^ ]+/gi, host)
    .replace(/\b(?:data|blob):[^ ]+/gi, "[url]")
    .replace(
      /\b(?:authorization|cookie|set-cookie)(?:\\?["'])?\s*[:=][\s\S]*/gi,
      "[credentials]"
    )
    .replace(/\bBearer\s+[^ ]+/gi, "[credentials]")
    .replace(
      /\b[\w-]*(?:password|passwd|token|secret|key|signature|sig|pins?|credentials?)(?:\\?["'])?\s*[:=]\s*(?:\\"(?:\\\\(?:\\["\\]|[^"\\])|[^\\])*\\"|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^ ]+)/gi,
      "[credentials]"
    )
    .replace(/(["'])(?:[a-z]:[\\/]|\\\\|~?\/|\.{1,2}\/)[\s\S]*\1/gi, "[path]")
    .replace(/(?<![\w#])(?:[a-z]:[\\/]|\\\\|~?\/|\.{1,2}\/)[\s\S]+/gi, "[path]")
    .replace(/\b(?:[\da-f]{2}[:_-]){5}[\da-f]{2}\b/gi, "[address]")
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .slice(0, limit);
}
