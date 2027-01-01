interface CallableFunction {
  preconnect: typeof fetch.preconnect;
}

interface Navigator {
  readonly platform: string;
}

interface ReadableStream {
  blob: () => Promise<Blob>;
  bytes: () => Promise<Uint8Array<ArrayBuffer>>;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}
