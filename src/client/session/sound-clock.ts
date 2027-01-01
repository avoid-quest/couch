type SoundClock = (group: string) => { position: number; speed: number } | null;
let read: SoundClock = () => null;
export const setSoundClock = (clock: SoundClock) => {
  read = clock;
};
export const soundClock: SoundClock = (group) => read(group);
