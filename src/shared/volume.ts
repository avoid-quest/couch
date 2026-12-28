// A volume v (0 to 100) plays at gain v/100 on every player, as a lone Device's player plays it.
// A player whose own curve is gain (n/100)^power is sent the n that plays at that gain.
export const volumeFor = (power: number, volume: number) => 100 * (volume / 100) ** (1 / power);

// The official Sendspin player's curve (sendspin-js scheduler.js perceptualGain). It takes whole numbers.
export const sendspinPower = 1.5;
export const sendspinVolume = (volume: number) => Math.round(volumeFor(sendspinPower, volume));
