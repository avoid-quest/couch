// Sendspin's group id is 43 base64url characters, and the SDK swaps any other for a random one, drawn again in each
// thread. A Playback's id is a UUID, so padded it is a group id that Core and its audio worker agree on.
export const sendspinGroup = (playbackId: string) => playbackId.padEnd(43, "A");
