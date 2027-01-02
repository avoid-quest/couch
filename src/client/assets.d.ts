declare module "*.css";

declare module "*.wasm?url" {
  const url: string;
  export default url;
}

declare module "opus-encdec/dist/libopus-decoder.wasm.min.js" {
  const libopus: {
    isReady: boolean;
    onready: (() => void) | null;
    HEAPU8: Uint8Array;
    HEAP32: Int32Array;
    HEAPF32: Float32Array;
    _malloc(bytes: number): number;
    _opus_decoder_create(rate: number, channels: number, error: number): number;
    _opus_decode_float(
      decoder: number,
      packet: number,
      bytes: number,
      sound: number,
      frames: number,
      correct: number
    ): number;
    _opus_decoder_ctl(decoder: number, request: number, values: number): number;
  };
  export default libopus;
}

declare module "*.svg" {
  const url: string;
  export default url;
}
