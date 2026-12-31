// A file beside the bundle: its address from there.
declare module "*.wasm" {
  const path: string;
  export default path;
}
