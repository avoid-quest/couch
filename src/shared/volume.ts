export const volumeFor = (power: number, volume: number) =>
  100 * (volume / 100) ** (1 / power);

export const sendspinPower = 1.5;
export const sendspinVolume = (volume: number) =>
  Math.round(volumeFor(sendspinPower, volume));
