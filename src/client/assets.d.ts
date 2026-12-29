declare module "*.css";

declare module "*.wasm?url" {
  const url: string;
  export default url;
}

declare module "opus-encdec/dist/libopus-decoder.wasm.min.js" {
  const libopus: object;
  export default libopus;
}

declare module "*.svg" {
  const url: string;
  export default url;
}
