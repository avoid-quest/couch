// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class ExtractionError extends Error {}
export class UnavailableError extends ExtractionError {}
