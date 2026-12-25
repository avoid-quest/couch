// Where the shared sound is, for a picture that follows it: synced sound tells it once it is there (sendspin.ts).
type SoundClock = (group: string) => { position: number; speed: number } | null;
let read: SoundClock = () => null;
export const setSoundClock = (clock: SoundClock) => {
  read = clock;
};
/** Where the sound of Playback `group` is now, on this Device's synced clock; null while it isn't known. */
export const soundClock: SoundClock = (group) => read(group);
