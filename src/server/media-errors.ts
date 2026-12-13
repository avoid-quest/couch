// Only fixed, public messages from the extractor may cross the catalog boundary.
// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class ExtractionError extends Error {}
// The website answered that this item can't play here (offline, region, sign-in, DRM, removed): not a Couch failure.
export class UnavailableError extends ExtractionError {}
