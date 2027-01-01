import { couchApp } from "./session/native-context";

if (couchApp) {
  const error = console.error.bind(console);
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
