import { couchApp } from "./session/native-context";

if (couchApp) {
  // oxlint-disable-next-line no-console -- The app's log turns a browser's error into "{}", so its words are spelled out first.
  const error = console.error.bind(console);
  // oxlint-disable-next-line no-console -- What React and others print goes through here as well.
  console.error = (...values: unknown[]) =>
    error(
      ...values.map((value) => {
        if (!(value instanceof DOMException)) return value;
        const stack =
          "stack" in value && typeof value.stack === "string"
            ? `\n${value.stack}`
            : "";
        return `${value.name}: ${value.message}${stack}`;
      })
    );
}
